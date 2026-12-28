import { createClient } from '@supabase/supabase-js';
import { getDefaultOfficeId } from './officeContext';
import { normalizeLegalArea } from './legalAreas';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

export async function loadClientMemory(conversationId, phone, officeId = null) {
  if (!supabase || !conversationId) return null;

  try {
    let conversationQuery = supabase
      .from('conversations')
      .select('*')
      .eq('id', conversationId);
    if (officeId) conversationQuery = conversationQuery.eq('office_id', officeId);

    const { data: conv, error: convError } = await conversationQuery.maybeSingle();

    if (convError || !conv) {
      console.warn('[CLIENT-MEMORY] Conversa não encontrada:', convError?.message);
      return null;
    }

    let casesQuery = supabase
      .from('cases')
      .select('*')
      .eq('conversation_id', conversationId)
      .neq('status', 'encerrado')
      .order('created_at', { ascending: false })
      .limit(1);
    if (officeId) casesQuery = casesQuery.eq('office_id', officeId);

    const { data: cases } = await casesQuery;

    const activeCase = cases?.[0] || null;

    let processes = [];
    if (activeCase) {
      const { data } = await supabase
        .from('case_processes')
        .select('*')
        .eq('case_id', activeCase.id)
        .order('last_checked_at', { ascending: false })
        .limit(5);
      processes = data || [];
    }

    const { data: reminders } = await supabase
      .from('chat_reminders')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('status', 'pending')
      .order('scheduled_for', { ascending: true })
      .limit(10);

    const { data: infoRequests } = await supabase
      .from('client_info_requests')
      .select('*')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(5);

    let insights = [];
    const canUseLegacySharedInsights = String(officeId || '') === String(getDefaultOfficeId());
    if (conv.legal_area && canUseLegacySharedInsights) {
      let query = supabase
        .from('case_insights')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(10);

      if (conv.case_type) query = query.eq('case_type', conv.case_type);

      const { data } = await query;
      const wantedArea = normalizeLegalArea(conv.legal_area);
      insights = (data || [])
        .filter((r) => normalizeLegalArea(r.legal_area) === wantedArea)
        .slice(0, 3);
    }

    return {
      conv,
      activeCase,
      processes,
      reminders,
      infoRequests,
      insights,
      phone
    };
  } catch (error) {
    console.error('[CLIENT-MEMORY] Erro ao carregar memória:', error);
    return null;
  }
}

export function formatClientMemory(memory) {
  if (!memory) return '';

  const { conv, activeCase, processes, reminders, infoRequests, insights } = memory;
  const sections = [];

  // Campos de formulário do intake antigo (case_summary, municipality, agency,
  // client_role) não são apresentados ao modelo: podem misturar assuntos e não
  // são fatos confirmados. Os dados permanecem no banco, apenas não entram
  // como contexto.
  void conv;

  if (activeCase) {
    const deadline = activeCase.deadline_date
      ? new Date(activeCase.deadline_date).toLocaleDateString('pt-BR')
      : 'Sem prazo';

    sections.push(
      `CASO ATIVO\n- Status: ${activeCase.status || 'Não especificado'}\n- Etapa: ${activeCase.funnel_stage || 'Não especificada'}\n- Prazo: ${deadline}`
    );
  }

  if (processes && processes.length > 0) {
    const list = processes
      .map(
        (p) =>
          `- ${p.process_number_normalized || p.process_number || 'sem número'}: ${p.last_movement_summary || 'sem movimentação recente'}`
      )
      .join('\n');
    sections.push(`PROCESSOS MONITORADOS\n${list}`);
  }

  if (reminders && reminders.length > 0) {
    const list = reminders
      .map((r) => `- ${r.title || r.message || r.reminder_type}`)
      .join('\n');
    sections.push(`PENDÊNCIAS\n${list}`);
  }

  if (infoRequests && infoRequests.length > 0) {
    const last = infoRequests[0];
    sections.push(
      `ÚLTIMA CONSULTA DO CLIENTE\n- Tipo: ${last.intent_type}\n- Pergunta: ${last.request_text}`
    );
  }

  if (insights && insights.length > 0) {
    const list = insights
      .map((i) => `- ${i.legal_area}/${i.case_type}: ${(i.summary || '').substring(0, 200)}`)
      .join('\n');
    sections.push(`APRENDIZADO DE CASOS SEMELHANTES\n${list}`);
  }

  if (sections.length === 0) return '';

  return `CONTEXTO HISTÓRICO — pode conter informações antigas; dê prioridade à mensagem atual e não trate campos de formulário antigos como fatos confirmados.\n\n${sections.join('\n\n')}`;
}
