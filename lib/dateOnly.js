const BRASIL_TIME_ZONE = 'America/Sao_Paulo';

export function normalizeDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return dateOnlyInTimeZone(value, BRASIL_TIME_ZONE);
  }
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [, y, m, d] = match;
  const month = Number(m);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${m}-${d}`;
}

export function dateOnlyInTimeZone(date = new Date(), timeZone = BRASIL_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function todayDateOnly() {
  return dateOnlyInTimeZone(new Date(), BRASIL_TIME_ZONE);
}

export function addDaysDateOnly(dateOnly, days) {
  const normalized = normalizeDateOnly(dateOnly);
  if (!normalized) return null;
  const [y, m, d] = normalized.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + Number(days || 0), 12));
  return utc.toISOString().slice(0, 10);
}

export function parseDateOnlyLocal(value, hour = 12) {
  const normalized = normalizeDateOnly(value);
  if (!normalized) return null;
  const [y, m, d] = normalized.split('-').map(Number);
  return new Date(y, m - 1, d, hour, 0, 0, 0);
}

export function compareDateOnly(a, b) {
  const da = normalizeDateOnly(a);
  const db = normalizeDateOnly(b);
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  return da < db ? -1 : da > db ? 1 : 0;
}

export function daysUntilDateOnly(value, base = todayDateOnly()) {
  const target = normalizeDateOnly(value);
  const start = normalizeDateOnly(base);
  if (!target || !start) return null;
  const [ty, tm, td] = target.split('-').map(Number);
  const [by, bm, bd] = start.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

export function formatDateOnlyBR(value) {
  const normalized = normalizeDateOnly(value);
  if (!normalized) return '-';
  const [y, m, d] = normalized.split('-');
  return `${d}/${m}/${y}`;
}

export function operationalDateOnly(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return normalizeDateOnly(value);
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateOnlyInTimeZone(date, BRASIL_TIME_ZONE);
}

export function utcStartForBrazilDateOnly(value) {
  const normalized = normalizeDateOnly(value);
  return normalized ? `${normalized}T03:00:00.000Z` : null;
}

export function utcEndForBrazilDateOnly(value) {
  const normalized = normalizeDateOnly(value);
  if (!normalized) return null;
  return `${addDaysDateOnly(normalized, 1)}T02:59:59.999Z`;
}

export function hourInBrasilTimeZone(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BRASIL_TIME_ZONE,
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  return Number.isNaN(hour) ? null : hour;
}

export { BRASIL_TIME_ZONE };
