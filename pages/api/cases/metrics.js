import { withAuth, supabaseAdmin, getTenantOfficeId } from '@/lib/auth';
import logger from '@/lib/logger';
import { applyCaseVisibilityScope, getCaseVisibilityScope } from '@/lib/caseVisibility';
import { getCourtByCode } from '@/lib/datajudCourts';
import { normalizeLegalArea } from '@/lib/legalAreas';

const COURTS = ['TRT', 'TRF', 'TJ', 'STJ', 'STF', 'Outro'];
const BRANCH_TO_COURT = {
  'Justiça Estadual': 'TJ',
  'Justiça Federal': 'TRF',
  'Justiça do Trabalho': 'TRT'
};

// Converte o valor salvo em cases.court (pode ser genérico "TJ" ou
// específico "TJBA"/"TRT5"/"TRF4") para o bucket do relatório.
function courtBucket(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (COURTS.includes(raw)) return raw;
  const upper = raw.toUpperCase();
  if (upper === 'STF') return 'STF';
  if (upper === 'STJ') return 'STJ';
  const court = getCourtByCode(upper);
  if (!court) return 'Outro';
  if (court.branch === 'Justiça Superior') return court.code === 'STJ' ? 'STJ' : 'Outro';
  return BRANCH_TO_COURT[court.branch] || 'Outro';
}
const STEPS = ['conciliacao', 'instrucao', 'sentenca', 'recurso', 'execucao', 'acordo', 'outro'];

async function handler(req, res) {
  const userId = req.user?.id;
  const officeId = getTenantOfficeId(req);

  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const visibilityScope = await getCaseVisibilityScope(supabaseAdmin, req.user, officeId);
    const wantedArea = normalizeLegalArea(typeof req.query.legal_area === 'string' ? req.query.legal_area.trim() : '');
    let query = supabaseAdmin
      .from('cases')
      .select('court, procedural_step, case_value, status, legal_area')
      .eq('office_id', officeId)
      .neq('status', 'encerrado');
    query = applyCaseVisibilityScope(query, visibilityScope);

    const { data, error } = await query;
    if (error) throw error;

    const by_court = Object.fromEntries(COURTS.map((c) => [c, 0]));
    const by_procedural_step = Object.fromEntries(STEPS.map((s) => [s, 0]));
    let valueTotal = 0;
    let valueCount = 0;

    const rows = wantedArea
      ? (data || []).filter((row) => normalizeLegalArea(row.legal_area) === wantedArea)
      : (data || []);

    for (const row of rows) {
      const court = courtBucket(row.court);
      if (court) by_court[court] += 1;

      const step = STEPS.includes(row.procedural_step) ? row.procedural_step : (row.procedural_step ? 'outro' : null);
      if (step) by_procedural_step[step] += 1;

      const value = Number(row.case_value);
      if (Number.isFinite(value) && value > 0) {
        valueTotal += value;
        valueCount += 1;
      }
    }

    logger('info', 'CASES_METRICS_SUCCESS', { userId, httpStatus: 200, count: rows.length });
    return res.status(200).json({
      total: rows.length,
      by_court,
      by_procedural_step,
      case_value: {
        count: valueCount,
        total: valueTotal,
        average: valueCount > 0 ? valueTotal / valueCount : 0
      }
    });
  } catch (error) {
    logger('error', 'CASES_METRICS_ERROR', { userId, httpStatus: 500 });
    return res.status(500).json({ error: 'Erro ao calcular métricas' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
