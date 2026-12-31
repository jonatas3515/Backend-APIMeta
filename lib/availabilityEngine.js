/**
 * Motor deterministico de disponibilidade de agendamentos.
 *
 * Regra central: o LLM NUNCA inventa horarios — ele so oferece e confirma
 * slots retornados por este motor. Todas as fontes de bloqueio sao aplicadas
 * aqui, em ordem:
 *   grade semanal (office_availability.weekly_hours)
 *   - feriados nacionais (lib/legalDeadlineCalendar)
 *   - bloqueios do escritorio (availability_blocks, inclusive recurs_yearly)
 *   - agendamentos confirmados (appointments)
 *   - antecedencia minima (min_notice_hours) e horizonte (booking_window_days)
 *
 * Datas civis sao avaliadas em America/Sao_Paulo (UTC-3 fixo; o Brasil nao
 * tem horario de verao desde 2019).
 */

import { namedHolidaysForYear } from './legalDeadlineCalendar';

const BRAZIL_TZ = 'America/Sao_Paulo';
const BRAZIL_OFFSET = '-03:00';
const MAX_WINDOW_DAYS = 90;
const MAX_SLOTS_PER_DAY = 24;

/** Converte data civil (YYYY-MM-DD) + hora (HH:MM) em instante UTC (Date). */
export function civilToUtc(dateOnly, timeHHMM) {
  const t = String(timeHHMM || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly || '')) return null;
  if (!/^\d{1,2}:\d{2}$/.test(t)) return null;
  const [h, m] = t.split(':').map(Number);
  if (h > 23 || m > 59) return null;
  const d = new Date(`${dateOnly}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00${BRAZIL_OFFSET}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Dia da semana (0=dom..6=sab) de uma data civil — independe de fuso. */
export function weekdayOf(dateOnly) {
  const [y, m, d] = String(dateOnly).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDaysCivil(dateOnly, days) {
  const [y, m, d] = String(dateOnly).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** Data civil de hoje em America/Sao_Paulo. */
export function todayCivil(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRAZIL_TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Partes civis (ano, mes, dia, hora, minuto) de um instante em Sao_Paulo. */
export function civilPartsOf(instant) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRAZIL_TZ,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(instant));
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    dateOnly: `${get('year')}-${get('month')}-${get('day')}`
  };
}

/** Valida e normaliza weekly_hours: { weekday: [{start,end}] } → Map<weekday, [{startMin,endMin}]> */
export function normalizeWeeklyHours(weeklyHours) {
  const map = new Map();
  if (!weeklyHours || typeof weeklyHours !== 'object') return map;
  for (const [key, ranges] of Object.entries(weeklyHours)) {
    const weekday = Number(key);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) continue;
    if (!Array.isArray(ranges)) continue;
    const clean = [];
    for (const r of ranges) {
      const s = parseHHMM(r?.start);
      const e = parseHHMM(r?.end);
      if (s === null || e === null || e <= s) continue;
      clean.push({ startMin: s, endMin: e });
    }
    if (clean.length) map.set(weekday, clean.sort((a, b) => a.startMin - b.startMin));
  }
  return map;
}

function parseHHMM(value) {
  const m = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/**
 * Expande um bloco recurs_yearly para o ano alvo. Blocos nao recorrentes sao
 * devolvidos como estao. Para blocos recorrentes, preserva mes/dia/hora civil.
 */
function blockRangeForYear(block, targetYear) {
  if (!block.recurs_yearly) {
    return { start: new Date(block.starts_at), end: new Date(block.ends_at) };
  }
  const s = civilPartsOf(block.starts_at);
  const e = civilPartsOf(block.ends_at);
  const yearDelta = targetYear - s.year;
  if (yearDelta === 0) {
    return { start: new Date(block.starts_at), end: new Date(block.ends_at) };
  }
  const start = civilToUtc(
    `${targetYear}-${String(s.month).padStart(2, '0')}-${String(s.day).padStart(2, '0')}`,
    `${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`
  );
  const endDateOnly = `${e.year + yearDelta}-${String(e.month).padStart(2, '0')}-${String(e.day).padStart(2, '0')}`;
  const end = civilToUtc(endDateOnly, `${String(e.hour).padStart(2, '0')}:${String(e.minute).padStart(2, '0')}`);
  if (!start || !end) return null;
  return { start, end };
}

/**
 * Slots livres de UM dia civil.
 * @param {string} dateOnly - 'YYYY-MM-DD'
 * @param {Map} weeklyMap - normalizeWeeklyHours()
 * @param {number} slotMinutes - duracao do atendimento
 * @param {Array} blocks - linhas de availability_blocks
 * @param {Array} appointments - linhas de appointments status 'confirmed'
 * @param {Set} nationalHolidays - Set de 'YYYY-MM-DD'
 * @param {Date} earliest - instante minimo permitido (now + min_notice)
 */
export function computeDaySlots({ dateOnly, weeklyMap, slotMinutes, blocks = [], appointments = [], nationalHolidays = new Set(), earliest = null }) {
  const weekday = weekdayOf(dateOnly);
  const ranges = weeklyMap.get(weekday) || [];
  if (!ranges.length) return [];
  if (nationalHolidays.has(dateOnly)) return [];

  const [year] = dateOnly.split('-').map(Number);

  // Intervalos bloqueados no dia (blocos + agendamentos confirmados)
  const busy = [];
  for (const b of blocks) {
    const range = blockRangeForYear(b, year);
    if (!range || Number.isNaN(range.start.getTime()) || Number.isNaN(range.end.getTime())) continue;
    busy.push(range);
  }
  for (const a of appointments) {
    const start = new Date(a.starts_at);
    const end = new Date(a.ends_at);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    busy.push({ start, end });
  }

  const slots = [];
  for (const r of ranges) {
    const rangeStart = civilToUtc(dateOnly, minutesToHHMM(r.startMin));
    const rangeEnd = civilToUtc(dateOnly, minutesToHHMM(r.endMin));
    if (!rangeStart || !rangeEnd) continue;

    let cursor = rangeStart.getTime();
    const limit = rangeEnd.getTime();
    while (cursor + slotMinutes * 60000 <= limit && slots.length < MAX_SLOTS_PER_DAY) {
      const slotStart = new Date(cursor);
      const slotEnd = new Date(cursor + slotMinutes * 60000);
      if (!earliest || slotStart >= earliest) {
        const overlaps = busy.some((b) => slotStart < b.end && slotEnd > b.start);
        if (!overlaps) {
          slots.push({ startsAt: slotStart.toISOString(), endsAt: slotEnd.toISOString() });
        }
      }
      cursor += slotMinutes * 60000;
    }
  }
  return slots;
}

function minutesToHHMM(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** true se o escritorio tem agendamento assistido habilitado e grade configurada. */
export function isAssistantBookingReady(config) {
  if (!config || config.assistant_booking_enabled !== true) return false;
  return normalizeWeeklyHours(config.weekly_hours).size > 0;
}

/**
 * Carrega config + bloqueios + agendamentos e devolve os slots livres por dia.
 * Retorna { config, days: [{date, weekday, slots:[{startsAt,endsAt}]}] }.
 * days vem vazio quando o escritorio nao tem grade configurada.
 */
export async function computeAvailableSlots({ supabase, officeId, days = null, now = new Date() }) {
  const { data: config } = await supabase
    .from('office_availability')
    .select('*')
    .eq('office_id', officeId)
    .maybeSingle();

  const weeklyMap = normalizeWeeklyHours(config?.weekly_hours);
  const windowDays = Math.min(
    Math.max(Number(days || config?.booking_window_days || 14), 1),
    MAX_WINDOW_DAYS
  );
  const slotMinutes = Math.min(Math.max(Number(config?.slot_duration_minutes || 60), 15), 480);
  const minNoticeMs = Math.max(Number(config?.min_notice_hours ?? 2), 0) * 3600000;

  const today = todayCivil(now);
  const endDate = addDaysCivil(today, windowDays - 1);
  const earliest = new Date(now.getTime() + minNoticeMs);

  const rangeStartUtc = civilToUtc(today, '00:00');
  const rangeEndUtc = civilToUtc(addDaysCivil(endDate, 1), '00:00');

  const [blocksR, apptsR] = await Promise.all([
    supabase
      .from('availability_blocks')
      .select('id, kind, label, starts_at, ends_at, recurs_yearly')
      .eq('office_id', officeId)
      .or(`recurs_yearly.eq.true,and(starts_at.lt.${rangeEndUtc.toISOString()},ends_at.gt.${rangeStartUtc.toISOString()})`),
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at')
      .eq('office_id', officeId)
      .eq('status', 'confirmed')
      .gte('starts_at', rangeStartUtc.toISOString())
      .lt('starts_at', rangeEndUtc.toISOString())
  ]);

  const blocks = blocksR.data || [];
  const appointments = apptsR.data || [];

  // Feriados nacionais dos anos cobertos pela janela
  const years = new Set([Number(today.slice(0, 4)), Number(endDate.slice(0, 4))]);
  const nationalHolidays = new Set();
  for (const y of years) {
    Object.keys(namedHolidaysForYear(y)).forEach((iso) => nationalHolidays.add(iso));
  }

  const result = { config: config || null, days: [] };
  if (!weeklyMap.size) return result;

  for (let i = 0; i < windowDays; i++) {
    const dateOnly = addDaysCivil(today, i);
    const slots = computeDaySlots({
      dateOnly, weeklyMap, slotMinutes, blocks, appointments, nationalHolidays, earliest
    });
    if (slots.length) {
      result.days.push({ date: dateOnly, weekday: weekdayOf(dateOnly), slots });
    }
  }
  return result;
}

/** Verifica se um intervalo especifico esta livre (para validar POST de agendamento). */
export async function isIntervalFree({ supabase, officeId, startsAt, endsAt, ignoreAppointmentId = null }) {
  const query = supabase
    .from('appointments')
    .select('id')
    .eq('office_id', officeId)
    .eq('status', 'confirmed')
    .lt('starts_at', endsAt)
    .gt('ends_at', startsAt);
  if (ignoreAppointmentId) query.neq('id', ignoreAppointmentId);
  const { data } = await query.limit(1);
  if (data && data.length) return { free: false, reason: 'slot_taken' };

  const { data: blocks } = await supabase
    .from('availability_blocks')
    .select('id, starts_at, ends_at, recurs_yearly')
    .eq('office_id', officeId);
  const year = civilPartsOf(startsAt).year;
  for (const b of blocks || []) {
    const r = blockRangeForYear(b, year);
    if (r && new Date(startsAt) < r.end && new Date(endsAt) > r.start) {
      return { free: false, reason: 'blocked', block_id: b.id };
    }
  }

  const dateOnly = civilPartsOf(startsAt).dateOnly;
  const national = new Set(Object.keys(namedHolidaysForYear(year)));
  if (national.has(dateOnly)) return { free: false, reason: 'national_holiday' };

  return { free: true };
}
