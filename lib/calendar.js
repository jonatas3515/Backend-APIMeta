import { createClient } from '@supabase/supabase-js';
import { getVisibleCaseIds } from './caseVisibility';
import { utcEndForBrazilDateOnly, utcStartForBrazilDateOnly } from './dateOnly';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

function escapeIcalText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '');
}

function parseDate(date, time = null) {
  const [hours, minutes] = time ? time.split(':').map(Number) : [0, 0];
  const d = new Date(date + 'T00:00:00');
  d.setHours(hours, minutes, 0, 0);
  return d;
}

function toIcalDateTime(d, allDay = false) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (allDay) return `${year}${month}${day}`;
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `${year}${month}${day}T${h}${m}${s}`;
}

function toIcalUtcDateTime(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return d;
}

export async function getIcalEvents(startDate, endDate, officeId = null, user = null) {
  if (!supabaseAdmin) {
    throw new Error('Supabase não configurado');
  }

  const events = [];
  const visibleCaseIds = user ? await getVisibleCaseIds(supabaseAdmin, user, officeId) : null;
  const visibleCases = Array.isArray(visibleCaseIds) ? new Set(visibleCaseIds) : null;
  const canIncludeCase = (caseId) => !visibleCases || !caseId || visibleCases.has(caseId);

  // Prazos de casos
  try {
    const { data: cases } = await supabaseAdmin
      .from('cases')
      .select('id, conversation_id, title, deadline_date, deadline_type, priority, legal_area, case_type, municipality, status')
      .eq('office_id', officeId)
      .gte('deadline_date', startDate)
      .lte('deadline_date', endDate)
      .order('deadline_date', { ascending: true });

    (cases || []).filter((c) => canIncludeCase(c.id)).forEach(c => {
      const endDateAllDay = addDays(c.deadline_date, 1);
      events.push({
        id: `case-deadline-${c.id}`,
        start: `;VALUE=DATE:${toIcalDateTime(parseDate(c.deadline_date), true)}`,
        end: `;VALUE=DATE:${toIcalDateTime(endDateAllDay, true)}`,
        summary: `Prazo: ${c.deadline_type} - ${c.title || 'Caso #' + c.id}`,
        description: escapeIcalText(`Caso #${c.id}\\nTipo: ${c.case_type || '-'}\\nÁrea: ${c.legal_area || '-'}\\nMunicípio: ${c.municipality || '-'}\\nPrioridade: ${c.priority || '-'}\\nStatus: ${c.status || '-'}`),
        url: `https://backend-apimeta.vercel.app/?tab=cases&case_id=${c.id}`
      });
    });
  } catch (error) {
    console.error('[CALENDAR] Erro ao buscar cases:', error);
  }

  // Lembretes
  try {
    const { data: reminders } = await supabaseAdmin
      .from('chat_reminders')
      .select('id, case_id, conversation_id, title, message, scheduled_for, reminder_type, priority, caseInfo:cases(title, id, conversation_id)')
      .eq('office_id', officeId)
      .gte('scheduled_for', utcStartForBrazilDateOnly(startDate))
      .lte('scheduled_for', utcEndForBrazilDateOnly(endDate))
      .order('scheduled_for', { ascending: true });

    (reminders || []).filter((r) => canIncludeCase(r.case_id)).forEach(r => {
      const startUtc = toIcalUtcDateTime(r.scheduled_for);
      const endUtc = toIcalUtcDateTime(new Date(new Date(r.scheduled_for).getTime() + 60 * 60 * 1000));
      if (!startUtc || !endUtc) return;
      events.push({
        id: `reminder-${r.id}`,
        start: `:${startUtc}`,
        end: `:${endUtc}`,
        summary: `Lembrete: ${r.reminder_type} - ${r.title || r.message || 'Sem título'}`,
        description: escapeIcalText(`${r.message || r.title || ''}\nTipo: ${r.reminder_type || '-'}\nPrioridade: ${r.priority || '-'}${r.case_id ? `\nCaso: ${r.caseInfo?.title || '#' + r.case_id}` : ''}`),
        url: r.case_id ? `https://backend-apimeta.vercel.app/?tab=cases&case_id=${r.case_id}` : 'https://backend-apimeta.vercel.app/'
      });
    });
  } catch (error) {
    console.error('[CALENDAR] Erro ao buscar lembretes:', error);
  }

  // Eventos do caso
  try {
    const { data: caseEvents } = await supabaseAdmin
      .from('case_events')
      .select('id, case_id, event_date, event_time, event_type, description, priority, location, caseInfo:cases(title, id, conversation_id)')
      .eq('office_id', officeId)
      .gte('event_date', startDate)
      .lte('event_date', endDate)
      .order('event_date', { ascending: true });

    (caseEvents || []).filter((e) => canIncludeCase(e.case_id)).forEach(e => {
      const hasTime = e.event_time && /^\d{1,2}:\d{2}$/.test(e.event_time);
      const startDateObj = hasTime ? parseDate(e.event_date, e.event_time) : parseDate(e.event_date);
      const endDateObj = hasTime
        ? new Date(startDateObj.getTime() + 60 * 60 * 1000)
        : addDays(e.event_date, 1);
      const start = hasTime
        ? `:${toIcalDateTime(startDateObj)}`
        : `;VALUE=DATE:${toIcalDateTime(startDateObj, true)}`;
      const end = hasTime
        ? `:${toIcalDateTime(endDateObj)}`
        : `;VALUE=DATE:${toIcalDateTime(endDateObj, true)}`;

      events.push({
        id: `case-event-${e.id}`,
        start,
        end,
        summary: `${e.event_type} - ${e.caseInfo?.title || 'Caso #' + e.case_id}`,
        description: escapeIcalText(`${e.description || ''}\\nTipo: ${e.event_type || '-'}\\nPrioridade: ${e.priority || '-'}\\nLocal: ${e.location || '-'}\\nCaso: ${e.caseInfo?.title || '#' + e.case_id}`),
        url: `https://backend-apimeta.vercel.app/?tab=cases&case_id=${e.case_id}`
      });
    });
  } catch (error) {
    console.error('[CALENDAR] Erro ao buscar eventos:', error);
  }

  // Agendamentos de atendimento (intervalo real starts_at/ends_at em UTC)
  try {
    const { data: appointments } = await supabaseAdmin
      .from('appointments')
      .select('id, conversation_id, client_name, client_phone, starts_at, ends_at, status, origin, notes')
      .eq('office_id', officeId)
      .in('status', ['confirmed', 'completed', 'no_show'])
      .gte('starts_at', utcStartForBrazilDateOnly(startDate))
      .lte('starts_at', utcEndForBrazilDateOnly(endDate))
      .order('starts_at', { ascending: true });

    (appointments || []).forEach(a => {
      const startUtc = toIcalUtcDateTime(a.starts_at);
      const endUtc = toIcalUtcDateTime(a.ends_at);
      if (!startUtc || !endUtc) return;
      const statusLabel = { confirmed: 'Confirmado', completed: 'Concluído', no_show: 'Não compareceu' }[a.status] || a.status;
      events.push({
        id: `appointment-${a.id}`,
        start: `:${startUtc}`,
        end: `:${endUtc}`,
        summary: `Atendimento: ${a.client_name || 'Cliente'}`,
        description: escapeIcalText(`${a.notes || ''}\\nTelefone: ${a.client_phone || '-'}\\nStatus: ${statusLabel}\\nOrigem: ${a.origin === 'assistant' ? 'Assistente WhatsApp' : 'Manual'}`),
        url: 'https://backend-apimeta.vercel.app/?tab=monthly-calendar'
      });
    });
  } catch (error) {
    console.error('[CALENDAR] Erro ao buscar agendamentos:', error);
  }

  return events;
}

export function generateIcal(events, officeName = null) {
  const brand = officeName || 'Agenda Jurídica';
  const prodId = (officeName || 'JusJNC').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const now = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${prodId}//Agenda Juridica//PT`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:Agenda Jurídica - ${brand}`,
    'X-WR-TIMEZONE:America/Bahia'
  ];

  events.forEach(event => {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${event.id}@jusjnc.local`);
    lines.push(`DTSTAMP:${now}`);
    lines.push(`DTSTART${event.start}`);
    lines.push(`DTEND${event.end}`);
    lines.push(`SUMMARY:${event.summary}`);
    if (event.description) {
      // Quebra linhas longas (máx 75 caracteres conforme RFC 5545)
      const desc = `DESCRIPTION:${event.description}`;
      for (let i = 0; i < desc.length; i += 74) {
        const prefix = i === 0 ? '' : ' ';
        lines.push(`${prefix}${desc.slice(i, i + 74)}`);
      }
    }
    if (event.url) {
      lines.push(`URL:${event.url}`);
    }
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
