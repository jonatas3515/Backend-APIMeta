import { addDaysDateOnly, compareDateOnly, dateOnlyInTimeZone, daysUntilDateOnly, formatDateOnlyBR, parseDateOnlyLocal, todayDateOnly } from '../lib/dateOnly';

test('interpreta data sem horário como dia civil brasileiro, não como UTC', () => {
  expect(formatDateOnlyBR('2026-12-10')).toBe('10/12/2026');
  expect(parseDateOnlyLocal('2026-12-10').getDate()).toBe(10);
  expect(compareDateOnly('2026-12-10', '2026-12-09')).toBe(1);
  expect(daysUntilDateOnly('2026-12-10', '2026-12-09')).toBe(1);
  expect(addDaysDateOnly('2026-12-31', 1)).toBe('2027-01-01');
});

test('hoje operacional usa America/Sao_Paulo inclusive quando UTC já virou o dia', () => {
  const utcMidnight = new Date('2026-12-10T02:30:00.000Z');
  expect(dateOnlyInTimeZone(utcMidnight)).toBe('2026-12-09');
  expect(todayDateOnly()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
