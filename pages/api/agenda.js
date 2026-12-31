import { createClient } from '@supabase/supabase-js';
import { askGemini } from '@/lib/ai';
import { withAuth, getTenantOfficeId } from '@/lib/auth';
import { safeLog, safeError } from '@/lib/safeLogger';
import { getVisibleCaseIds } from '@/lib/caseVisibility';
import { addDaysDateOnly, todayDateOnly } from '@/lib/dateOnly';
import { normalizeLegalArea } from '@/lib/legalAreas';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

async function handler(req, res) {
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const { method } = req;

  try {
    if (method === 'GET') {
      return handleGet(req, res);
    } else if (method === 'POST') {
      return handlePost(req, res);
    } else {
      return res.status(405).json({ error: 'Método não permitido' });
    }
  } catch (error) {
    safeError('agenda_handler_error', error, { route: '/api/agenda' });
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });

function generateRequestId(req) {
  return req.headers['x-request-id'] || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function filterItemsByCaseVisibility(items, user, officeId) {
  const visibleCaseIds = await getVisibleCaseIds(supabase, user, officeId);
  if (!Array.isArray(visibleCaseIds)) return items || [];
  const visible = new Set(visibleCaseIds);
  return (items || []).filter((item) => !item.case_id || visible.has(item.case_id));
}

async function enrichAgendaItems(items, startDate, endDate) {
  if (!items || items.length === 0) return;

  const caseIds = new Set();
  const reminderIds = new Set();
  const eventCaseIds = new Set();
  const appointmentIds = new Set();

  items.forEach((item) => {
    if (item.item_type === 'case_deadline' && item.case_id) {
      caseIds.add(item.case_id);
    } else if (item.item_type === 'reminder' && item.reminder_id) {
      reminderIds.add(item.reminder_id);
    } else if (item.item_type === 'case_event' && item.case_id) {
      eventCaseIds.add(item.case_id);
    } else if (item.item_type === 'appointment' && item.appointment_id) {
      appointmentIds.add(item.appointment_id);
    }
  });

  const [caseResult, reminderResult, eventResult, appointmentResult] = await Promise.allSettled([
    caseIds.size
      ? supabase.from('cases').select('id, updated_at').in('id', Array.from(caseIds))
      : { data: [] },
    reminderIds.size
      ? supabase.from('chat_reminders').select('id, updated_at').in('id', Array.from(reminderIds))
      : { data: [] },
    eventCaseIds.size
      ? supabase
          .from('case_events')
          .select('id, case_id, event_date, updated_at')
          .gte('event_date', startDate)
          .lte('event_date', endDate)
          .in('case_id', Array.from(eventCaseIds))
      : { data: [] },
    appointmentIds.size
      ? supabase
          .from('appointments')
          .select('id, updated_at, starts_at, ends_at, status, client_name, client_phone')
          .in('id', Array.from(appointmentIds))
      : { data: [] }
  ]);

  const caseMap = new Map();
  (caseResult.value?.data || []).forEach((row) => {
    caseMap.set(row.id, row.updated_at);
  });

  const reminderMap = new Map();
  (reminderResult.value?.data || []).forEach((row) => {
    reminderMap.set(row.id, row.updated_at);
  });

  const eventMap = new Map();
  (eventResult.value?.data || []).forEach((row) => {
    const key = `${row.case_id}::${row.event_date}`;
    const existing = eventMap.get(key);
    if (!existing || new Date(row.updated_at) > new Date(existing.updated_at)) {
      eventMap.set(key, row);
    }
  });

  const appointmentMap = new Map();
  (appointmentResult.value?.data || []).forEach((row) => {
    appointmentMap.set(row.id, row);
  });

  items.forEach((item) => {
    let internalUpdatedAt = null;
    let internalId = null;

    if (item.item_type === 'case_deadline' && item.case_id) {
      internalUpdatedAt = caseMap.get(item.case_id) || null;
      internalId = item.case_id;
    } else if (item.item_type === 'reminder' && item.reminder_id) {
      internalUpdatedAt = reminderMap.get(item.reminder_id) || null;
      internalId = item.reminder_id;
    } else if (item.item_type === 'case_event' && item.case_id && item.event_date) {
      const event = eventMap.get(`${item.case_id}::${item.event_date}`);
      if (event) {
        internalUpdatedAt = event.updated_at;
        internalId = event.id;
      }
    } else if (item.item_type === 'appointment' && item.appointment_id) {
      const appt = appointmentMap.get(item.appointment_id);
      if (appt) {
        internalUpdatedAt = appt.updated_at;
        internalId = appt.id;
        // Dados extras para a UI exibir horario/status reais do atendimento
        item.appointment_starts_at = appt.starts_at;
        item.appointment_ends_at = appt.ends_at;
        item.appointment_status = appt.status;
        item.appointment_client_phone = appt.client_phone;
      }
    }

    item.internal_updated_at = internalUpdatedAt;
    item.internal_id = internalId || item.case_id || item.appointment_id || null;
  });
}

async function handleGet(req, res) {
  const requestId = generateRequestId(req);
  const officeId = getTenantOfficeId(req);
  const { range = 'today', start_date, end_date, legal_area, municipality, agency, priority } = req.query;

  try {
    let startDate, endDate;

    if (range === 'today') {
      startDate = todayDateOnly();
      endDate = startDate;
    } else if (range === 'week') {
      startDate = todayDateOnly();
      endDate = addDaysDateOnly(startDate, 7);
    } else if (range === 'month') {
      startDate = todayDateOnly();
      endDate = addDaysDateOnly(startDate, 30);
    } else if (range === 'quarter' || range === '90days') {
      startDate = todayDateOnly();
      endDate = addDaysDateOnly(startDate, 90);
    } else if (range === 'past' || range === 'passed' || range === 'overdue') {
      startDate = addDaysDateOnly(todayDateOnly(), -180);
      endDate = addDaysDateOnly(todayDateOnly(), -1);
    } else if (start_date && end_date) {
      startDate = start_date;
      endDate = end_date;
    } else {
      return res.status(400).json({ error: 'Intervalo inválido' });
    }

    let items = null;
    let rpcError = null;

    try {
      const result = await supabase.rpc('get_agenda', {
        p_start_date: startDate,
        p_end_date: endDate,
        // legal_area é texto livre — o filtro acontece no JS via normalizeLegalArea (abaixo)
        p_legal_area: null,
        p_municipality: municipality ? municipality.toLowerCase() : null,
        p_agency: agency ? agency.toLowerCase() : null,
        p_priority: priority ? priority.toLowerCase() : null,
        p_office_id: officeId
      });
      if (result.error) throw result.error;
      items = result.data;
    } catch (error) {
      safeError('agenda_rpc_error', error, { requestId, route: '/api/agenda', method: 'GET' });
      rpcError = error;
    }

    if (items === null) {
      safeLog('info', 'agenda_fallback', { requestId, route: '/api/agenda', reason: 'rpc_failed' });
      try {
        const { data, error } = await supabase
          .from('agenda_consolidada')
          .select('*')
          .eq('office_id', officeId)
          .gte('event_date', startDate)
          .lte('event_date', endDate);

        if (error) throw error;

        const rawItems = data || [];
        items = rawItems.filter((item) => {
          if (municipality && item.municipality?.toLowerCase() !== municipality.toLowerCase()) return false;
          if (agency && item.agency?.toLowerCase() !== agency.toLowerCase()) return false;
          if (priority && item.priority?.toLowerCase() !== priority.toLowerCase()) return false;
          return true;
        });
      } catch (fallbackError) {
        safeError('agenda_fallback_error', fallbackError, { requestId, route: '/api/agenda', method: 'GET' });
        return res.status(500).json({
          error: 'Não foi possível carregar a agenda. Tente novamente.'
        });
      }
    }

    // legal_area é texto livre no cadastro — compara via normalizeLegalArea (cobre RPC e fallback)
    const wantedArea = normalizeLegalArea(legal_area);
    if (wantedArea) {
      items = (items || []).filter((item) => normalizeLegalArea(item.legal_area) === wantedArea);
    }

    items = await filterItemsByCaseVisibility(items, req.user, officeId);
    await enrichAgendaItems(items, startDate, endDate);

    const byDay = {};
    (items || []).forEach((item) => {
      const dateKey = item.event_date;
      if (!byDay[dateKey]) {
        byDay[dateKey] = [];
      }
      byDay[dateKey].push({
        item_type: item.item_type || 'evento',
        title: item.title || 'Sem título',
        event_type: item.event_type || '',
        priority: item.priority || 'media',
        legal_area: item.legal_area || '',
        case_type: item.case_type || '',
        municipality: item.municipality || '',
        agency: item.agency || '',
        event_time: item.event_time || null,
        case_id: item.case_id || null,
        reminder_id: item.reminder_id || null,
        appointment_id: item.appointment_id || null,
        conversation_id: item.conversation_id || null,
        status: item.status || null,
        appointment_starts_at: item.appointment_starts_at || null,
        appointment_ends_at: item.appointment_ends_at || null,
        appointment_status: item.appointment_status || null,
        appointment_client_phone: item.appointment_client_phone || null,
        internal_id: item.internal_id || item.case_id || null,
        internal_updated_at: item.internal_updated_at || null
      });
    });

    return res.status(200).json({
      range,
      start_date: startDate,
      end_date: endDate,
      by_day: byDay,
      total_items: (items || []).length
    });
  } catch (error) {
    safeError('agenda_get_error', error, { requestId, route: '/api/agenda', method: 'GET' });
    return res.status(500).json({
      error: 'Não foi possível carregar a agenda. Tente novamente.'
    });
  }
}

async function handlePost(req, res) {
  const requestId = generateRequestId(req);
  const { action } = req.body;

  try {
    if (action === 'summary') {
      const { range = 'today', start_date, end_date, legal_area } = req.body;

      let startDate, endDate;

      if (range === 'today') {
        startDate = todayDateOnly();
        endDate = startDate;
      } else if (range === 'week') {
        startDate = todayDateOnly();
        endDate = addDaysDateOnly(startDate, 7);
      } else if (range === 'month') {
        startDate = todayDateOnly();
        endDate = addDaysDateOnly(startDate, 30);
      } else if (range === 'quarter' || range === '90days') {
        startDate = todayDateOnly();
        endDate = addDaysDateOnly(startDate, 90);
      } else if (range === 'past' || range === 'passed' || range === 'overdue') {
        startDate = addDaysDateOnly(todayDateOnly(), -180);
        endDate = addDaysDateOnly(todayDateOnly(), -1);
      } else if (start_date && end_date) {
        startDate = start_date;
        endDate = end_date;
      } else {
        return res.status(400).json({ error: 'Intervalo inválido' });
      }

      const officeId = getTenantOfficeId(req);
      const { data: items, error } = await supabase.rpc('get_agenda', {
        p_start_date: startDate,
        p_end_date: endDate,
        p_legal_area: null,
        p_municipality: null,
        p_agency: null,
        p_priority: null,
        p_office_id: officeId
      });

      if (error) throw error;

      const wantedArea = normalizeLegalArea(legal_area);
      const areaFiltered = wantedArea
        ? (items || []).filter((item) => normalizeLegalArea(item.legal_area) === wantedArea)
        : (items || []);
      const visibleItems = await filterItemsByCaseVisibility(areaFiltered, req.user, officeId);

      if (!visibleItems || visibleItems.length === 0) {
        return res.status(200).json({
          range,
          summary: 'Nenhum prazo ou lembrete agendado para este período.'
        });
      }

      const agendaData = visibleItems.map(i => ({
        date: i.event_date,
        title: i.title,
        type: i.item_type || 'evento',
        priority: i.priority,
        area: i.legal_area || 'Geral',
        location: i.municipality
      }));

      const agendaText = agendaData
        .map(item => {
          const location = item.location ? ` em ${item.location}` : '';
          return `- ${item.date}: ${item.title} (${item.type}, prioridade ${item.priority || 'média'}, ${item.area}${location})`;
        })
        .join('\n');

      const officeName = req.user?.office?.name || 'o escritório';
      const prompt = `Você é um assistente jurídico do escritório ${officeName}. 
Baseado na agenda abaixo, gere um resumo executivo em tom informativo e operacional (não jurídico).
O resumo deve ser conciso (2-4 frases) e destacar os prazos mais urgentes.

AGENDA:
${agendaText}

Gere um resumo que:
1. Destaque os itens de alta prioridade
2. Mencione a quantidade total de prazos/lembretes
3. Seja em tom conversacional, não formal
4. Seja útil para um advogado ocupado

Responda APENAS com o resumo, sem explicações adicionais.`;

      const summary = await askGemini(prompt, '');

      return res.status(200).json({
        range,
        start_date: startDate,
        end_date: endDate,
        total_items: agendaData.length,
        summary: summary || 'Não foi possível gerar o resumo'
      });
    }
  } catch (error) {
    safeError('agenda_summary_error', error, { requestId, route: '/api/agenda', method: 'POST' });
    return res.status(500).json({ error: 'Não foi possível gerar o resumo. Tente novamente.' });
  }
}
