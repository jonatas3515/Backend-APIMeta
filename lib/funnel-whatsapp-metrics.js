function toISODate(value) {
  const d = new Date(value);
  return d.toISOString().split('T')[0];
}

function safeDate(value) {
  return value ? new Date(value).toISOString() : null;
}

function inRange(date, from, to) {
  if (!date) return false;
  const d = new Date(date).getTime();
  if (from && d < new Date(from).getTime()) return false;
  if (to && d > new Date(to).getTime()) return false;
  return true;
}

const EVENT_TYPES = ['first_contact', 'qualification', 'proposal_sent', 'negotiation', 'closed', 'lost'];
const STAGE_TO_EVENT_TYPE = {
  lead_novo: 'first_contact',
  intake_concluido: 'qualification',
  proposta_enviada: 'proposal_sent',
  contrato_assinado: 'closed',
  encerrado: 'lost'
};

function eventTypeFromHistoryRow(row) {
  if (EVENT_TYPES.includes(row.to_stage)) return row.to_stage;
  try {
    const reason = typeof row.reason === 'string' ? JSON.parse(row.reason) : row.reason;
    if (reason && EVENT_TYPES.includes(reason.eventType)) return reason.eventType;
  } catch (_) {}
  return STAGE_TO_EVENT_TYPE[row.to_stage] || null;
}

function emptyMetrics(from, to) {
  return {
    period: { from: safeDate(from), to: safeDate(to) },
    volumeByDay: [],
    avgResponseSeconds: 0,
    stageDistribution: {},
    eventDistribution: {},
    conversionRate: 0,
    totalConversations: 0,
    totalMessages: 0
  };
}

export async function computeFunnelWhatsAppMetrics(supabase, filters = {}) {
  const { from, to, conversationId, stage, officeId } = filters;

  let convQuery = supabase
    .from('conversations')
    .select('id, funnel_stage, first_contact_at, first_response_at, converted_at, closed_at')
    .order('created_at', { ascending: true });

  if (officeId) convQuery = convQuery.eq('office_id', officeId);
  if (conversationId) convQuery = convQuery.eq('id', conversationId);

  const convRes = await convQuery;
  if (convRes.error) throw convRes.error;
  const conversations = (convRes.data || []);
  const conversationIds = conversations.map((conversation) => conversation.id).filter(Boolean);

  if (officeId && conversationIds.length === 0) {
    return emptyMetrics(from, to);
  }

  let messagesQuery = supabase
    .from('messages')
    .select('created_at, direction, conversation_id')
    .order('created_at', { ascending: true });

  if (officeId) messagesQuery = messagesQuery.in('conversation_id', conversationIds);
  if (from) messagesQuery = messagesQuery.gte('created_at', from);
  if (to) messagesQuery = messagesQuery.lte('created_at', to);
  if (conversationId) messagesQuery = messagesQuery.eq('conversation_id', conversationId);

  let historyQuery = supabase
    .from('funnel_history')
    .select('to_stage, reason, created_at, conversation_id')
    .order('created_at', { ascending: true });

  if (officeId) historyQuery = historyQuery.eq('office_id', officeId);
  if (from) historyQuery = historyQuery.gte('created_at', from);
  if (to) historyQuery = historyQuery.lte('created_at', to);
  if (conversationId) historyQuery = historyQuery.eq('conversation_id', conversationId);

  const [messagesRes, historyRes] = await Promise.all([
    messagesQuery,
    historyQuery
  ]);

  if (messagesRes.error) throw messagesRes.error;
  if (historyRes.error) throw historyRes.error;

  const messages = (messagesRes.data || []).filter(m => m && m.conversation_id);
  const history = (historyRes.data || []);

  const validConvs = conversations.filter(c =>
    c.first_contact_at && c.first_response_at && inRange(c.first_contact_at, from, to)
  );

  const volumeByDay = {};
  messages.forEach(m => {
    const day = toISODate(m.created_at);
    if (!volumeByDay[day]) volumeByDay[day] = { inbound: 0, outbound: 0 };
    volumeByDay[day][m.direction] += 1;
  });

  const responseTimes = [];
  validConvs.forEach(c => {
    const diff = new Date(c.first_response_at).getTime() - new Date(c.first_contact_at).getTime();
    if (diff >= 0) responseTimes.push(diff);
  });

  const avgResponseSeconds = responseTimes.length
    ? Math.round(responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length / 1000)
    : 0;

  const stageDistribution = {};
  conversations.forEach(c => {
    if (stage && c.funnel_stage !== stage) return;
    stageDistribution[c.funnel_stage] = (stageDistribution[c.funnel_stage] || 0) + 1;
  });

  const eventDistribution = {};
  const eventTypesInHistory = history.map(eventTypeFromHistoryRow).filter(Boolean);
  eventTypesInHistory.forEach((eventType) => {
    eventDistribution[eventType] = (eventDistribution[eventType] || 0) + 1;
  });

  const firstContacts = eventTypesInHistory.filter((eventType) => eventType === 'first_contact').length;
  const closedCount = eventTypesInHistory.filter((eventType) => eventType === 'closed').length;
  const conversionRate = firstContacts > 0
    ? Number(((closedCount / firstContacts) * 100).toFixed(2))
    : 0;

  return {
    period: { from: safeDate(from), to: safeDate(to) },
    volumeByDay: Object.keys(volumeByDay).sort().map(day => ({
      date: day,
      inbound: volumeByDay[day].inbound,
      outbound: volumeByDay[day].outbound
    })),
    avgResponseSeconds,
    stageDistribution,
    eventDistribution,
    conversionRate,
    totalConversations: conversations.length,
    totalMessages: messages.length
  };
}
