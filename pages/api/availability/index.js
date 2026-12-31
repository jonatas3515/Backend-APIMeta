import { withAuth, supabaseAdmin } from '@/lib/auth';
import { computeAvailableSlots, isAssistantBookingReady, normalizeWeeklyHours } from '@/lib/availabilityEngine';
import { safeError } from '@/lib/safeLogger';

// Grade semanal de atendimento + parametros de agendamento do escritorio.
// GET: qualquer papel autenticado (estagiario incluido) pode LER.
// PUT: somente admin/advogado altera a grade do escritorio.
// office_id vem SEMPRE de req.user.office_id (anti-spoofing multi-tenant).

const WRITE_ROLES = ['admin', 'advogado'];
const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;

function sanitizeWeeklyHours(input) {
  if (input === null || input === undefined) return { ok: true, value: undefined };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'weekly_hours deve ser um objeto { diaDaSemana: [{start,end}] }' };
  }
  const out = {};
  for (const [key, ranges] of Object.entries(input)) {
    const weekday = Number(key);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return { ok: false, error: `Dia da semana inválido: "${key}" (use 0=domingo a 6=sábado)` };
    }
    if (!Array.isArray(ranges) || ranges.length > 6) {
      return { ok: false, error: `Intervalos inválidos para o dia ${key}` };
    }
    const clean = [];
    for (const r of ranges) {
      const start = String(r?.start || '').trim();
      const end = String(r?.end || '').trim();
      if (!HHMM.test(start) || !HHMM.test(end)) {
        return { ok: false, error: `Horário inválido no dia ${key} (use HH:MM)` };
      }
      const toMin = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
      if (toMin(end) <= toMin(start)) {
        return { ok: false, error: `Fim deve ser depois do início no dia ${key}` };
      }
      clean.push({ start, end });
    }
    if (clean.length) out[String(weekday)] = clean;
  }
  if (JSON.stringify(out).length > 8192) {
    return { ok: false, error: 'Grade de horários excede o tamanho máximo' };
  }
  return { ok: true, value: out };
}

function boundedInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return { ok: true, value: fallback };
  const int = Math.trunc(n);
  if (int < min || int > max) return { ok: false, error: `Valor fora do intervalo ${min}-${max}` };
  return { ok: true, value: int };
}

async function handler(req, res) {
  const officeId = req.user?.office_id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (!officeId) return res.status(403).json({ error: 'Usuário sem escritório vinculado' });

  try {
    if (req.method === 'GET') {
      const { data: config } = await supabaseAdmin
        .from('office_availability')
        .select('*')
        .eq('office_id', officeId)
        .maybeSingle();

      const response = {
        config: config || null,
        booking_ready: isAssistantBookingReady(config)
      };

      const previewDays = parseInt(req.query.preview_days || '0', 10);
      if (Number.isFinite(previewDays) && previewDays > 0) {
        const { days } = await computeAvailableSlots({
          supabase: supabaseAdmin,
          officeId,
          days: Math.min(previewDays, 31)
        });
        response.preview_days = days;
      }

      return res.status(200).json(response);
    }

    if (req.method === 'PUT') {
      if (!WRITE_ROLES.includes(req.user?.role)) {
        return res.status(403).json({ error: 'Apenas admin ou advogado podem alterar a grade de atendimento' });
      }

      const body = req.body || {};
      const weekly = sanitizeWeeklyHours(body.weekly_hours);
      if (!weekly.ok) return res.status(400).json({ error: weekly.error });

      const slot = boundedInt(body.slot_duration_minutes, 15, 480, undefined);
      if (!slot.ok) return res.status(400).json({ error: `slot_duration_minutes: ${slot.error}` });
      const notice = boundedInt(body.min_notice_hours, 0, 168, undefined);
      if (!notice.ok) return res.status(400).json({ error: `min_notice_hours: ${notice.error}` });
      const window = boundedInt(body.booking_window_days, 1, 90, undefined);
      if (!window.ok) return res.status(400).json({ error: `booking_window_days: ${window.error}` });

      const enabled = typeof body.assistant_booking_enabled === 'boolean'
        ? body.assistant_booking_enabled
        : undefined;

      // Mescla com a config atual para permitir updates parciais
      const { data: existing } = await supabaseAdmin
        .from('office_availability')
        .select('*')
        .eq('office_id', officeId)
        .maybeSingle();

      const merged = {
        office_id: officeId,
        timezone: 'America/Sao_Paulo',
        weekly_hours: weekly.value !== undefined ? weekly.value : (existing?.weekly_hours || {}),
        slot_duration_minutes: slot.value !== undefined ? slot.value : (existing?.slot_duration_minutes ?? 60),
        min_notice_hours: notice.value !== undefined ? notice.value : (existing?.min_notice_hours ?? 2),
        booking_window_days: window.value !== undefined ? window.value : (existing?.booking_window_days ?? 14),
        assistant_booking_enabled: enabled !== undefined ? enabled : (existing?.assistant_booking_enabled ?? false)
      };

      // Regra do produto: a chave so liga se existir grade configurada
      if (merged.assistant_booking_enabled && normalizeWeeklyHours(merged.weekly_hours).size === 0) {
        return res.status(400).json({
          error: 'Configure pelo menos um dia/horário de atendimento antes de liberar o agendamento pelo assistente.'
        });
      }

      const { data: saved, error } = await supabaseAdmin
        .from('office_availability')
        .upsert(merged, { onConflict: 'office_id' })
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ config: saved, booking_ready: isAssistantBookingReady(saved) });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (error) {
    safeError('availability_api_error', error, { route: '/api/availability', method: req.method });
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
