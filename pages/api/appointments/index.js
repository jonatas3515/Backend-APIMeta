import { withAuth, supabaseAdmin } from '@/lib/auth';
import { isIntervalFree } from '@/lib/availabilityEngine';
import { safeError } from '@/lib/safeLogger';
import { autoResyncSyncedEvents } from '@/lib/calendarSyncCore';

// Agendamentos de atendimento do escritorio.
// GET: qualquer papel le a agenda; POST/PATCH: somente admin/advogado.
// O anti-double-booking e duplo: validacao via isIntervalFree + exclusion
// constraint no Postgres (cobre a corrida entre validar e inserir).

const WRITE_ROLES = ['admin', 'advogado'];
const STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'];
const PATCH_ACTIONS = ['cancel', 'complete', 'no_show', 'reschedule'];
const MAX_NAME = 160;
const MAX_NOTES = 4000;
const MAX_DURATION_MS = 12 * 3600000;

function sanitizeText(value, max) {
  return String(value || '')
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function parseInstant(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function resyncAppointmentGoogle(appointmentId) {
  // Re-sync em background: agendamento mudou → eventos vinculados no Google
  // dos usuarios acompanham. Nunca bloqueia a resposta da API.
  autoResyncSyncedEvents({ supabaseAdmin, eventId: appointmentId, internalTable: 'appointments' })
    .catch((e) => safeError('appointment_autosync_error', e, { appointmentId }));
}

async function handler(req, res) {
  const officeId = req.user?.office_id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (!officeId) return res.status(403).json({ error: 'Usuário sem escritório vinculado' });

  try {
    if (req.method === 'GET') {
      const { start, end, status, conversation_id } = req.query;
      let query = supabaseAdmin
        .from('appointments')
        .select('id, conversation_id, client_name, client_phone, starts_at, ends_at, status, origin, notes, created_at, updated_at')
        .eq('office_id', officeId)
        .order('starts_at', { ascending: true })
        .limit(1000);
      if (start && parseInstant(start)) query = query.gte('starts_at', parseInstant(start).toISOString());
      if (end && parseInstant(end)) query = query.lt('starts_at', parseInstant(end).toISOString());
      if (STATUSES.includes(status)) query = query.eq('status', status);
      if (isUuid(conversation_id)) query = query.eq('conversation_id', conversation_id);
      const { data, error } = await query;
      if (error) throw error;
      return res.status(200).json({ appointments: data || [] });
    }

    if (!WRITE_ROLES.includes(req.user?.role)) {
      return res.status(403).json({ error: 'Apenas admin ou advogado podem gerenciar agendamentos' });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const clientName = sanitizeText(body.client_name, MAX_NAME);
      if (clientName.length < 2) {
        return res.status(400).json({ error: 'Informe o nome do cliente' });
      }
      const clientPhone = sanitizeText(body.client_phone, 32) || null;
      const notes = sanitizeText(body.notes, MAX_NOTES) || null;
      const conversationId = isUuid(body.conversation_id) ? body.conversation_id : null;

      const startsAt = parseInstant(body.starts_at);
      const endsAt = parseInstant(body.ends_at);
      if (!startsAt || !endsAt) {
        return res.status(400).json({ error: 'Informe início e fim válidos (ISO 8601)' });
      }
      if (endsAt <= startsAt) {
        return res.status(400).json({ error: 'O fim deve ser depois do início' });
      }
      if (endsAt.getTime() - startsAt.getTime() > MAX_DURATION_MS) {
        return res.status(400).json({ error: 'Atendimento não pode exceder 12 horas' });
      }
      if (startsAt.getTime() < Date.now() - 3600000) {
        return res.status(400).json({ error: 'Não é possível agendar no passado' });
      }

      const availability = await isIntervalFree({
        supabase: supabaseAdmin,
        officeId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString()
      });
      if (!availability.free) {
        const reasons = {
          slot_taken: 'Já existe um atendimento nesse horário',
          blocked: 'Esse horário está bloqueado na agenda',
          national_holiday: 'Esse dia é feriado nacional'
        };
        return res.status(409).json({ error: reasons[availability.reason] || 'Horário indisponível' });
      }

      const { data: saved, error } = await supabaseAdmin
        .from('appointments')
        .insert({
          office_id: officeId,
          conversation_id: conversationId,
          client_name: clientName,
          client_phone: clientPhone,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
          status: 'confirmed',
          origin: 'manual',
          notes,
          created_by_user_id: req.user.id
        })
        .select()
        .single();

      if (error) {
        // Corrida resolvida pela exclusion constraint (23P01) / unique (23505)
        if (error.code === '23P01' || error.code === '23505') {
          return res.status(409).json({ error: 'Esse horário acabou de ser reservado. Escolha outro.' });
        }
        throw error;
      }

      res.status(201).json({ appointment: saved });
      resyncAppointmentGoogle(saved.id);
      return;
    }

    if (req.method === 'PATCH') {
      const body = req.body || {};
      const id = String(body.id || '');
      if (!isUuid(id)) return res.status(400).json({ error: 'ID de agendamento inválido' });

      const action = String(body.action || '').toLowerCase();
      if (!PATCH_ACTIONS.includes(action)) {
        return res.status(400).json({ error: 'Ação inválida (cancel, complete, no_show, reschedule)' });
      }

      const { data: current, error: findError } = await supabaseAdmin
        .from('appointments')
        .select('*')
        .eq('id', id)
        .eq('office_id', officeId)
        .maybeSingle();
      if (findError) throw findError;
      if (!current) return res.status(404).json({ error: 'Agendamento não encontrado' });

      const update = {};
      if (action === 'cancel') update.status = 'cancelled';
      if (action === 'complete') update.status = 'completed';
      if (action === 'no_show') update.status = 'no_show';
      if (action === 'reschedule') {
        const startsAt = parseInstant(body.starts_at);
        const endsAt = parseInstant(body.ends_at);
        if (!startsAt || !endsAt || endsAt <= startsAt) {
          return res.status(400).json({ error: 'Informe novo início/fim válidos' });
        }
        const availability = await isIntervalFree({
          supabase: supabaseAdmin,
          officeId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          ignoreAppointmentId: id
        });
        if (!availability.free) {
          return res.status(409).json({ error: 'O novo horário não está disponível' });
        }
        update.starts_at = startsAt.toISOString();
        update.ends_at = endsAt.toISOString();
        update.status = 'confirmed';
      }
      if (body.notes !== undefined) update.notes = sanitizeText(body.notes, MAX_NOTES) || null;

      const { data: saved, error } = await supabaseAdmin
        .from('appointments')
        .update(update)
        .eq('id', id)
        .eq('office_id', officeId)
        .select()
        .single();

      if (error) {
        if (error.code === '23P01' || error.code === '23505') {
          return res.status(409).json({ error: 'O novo horário conflita com outro atendimento' });
        }
        throw error;
      }

      res.status(200).json({ appointment: saved });
      resyncAppointmentGoogle(saved.id);
      return;
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (error) {
    safeError('appointments_api_error', error, { route: '/api/appointments', method: req.method });
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
