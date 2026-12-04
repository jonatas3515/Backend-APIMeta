import { addOneHourToGoogleDateTime, toGoogleDateTime } from '../lib/googleCalendar';

test('evento de dia inteiro preserva a data civil sem conversão UTC', () => {
  expect(toGoogleDateTime('2026-12-10', null, true)).toEqual({ date: '2026-12-10' });
});

test('evento com horário é enviado como horário local de Brasil, sem sufixo UTC', () => {
  expect(toGoogleDateTime('2026-12-10', '09:30')).toEqual({
    dateTime: '2026-12-10T09:30:00',
    timeZone: 'America/Bahia'
  });
});

test('duração de uma hora preserva o horário civil informado', () => {
  expect(addOneHourToGoogleDateTime('2026-12-10T09:30:00')).toBe('2026-12-10T10:30:00');
  expect(addOneHourToGoogleDateTime('2026-12-10T23:30:00')).toBe('2026-12-11T00:30:00');
});
