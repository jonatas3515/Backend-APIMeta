import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import { withDeadlineConcurrency } from '../lib/caseDeadlineUpdate';
import { isOverdue, isToday } from '../lib/notificationHelpers';

function Probe({ onRefresh }) {
  useRefreshOnFocus(onRefresh, 0);
  return <div>probe</div>;
}

test('edição de caso protege o prazo contra alteração concorrente', () => {
  const editing = { id: 'case-1', deadline_date: '2026-12-10', deadline_type: 'Audiência' };
  expect(withDeadlineConcurrency({ deadline_date: '2026-12-11', deadline_type: 'Audiência' }, editing))
    .toMatchObject({ expected_deadline_date: '2026-12-10', expected_deadline_type: 'Audiência' });
  expect(withDeadlineConcurrency({ deadline_date: '2026-12-10', deadline_type: 'Audiência', title: 'Novo título' }, editing))
    .toMatchObject({ expected_deadline_date: '2026-12-10', expected_deadline_type: 'Audiência' });
  expect(withDeadlineConcurrency({ title: 'Somente outro campo' }, editing))
    .not.toHaveProperty('expected_deadline_date');
  expect(withDeadlineConcurrency({ deadline_date: null, deadline_type: null }, editing))
    .toMatchObject({ expected_deadline_date: '2026-12-10', expected_deadline_type: 'Audiência' });
});

test('painel recarrega quando a aba volta ao foco', () => {
  const onRefresh = jest.fn();
  render(<Probe onRefresh={onRefresh} />);
  act(() => { fireEvent(window, new Event('focus')); });
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

test('classificação de hoje/vencido usa o dia civil de Brasília, não o dia UTC do servidor', () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-10T02:30:00.000Z'));
  expect(isToday('2026-12-09')).toBe(true);
  expect(isOverdue('2026-12-09')).toBe(false);
  expect(isOverdue('2026-12-08')).toBe(true);
  jest.useRealTimers();
});
