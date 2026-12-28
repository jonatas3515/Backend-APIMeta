// Calendário forense determinístico para cálculo de prazos processuais.
//
// - Recesso forense (art. 220 do CPC): 20 de dezembro a 20 de janeiro,
//   inclusive, todos os anos — os dias de recesso NÃO contam.
// - Feriados nacionais do Brasil em dia útil (segunda a sexta) não contam
//   em prazos de dias úteis; em prazo corrido, vencimento em sábado,
//   domingo, feriado ou recesso prorroga para o 1º dia útil seguinte
//   (art. 224, §3º, do CPC).
// - Prazo em dias úteis (regra geral do art. 219 do CPC): o dia do começo
//   não se computa; a contagem inicia no primeiro dia útil seguinte
//   (art. 224, caput).
//
// Todas as datas são tratadas como dia civil (ano-mês-dia), sem fuso —
// entrada/saída no formato 'AAAA-MM-DD'.

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIso(date) {
  return `${date.y}-${pad2(date.m)}-${pad2(date.d)}`;
}

export function parseDateOnly(value) {
  const str = String(value || '').trim();
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

function fromParts(y, m, d) {
  return { y, m, d };
}

function dayOfWeek(date) {
  return new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay(); // 0=dom, 6=sáb
}

export function addDays(date, n) {
  const dt = new Date(Date.UTC(date.y, date.m - 1, date.d + n));
  return fromParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

// Recesso forense: 20/12 a 20/01 (inclusive), todos os anos.
export function isRecessoForense(date) {
  if (!date) return false;
  return (date.m === 12 && date.d >= 20) || (date.m === 1 && date.d <= 20);
}

// Páscoa (algoritmo de Meeus/Jones/Butcher) — base dos feriados móveis.
function easterDate(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d4 = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d4 - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const mm = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * mm + 114) / 31);
  const day = ((h + l - 7 * mm + 114) % 31) + 1;
  return fromParts(year, month, day);
}

const FIXED_HOLIDAY_NAMES = {
  '01-01': 'Confraternização Universal',
  '04-21': 'Tiradentes',
  '05-01': 'Dia do Trabalhador',
  '09-07': 'Independência do Brasil',
  '10-12': 'Nossa Senhora Aparecida',
  '11-02': 'Finados',
  '11-15': 'Proclamação da República',
  '11-20': 'Consciência Negra',
  '12-25': 'Natal'
};

// Feriados móveis: offsets em dias a partir da Páscoa.
const EASTER_HOLIDAY_NAMES = {
  '-48': 'Carnaval',
  '-47': 'Carnaval',
  '-2': 'Sexta-feira Santa',
  '60': 'Corpus Christi'
};

const FIXED_HOLIDAYS = Object.keys(FIXED_HOLIDAY_NAMES);

// Conjunto de feriados nacionais ('AAAA-MM-DD') de um ano:
// fixos + Carnaval (segunda e terça, Páscoa -48 e -47), Sexta-feira Santa (-2)
// e Corpus Christi (+60).
export function holidaysForYear(year) {
  const set = new Set(FIXED_HOLIDAYS.map((md) => `${year}-${md}`));
  const easter = easterDate(year);
  for (const off of [-48, -47, -2, 60]) {
    set.add(toIso(addDays(easter, off)));
  }
  return set;
}

// Mapa nomeado ('AAAA-MM-DD' -> nome) — usado por grades de calendário.
export function namedHolidaysForYear(year) {
  const map = {};
  for (const [md, name] of Object.entries(FIXED_HOLIDAY_NAMES)) {
    map[`${year}-${md}`] = name;
  }
  const easter = easterDate(year);
  for (const [off, name] of Object.entries(EASTER_HOLIDAY_NAMES)) {
    map[toIso(addDays(easter, Number(off)))] = name;
  }
  return map;
}

export function isNationalHoliday(date) {
  if (!date) return false;
  // Feriado nacional "não conta" quando cai de segunda a sexta (o fim de
  // semana já é excluído por si só).
  if (dayOfWeek(date) === 0 || dayOfWeek(date) === 6) return false;
  const set = holidaysForYear(date.y);
  if (set.has(toIso(date))) return true;
  // Feriados móveis do ano anterior/podem incidir em janeiro deste ano
  // (Corpus Christi nunca cai em janeiro; guard defensivo por segurança).
  return holidaysForYear(date.y - 1).has(toIso(date));
}

export function isWeekend(date) {
  const w = dayOfWeek(date);
  return w === 0 || w === 6;
}

// Dia útil forense = não é fim de semana, não é feriado nacional, não é recesso.
export function isBusinessDay(date) {
  return Boolean(date) && !isWeekend(date) && !isNationalHoliday(date) && !isRecessoForense(date);
}

export function nextBusinessDay(date) {
  let cur = addDays(date, 1);
  while (!isBusinessDay(cur)) cur = addDays(cur, 1);
  return cur;
}

// Normaliza o tipo de prazo informado pela IA ('úteis' | 'corridos' | variações).
export function normalizeDeadlineDayType(tipoDias) {
  const s = String(tipoDias || '').toLowerCase();
  if (/corrid/.test(s)) return 'corridos';
  // Regra geral do art. 219 do CPC: prazo processual conta-se em dias úteis.
  return 'uteis';
}

/**
 * Calcula a data limite de um prazo processual.
 * @param {string|object} startDate — data do ato/intimação ('AAAA-MM-DD' ou {y,m,d})
 * @param {number} days — número de dias do prazo
 * @param {string} tipoDias — 'úteis' | 'corridos' (default: 'úteis', art. 219)
 * @returns {string|null} 'AAAA-MM-DD' ou null se não calculável.
 */
export function computeDeadline(startDate, days, tipoDias) {
  const start = typeof startDate === 'string' ? parseDateOnly(startDate) : startDate;
  const n = Math.floor(Number(days));
  if (!start || !Number.isFinite(n) || n <= 0) return null;

  const type = normalizeDeadlineDayType(tipoDias);

  // Se o ato foi publicado em dia não útil (recesso, fim de semana ou
  // feriado), o prazo só começa a correr do 1º dia útil seguinte.
  const effectiveStart = isBusinessDay(start) ? start : nextBusinessDay(start);

  if (type === 'corridos') {
    // Dia do começo excluído e dia do vencimento incluído (art. 224, CPC).
    let due = addDays(effectiveStart, n);
    // Vencimento em fim de semana/feriado/recesso prorroga para o 1º dia útil.
    while (!isBusinessDay(due)) due = addDays(due, 1);
    return toIso(due);
  }

  // Dias úteis: a contagem inicia no primeiro dia útil seguinte ao ato.
  let cur = nextBusinessDay(effectiveStart);
  let counted = 1;
  while (counted < n) {
    cur = nextBusinessDay(cur);
    counted += 1;
  }
  return toIso(cur);
}
