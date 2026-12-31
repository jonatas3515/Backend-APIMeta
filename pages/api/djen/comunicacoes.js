import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { safeError } from '@/lib/safeLogger';
import { verifyCaseAccess } from '@/lib/caseAuth';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

async function handler(req, res) {
  if (!supabase) return res.status(500).json({ error: 'Supabase não configurado' });
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });

  const officeId = req.user?.office_id;
  if (!officeId) return res.status(403).json({ error: 'Escritório não identificado' });

  const { case_id, process_number, days, review_status, limit } = req.query;

  try {
    // Quando case_id informado, valida acesso ao caso
    if (case_id) {
      const { allowed } = await verifyCaseAccess({ supabase, caseId: case_id, user: req.user });
      if (!allowed) return res.status(403).json({ error: 'Acesso não autorizado ao caso.' });
    }

    let query = supabase
      .from('djen_comunicacoes')
      .select('id, comunicacao_id, numero_comunicacao, data_disponibilizacao, sigla_tribunal, tipo_comunicacao, nome_orgao, numero_processo, nome_classe, meio, texto, link, hash, advogados, case_id, case_process_id, review_status, created_at')
      .eq('office_id', officeId)
      .order('data_disponibilizacao', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(Math.min(parseInt(limit, 10) || 50, 200));

    if (case_id) query = query.eq('case_id', case_id);
    if (process_number) query = query.eq('numero_processo_normalized', String(process_number).replace(/\D/g, ''));
    if (review_status) query = query.eq('review_status', review_status);
    if (days) {
      const since = new Date(Date.now() - (parseInt(days, 10) || 30) * 86400000).toISOString().slice(0, 10);
      query = query.gte('data_disponibilizacao', since);
    }

    const { data, error } = await query;
    if (error) throw error;

    return res.status(200).json({ items: data || [] });
  } catch (error) {
    safeError('djen_comunicacoes_get_error', error, { officeId });
    return res.status(500).json({ error: 'Erro ao listar comunicações' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
