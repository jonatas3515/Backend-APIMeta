import { createClient } from '@supabase/supabase-js';
import { withAuth, getTenantOfficeId } from '@/lib/auth';
import { hashIdentifier } from '@/lib/webhookLog';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

const FUNNEL_STAGES = [
  'lead_novo',
  'intake_em_andamento',
  'intake_concluido',
  'proposta_enviada',
  'contrato_assinado',
  'acao_protocolada',
  'aguardando_decisao',
  'encerrado'
];

export function buildFunnelMetrics(rows = []) {
  const stageOrder = new Map(FUNNEL_STAGES.map((stage, index) => [stage, index + 1]));
  const validRows = rows.filter((row) => stageOrder.has(row.funnel_stage));
  const grouped = new Map();

  for (const row of validRows) {
    const current = grouped.get(row.funnel_stage) || {
      funnel_stage: row.funnel_stage,
      total_count: 0,
      with_case_count: 0,
      human_mode_count: 0,
      totalDays: 0
    };
    current.total_count += 1;
    if (row.has_case) current.with_case_count += 1;
    if (row.mode === 'human') current.human_mode_count += 1;
    const start = new Date(row.created_at).getTime();
    const end = new Date(row.closed_at || Date.now()).getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      current.totalDays += (end - start) / 86400000;
    }
    grouped.set(row.funnel_stage, current);
  }

  const metrics = [...grouped.values()]
    .sort((a, b) => stageOrder.get(a.funnel_stage) - stageOrder.get(b.funnel_stage))
    .map(({ totalDays, ...row }) => ({
      ...row,
      avg_days_in_stage: row.total_count ? Number((totalDays / row.total_count).toFixed(2)) : 0
    }));

  const firstCount = metrics[0]?.total_count || 0;
  const conversions = metrics.map((row, index) => {
    const previous = metrics[index - 1];
    return {
      funnel_stage: row.funnel_stage,
      count: row.total_count,
      conversion_from_first: firstCount ? Number(((row.total_count / firstCount) * 100).toFixed(2)) : null,
      drop_rate_from_previous: previous && previous.total_count
        ? Number((((previous.total_count - row.total_count) / previous.total_count) * 100).toFixed(2))
        : null
    };
  });

  return { metrics, conversions };
}

async function handler(req, res) {
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const { method } = req;

  try {
    if (method === 'GET') {
      return handleGet(req, res);
    } else if (method === 'PATCH') {
      return handlePatch(req, res);
    } else {
      return res.status(405).json({ error: 'Método não permitido' });
    }
  } catch (error) {
    console.error('[FUNNEL] Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });

async function handleGet(req, res) {
  const { action, conversation_id } = req.query;
  const officeId = getTenantOfficeId(req);

  try {
    if (action === 'stages') {
      // Retorna contagem de conversas por etapa
      const { data, error } = await supabase
        .from('conversations')
        .select('funnel_stage, id')
        .eq('office_id', officeId)
        .in('funnel_stage', FUNNEL_STAGES);

      if (error) throw error;

      const stageCounts = {};
      FUNNEL_STAGES.forEach(stage => {
        stageCounts[stage] = data?.filter(c => c.funnel_stage === stage).length || 0;
      });

      return res.status(200).json({
        stages: FUNNEL_STAGES,
        counts: stageCounts,
        total: data?.length || 0
      });
    } else if (action === 'conversations') {
      // Retorna conversas de uma etapa específica
      const { stage } = req.query;

      if (!stage || !FUNNEL_STAGES.includes(stage)) {
        return res.status(400).json({ error: 'Stage inválido' });
      }

      const { data, error } = await supabase
        .from('conversations')
        .select('id, client_name, client_phone, funnel_stage, legal_area, case_type, status, mode, created_at, updated_at, has_case')
        .eq('office_id', officeId)
        .eq('funnel_stage', stage)
        .order('updated_at', { ascending: false });

      if (error) throw error;

      return res.status(200).json(data || []);
    } else if (action === 'metrics') {
      // Calcula métricas somente com conversas do escritório autenticado.
      // Views agregadas globais não são usadas para evitar vazamento cross-tenant.
      const { data: rows, error: metricsError } = await supabase
        .from('conversations')
        .select('id, funnel_stage, has_case, mode, created_at, closed_at')
        .eq('office_id', officeId);

      if (metricsError) throw metricsError;

      const { metrics, conversions } = buildFunnelMetrics(rows || []);
      return res.status(200).json({ metrics, conversions });
    } else if (action === 'history') {
      // Retorna histórico de mudanças de funil
      const limit = req.query.limit ? parseInt(req.query.limit) : 50;

      const { data, error } = await supabase
        .from('funnel_history')
        .select('*')
        .eq('office_id', officeId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) throw error;

      return res.status(200).json(data || []);
    } else {
      // Retorna conversa específica com detalhes de funil
      const { data, error } = await supabase
        .from('conversations')
        .select('*')
        .eq('id', conversation_id)
        .eq('office_id', officeId)
        .single();

      if (error) throw error;

      return res.status(200).json(data);
    }
  } catch (error) {
    console.error('[FUNNEL] Erro ao buscar dados:', error);
    return res.status(500).json({ error: 'Erro ao buscar dados' });
  }
}

async function handlePatch(req, res) {
  const { conversation_id, new_stage, reason } = req.body;
  const officeId = getTenantOfficeId(req);

  if (!conversation_id || !new_stage) {
    return res.status(400).json({ error: 'conversation_id e new_stage são obrigatórios' });
  }

  if (!FUNNEL_STAGES.includes(new_stage)) {
    return res.status(400).json({ error: `Stage inválido. Valores válidos: ${FUNNEL_STAGES.join(', ')}` });
  }

  try {
    // Busca conversa atual
    const { data: conversation, error: fetchError } = await supabase
      .from('conversations')
      .select('funnel_stage')
      .eq('id', conversation_id)
      .eq('office_id', officeId)
      .single();

    if (fetchError || !conversation) {
      return res.status(404).json({ error: 'Conversa não encontrada' });
    }

    const oldStage = conversation.funnel_stage;

    // Atualiza apenas o funnel_stage para evitar erros com colunas ausentes
    const { data, error } = await supabase
      .from('conversations')
      .update({ funnel_stage: new_stage, updated_at: new Date().toISOString() })
      .eq('id', conversation_id)
      .eq('office_id', officeId)
      .select()
      .single();

    if (error) throw error;

    const { error: historyError } = await supabase
      .from('funnel_history')
      .insert({
        conversation_id,
        office_id: officeId,
        from_stage: oldStage,
        to_stage: new_stage,
        changed_by: req.user.id,
        reason: reason || 'manual_stage_change'
      });

    if (historyError) throw historyError;

    console.log(`[FUNNEL] Conversa ${hashIdentifier(conversation_id)}: ${oldStage || 'sem stage'} → ${new_stage}`);

    return res.status(200).json({
      success: true,
      conversation: data,
      message: `Conversa movida de ${oldStage || 'início'} para ${new_stage}`
    });
  } catch (error) {
    console.error('[FUNNEL] Erro ao atualizar stage:', error);
    return res.status(500).json({ error: 'Erro ao atualizar stage' });
  }
}
