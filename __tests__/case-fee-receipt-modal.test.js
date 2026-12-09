import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CaseFeeReceiptModal from '../components/CaseFeeReceiptModal';

const mockApiJson = jest.fn();
jest.mock('../lib/apiClient', () => ({
  apiJson: (...args) => mockApiJson(...args)
}));

const caseItem = {
  id: 'case-1',
  title: 'Caso teste',
  status: 'em_execucao',
  case_value: 10000,
  updated_at: '2026-12-04T12:00:00.000Z',
  notes: '[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_basis":"condenacao","fee_paid":false,"fee_due_date":"2026-12-10"}]'
};

beforeEach(() => jest.clearAllMocks());

test('modal usa layout mobile/desktop com alvos de toque adequados e texto sem promessa de encerramento', () => {
  render(<CaseFeeReceiptModal caseItem={caseItem} onClose={jest.fn()} onReceipt={jest.fn()} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog.className).toContain('items-end');
  expect(dialog.className).toContain('sm:items-center');
  expect(screen.getByRole('button', { name: /Confirmar recebimento/i }).className).toContain('min-h-11');
  expect(screen.getByText(/não encerra o caso/i)).toBeInTheDocument();
});

test('duplo clique reutiliza a mesma idempotency key e faz apenas uma chamada enquanto salva', async () => {
  let resolveRequest;
  mockApiJson.mockImplementationOnce(() => new Promise((resolve) => { resolveRequest = resolve; }));
  render(<CaseFeeReceiptModal caseItem={caseItem} onClose={jest.fn()} onReceipt={jest.fn()} />);

  const button = screen.getByRole('button', { name: /Confirmar recebimento/i });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(mockApiJson).toHaveBeenCalledTimes(1);

  resolveRequest({ id: 'case-1', status: 'em_execucao', fee_paid: true });
  await waitFor(() => expect(screen.queryByRole('button', { name: /Confirmando/i })).not.toBeInTheDocument());
  const body = JSON.parse(mockApiJson.mock.calls[0][1].body);
  expect(body.idempotency_key).toMatch(/^fee-receipt:/);
  expect(body.expected_notes).toBe(caseItem.notes);
  expect(body.expected_updated_at).toBe(caseItem.updated_at);
});

test('caso parcelado envia recebimento da parcela selecionada sem exigir quitação integral', async () => {
  mockApiJson.mockResolvedValueOnce({
    id: 'case-1',
    status: 'em_execucao',
    installment_number: 1,
    installment_paid: true,
    all_installments_paid: false,
    fee_paid: false
  });
  const installmentCase = {
    ...caseItem,
    notes: '[HONORARIOS: {"fee_type":"fixo","fee_fixed_value":3000,"fee_final_value":3000,"fee_paid":false,"fee_is_installment":true,"fee_installments_count":2,"fee_due_date":"2026-12-10"}]'
  };
  render(<CaseFeeReceiptModal caseItem={installmentCase} onClose={jest.fn()} onReceipt={jest.fn()} />);

  expect(screen.getByText('Parcela 1/2')).toBeInTheDocument();
  expect(screen.getByText('Parcela 2/2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Confirmar recebimento/i }));

  await waitFor(() => expect(mockApiJson).toHaveBeenCalledTimes(1));
  const body = JSON.parse(mockApiJson.mock.calls[0][1].body);
  expect(body.receipt_scope).toBe('contractual_installment');
  expect(body.installment_number).toBe(1);
});

test('sucumbência usa escopo independente quando esse é o alvo do recebimento', async () => {
  mockApiJson.mockResolvedValueOnce({
    id: 'case-1',
    status: 'em_execucao',
    succumbency_paid: true,
    fee_paid: false
  });
  const succumbencyCase = {
    ...caseItem,
    fee_management: {
      version: 1,
      succumbency: { percentage: 20, basis: 'condenacao', value: 2000, paid: false }
    }
  };
  render(<CaseFeeReceiptModal caseItem={succumbencyCase} receiptTarget={{ type: 'succumbency' }} onClose={jest.fn()} onReceipt={jest.fn()} />);

  expect(screen.getByText('Sucumbência prevista')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Confirmar recebimento/i }));
  await waitFor(() => expect(mockApiJson).toHaveBeenCalledTimes(1));
  const body = JSON.parse(mockApiJson.mock.calls[0][1].body);
  expect(body.receipt_scope).toBe('succumbency');
  expect(body.installment_number).toBeUndefined();
});
