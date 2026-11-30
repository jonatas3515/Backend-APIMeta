import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { clearCacheByPrefix } from '@/lib/cache';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = url && key ? createClient(url, key) : null;

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (!supabase) return res.status(500).json({ error: 'Supabase não configurado' });
  if (req.user?.role !== 'advogado' && req.user?.role !== 'admin' && !req.user?.is_master) {
    return res.status(403).json({ error: 'Sem permissão para encerrar casos' });
  }

  const { case_id, expected_status, expected_notes, expected_updated_at, notes, expected_task_ids, actions } = req.body || {};
  if (!case_id || typeof expected_status !== 'string' ||
      (expected_notes !== null && typeof expected_notes !== 'string') ||
      (expected_updated_at !== null && (typeof expected_updated_at !== 'string' || !Number.isFinite(Date.parse(expected_updated_at)))) ||
      typeof notes !== 'string' || !Array.isArray(expected_task_ids) || !Array.isArray(actions)) {
    return res.status(400).json({ error: 'Dados de revisão incompletos' });
  }

  const { data: caseOffice, error: officeError } = await supabase
    .from('cases')
    .select('office_id')
    .eq('id', case_id)
    .maybeSingle();
  if (officeError) return res.status(503).json({ error: 'Não foi possível verificar o escritório do caso' });
  if (!caseOffice || !caseOffice.office_id ||
      (!req.user?.is_master && (!req.user?.office_id || req.user.office_id !== caseOffice.office_id))) {
    return res.status(403).json({ error: 'Sem permissão neste escritório' });
  }

  const { data, error } = await supabase.rpc('finalize_case_with_revision', {
    p_case_id: case_id,
    p_actor_id: req.user.id,
    p_expected_status: expected_status,
    p_expected_notes: expected_notes,
    p_expected_updated_at: expected_updated_at,
    p_notes: notes,
    p_expected_task_ids: expected_task_ids,
    p_actions: actions
  });

  if (error) {
    if (error.code === '42501') return res.status(403).json({ error: 'Sem permissão neste escritório' });
    if (error.code === '40001') return res.status(409).json({ error: 'Caso ou tarefas mudaram; recarregue a revisão antes de tentar novamente.' });
    if (error.code === '23514') return res.status(422).json({ error: error.message });
    console.error('[CASES] Falha na transação de encerramento:', error.code);
    return res.status(500).json({ error: 'Não foi possível encerrar o caso; nenhuma alteração foi confirmada.' });
  }
  if (!data || data.id !== case_id || data.status !== 'encerrado') {
    return res.status(500).json({ error: 'O encerramento não foi confirmado pelo banco.' });
  }
  clearCacheByPrefix('cases:');
  return res.status(200).json(data);
}

export default withAuth(handler, { minRole: 'estagiario' });
