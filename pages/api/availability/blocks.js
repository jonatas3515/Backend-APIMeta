import { withAuth, supabaseAdmin } from '@/lib/auth';
import { safeError } from '@/lib/safeLogger';

// Bloqueios de agenda do escritorio: feriados locais/estaduais/municipais,
// ferias, contratempos e bloqueios manuais de horario.
// GET: leitura para qualquer papel; POST/DELETE: somente admin/advogado.

const WRITE_ROLES = ['admin', 'advogado'];
const KINDS = ['block', 'holiday_local', 'holiday_state', 'holiday_municipal', 'vacation', 'personal'];
const MAX_LABEL = 160;
const MAX_RANGE_MS = 370 * 24 * 3600000; // ~1 ano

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

async function handler(req, res) {
  const officeId = req.user?.office_id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (!officeId) return res.status(403).json({ error: 'Usuário sem escritório vinculado' });

  try {
    if (req.method === 'GET') {
      const includeAll = req.query.all === '1';
      let query = supabaseAdmin
        .from('availability_blocks')
        .select('id, kind, label, starts_at, ends_at, recurs_yearly, created_at')
        .eq('office_id', officeId)
        .order('starts_at', { ascending: true })
        .limit(500);
      if (!includeAll) {
        query = query.or(`recurs_yearly.eq.true,ends_at.gte.${new Date().toISOString()}`);
      }
      const { data, error } = await query;
      if (error) throw error;
      return res.status(200).json({ blocks: data || [] });
    }

    if (!WRITE_ROLES.includes(req.user?.role)) {
      return res.status(403).json({ error: 'Apenas admin ou advogado podem alterar os bloqueios da agenda' });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const kind = KINDS.includes(String(body.kind || '').toLowerCase())
        ? String(body.kind).toLowerCase()
        : 'block';
      const label = sanitizeText(body.label, MAX_LABEL);
      if (!label) return res.status(400).json({ error: 'Informe uma descrição para o bloqueio' });

      const startsAt = parseInstant(body.starts_at);
      const endsAt = parseInstant(body.ends_at);
      if (!startsAt || !endsAt) {
        return res.status(400).json({ error: 'Informe início e fim válidos (ISO 8601)' });
      }
      if (endsAt <= startsAt) {
        return res.status(400).json({ error: 'O fim do bloqueio deve ser depois do início' });
      }
      if (endsAt.getTime() - startsAt.getTime() > MAX_RANGE_MS) {
        return res.status(400).json({ error: 'Bloqueio não pode exceder ~1 ano' });
      }

      const { data: saved, error } = await supabaseAdmin
        .from('availability_blocks')
        .insert({
          office_id: officeId,
          kind,
          label,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
          recurs_yearly: body.recurs_yearly === true,
          created_by_user_id: req.user.id
        })
        .select()
        .single();

      if (error) throw error;
      return res.status(201).json({ block: saved });
    }

    if (req.method === 'DELETE') {
      const id = String(req.query.id || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) {
        return res.status(400).json({ error: 'ID de bloqueio inválido' });
      }
      const { error, count } = await supabaseAdmin
        .from('availability_blocks')
        .delete({ count: 'exact' })
        .eq('id', id)
        .eq('office_id', officeId);
      if (error) throw error;
      if (!count) return res.status(404).json({ error: 'Bloqueio não encontrado' });
      return res.status(200).json({ deleted: true });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (error) {
    safeError('availability_blocks_api_error', error, { route: '/api/availability/blocks', method: req.method });
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
