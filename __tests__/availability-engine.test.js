const {
  civilToUtc,
  weekdayOf,
  addDaysCivil,
  todayCivil,
  civilPartsOf,
  normalizeWeeklyHours,
  computeDaySlots,
  isAssistantBookingReady
} = require('../lib/availabilityEngine.js');

describe('availabilityEngine — helpers de data civil (America/Sao_Paulo)', () => {
  test('civilToUtc converte data+hora SP (UTC-3) para UTC', () => {
    const d = civilToUtc('2027-01-08', '10:00');
    expect(d.toISOString()).toBe('2027-01-08T13:00:00.000Z');
  });

  test('civilToUtc rejeita entrada invalida', () => {
    expect(civilToUtc('08/01/2027', '10:00')).toBeNull();
    expect(civilToUtc('2027-01-08', '25:00')).toBeNull();
    expect(civilToUtc('', '10:00')).toBeNull();
  });

  test('weekdayOf retorna dia da semana correto', () => {
    expect(weekdayOf('2027-01-08')).toBe(5); // sexta
    expect(weekdayOf('2027-01-10')).toBe(0); // domingo
    expect(weekdayOf('2027-01-11')).toBe(1); // segunda
  });

  test('addDaysCivil atravessa mes e ano', () => {
    expect(addDaysCivil('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDaysCivil('2027-12-31', 1)).toBe('2028-01-01');
  });

  test('todayCivil usa fuso de Sao_Paulo', () => {
    // 2027-01-09 01:30 UTC = 2027-01-08 22:30 em SP
    const now = new Date('2027-01-09T01:30:00Z');
    expect(todayCivil(now)).toBe('2027-01-08');
  });

  test('civilPartsOf extrai partes locais', () => {
    const p = civilPartsOf('2027-01-08T13:00:00Z');
    expect(p).toMatchObject({ year: 2027, month: 1, day: 8, hour: 10, minute: 0 });
  });
});

describe('availabilityEngine — normalizeWeeklyHours', () => {
  test('normaliza formato valido e ignora lixo', () => {
    const map = normalizeWeeklyHours({
      1: [{ start: '08:00', end: '12:00' }],
      x: [{ start: '09:00', end: '10:00' }],
      3: [{ start: '18:00', end: '17:00' }, { start: '14:00', end: '18:00' }]
    });
    expect(map.get(1)).toEqual([{ startMin: 480, endMin: 720 }]);
    expect(map.get(3)).toEqual([{ startMin: 840, endMin: 1080 }]);
    expect(map.has('x')).toBe(false);
  });

  test('retorna Map vazio para entrada invalida', () => {
    expect(normalizeWeeklyHours(null).size).toBe(0);
    expect(normalizeWeeklyHours('abc').size).toBe(0);
    expect(normalizeWeeklyHours({}).size).toBe(0);
  });
});

describe('availabilityEngine — computeDaySlots', () => {
  const weekly = normalizeWeeklyHours({ 5: [{ start: '08:00', end: '11:00' }] }); // sexta 8-11
  const earliest = new Date('2027-01-08T10:00:00Z'); // 07:00 SP

  test('gera slots de 1h dentro da faixa', () => {
    const slots = computeDaySlots({
      dateOnly: '2027-01-08',
      weeklyMap: weekly,
      slotMinutes: 60,
      earliest
    });
    expect(slots).toHaveLength(3); // 08, 09, 10
    expect(slots[0].startsAt).toBe('2027-01-08T11:00:00.000Z'); // 08:00 SP
  });

  test('respeita antecedencia minima (earliest)', () => {
    const late = new Date('2027-01-08T12:30:00Z'); // 09:30 SP
    const slots = computeDaySlots({
      dateOnly: '2027-01-08',
      weeklyMap: weekly,
      slotMinutes: 60,
      earliest: late
    });
    expect(slots).toHaveLength(1); // so 10:00
    expect(slots[0].startsAt).toBe('2027-01-08T13:00:00.000Z');
  });

  test('remove slots ocupados por agendamento confirmado', () => {
    const slots = computeDaySlots({
      dateOnly: '2027-01-08',
      weeklyMap: weekly,
      slotMinutes: 60,
      appointments: [{ starts_at: '2027-01-08T12:00:00Z', ends_at: '2027-01-08T13:00:00Z' }], // 09h SP
      earliest
    });
    expect(slots.map((s) => s.startsAt)).toEqual([
      '2027-01-08T11:00:00.000Z',
      '2027-01-08T13:00:00.000Z'
    ]);
  });

  test('remove slots por bloqueio de escritorio', () => {
    const slots = computeDaySlots({
      dateOnly: '2027-01-08',
      weeklyMap: weekly,
      slotMinutes: 60,
      blocks: [{ starts_at: '2027-01-08T11:00:00Z', ends_at: '2027-01-08T13:00:00Z', recurs_yearly: false }], // 08-10 SP
      earliest
    });
    expect(slots).toHaveLength(1); // sobra so 10h
  });

  test('bloqueio recurs_yearly reaplica no mesmo mes/dia de outro ano', () => {
    const weeklyY = normalizeWeeklyHours({ 5: [{ start: '08:00', end: '11:00' }] });
    const slots = computeDaySlots({
      dateOnly: '2028-01-07', // sexta do ano seguinte? 2028-01-07 e sexta
      weeklyMap: normalizeWeeklyHours({ [weekdayOf('2028-01-07')]: [{ start: '08:00', end: '11:00' }] }),
      slotMinutes: 60,
      blocks: [{ starts_at: '2027-01-07T11:00:00Z', ends_at: '2027-01-08T11:00:00Z', recurs_yearly: true }], // dia inteiro 07/01
      earliest: new Date('2028-01-01T00:00:00Z')
    });
    expect(slots).toHaveLength(0);
    void weeklyY;
  });

  test('feriado nacional nao gera slots', () => {
    const slots = computeDaySlots({
      dateOnly: '2027-01-01', // ano novo (sexta)
      weeklyMap: weekly,
      slotMinutes: 60,
      nationalHolidays: new Set(['2027-01-01']),
      earliest: new Date('2026-12-01T00:00:00Z')
    });
    expect(slots).toHaveLength(0);
  });

  test('dia sem faixa configurada nao gera slots', () => {
    const slots = computeDaySlots({
      dateOnly: '2027-01-09', // sabado
      weeklyMap: weekly,
      slotMinutes: 60,
      earliest
    });
    expect(slots).toHaveLength(0);
  });
});

describe('availabilityEngine — isAssistantBookingReady', () => {
  test('requer flag ligada E grade configurada', () => {
    expect(isAssistantBookingReady(null)).toBe(false);
    expect(isAssistantBookingReady({ assistant_booking_enabled: true, weekly_hours: {} })).toBe(false);
    expect(isAssistantBookingReady({ assistant_booking_enabled: false, weekly_hours: { 1: [{ start: '08:00', end: '12:00' }] } })).toBe(false);
    expect(isAssistantBookingReady({ assistant_booking_enabled: true, weekly_hours: { 1: [{ start: '08:00', end: '12:00' }] } })).toBe(true);
  });
});
