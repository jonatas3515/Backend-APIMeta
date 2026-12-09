import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import HonorariosCentralPanel from '../components/HonorariosCentralPanel';

const mockApiJson = jest.fn();
jest.mock('../lib/apiClient', () => ({
  apiJson: (...args) => mockApiJson(...args)
}));
jest.mock('../components/CaseFeeReceiptModal', () => function MockReceipt({ caseItem, onReceipt, onClose }) {
  return (
    <div>
      <span>Revisão independente de recebimento</span>
      <button onClick={() => onReceipt({ notes: caseItem.notes.replace('"fee_paid":false', '"fee_paid":true'), fee_management: caseItem.fee_management || {}, fee_paid: true })}>Confirmar gravação</button>
      <button onClick={onClose}>Cancelar recebimento</button>
    </div>
  );
});

const feeNotes = (overrides = {}) => `[HONORARIOS: ${JSON.stringify({
  fee_type: 'percentual',
  fee_percentage: 30,
  fee_basis: 'condenacao',
  fee_paid: false,
  fee_due_date: null,
  fee_notify_due: true,
  ...overrides
})}]`;

const isoDate = (daysAhead) => {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('Central usa fee_due_date e confirma recebimento sem encerrar o caso', async () => {
  mockApiJson.mockResolvedValueOnce([{
    id: 'case-1',
    title: 'Caso teste',
    client_name: 'Cliente Teste',
    case_value: 10000,
    status: 'em_execucao',
    deadline_date: isoDate(-20),
    notes: feeNotes({ fee_due_date: isoDate(0) })
  }]);
  render(<HonorariosCentralPanel />);

  fireEvent.click(await screen.findByRole('button', { name: /Recebido/i }));
  expect(screen.getByText('Revisão independente de recebimento')).toBeInTheDocument();
  expect(screen.queryByText('Recebimento confirmado. O caso não foi encerrado por esta ação.')).not.toBeInTheDocument();
  expect(mockApiJson).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Confirmar gravação' }));
  await waitFor(() => expect(screen.getByText('Recebimento confirmado. O caso não foi encerrado por esta ação.')).toBeInTheDocument());
  expect(screen.queryByRole('button', { name: /Recebido/i })).not.toBeInTheDocument();
});

test('Central ignora deadline processual quando não há vencimento financeiro e não lista honorário já pago', async () => {
  mockApiJson.mockResolvedValueOnce([
    {
      id: 'case-procedural-only',
      title: 'Somente prazo processual',
      case_value: 10000,
      status: 'em_execucao',
      deadline_date: isoDate(0),
      notes: feeNotes()
    },
    {
      id: 'case-paid',
      title: 'Honorário pago',
      case_value: 10000,
      status: 'em_execucao',
      deadline_date: null,
      notes: feeNotes({ fee_paid: true, fee_due_date: isoDate(0) })
    },
    {
      id: 'case-due',
      title: 'Vencimento financeiro',
      client_name: 'Cliente financeiro',
      case_value: 10000,
      status: 'encerrado',
      deadline_date: null,
      notes: feeNotes({ fee_due_date: isoDate(1) })
    }
  ]);
  render(<HonorariosCentralPanel />);

  expect(await screen.findByText('Vencimento financeiro')).toBeInTheDocument();
  expect(screen.queryByText('Somente prazo processual')).not.toBeInTheDocument();
  expect(screen.queryByText('Honorário pago')).not.toBeInTheDocument();
});
