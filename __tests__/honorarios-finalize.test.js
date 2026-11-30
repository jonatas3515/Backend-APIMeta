import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import HonorariosCentralPanel from '../components/HonorariosCentralPanel';

const mockApiJson = jest.fn();
jest.mock('../lib/apiClient', () => ({
  apiJson: (...args) => mockApiJson(...args)
}));
jest.mock('../components/CaseFinalizeModal', () => function MockFinalize({ onRefresh, onClose, markAsReceived }) {
  return (
    <div>
      <span>{markAsReceived ? 'Revisão de recebimento' : 'Revisão de caso'}</span>
      <button onClick={() => { onRefresh(); onClose(); }}>Confirmar gravação</button>
    </div>
  );
});

test('Central de Honorários só confirma recebimento após o modal de revisão', async () => {
  mockApiJson.mockResolvedValueOnce([{
    id: 'case-1', title: 'Caso teste', case_value: 10000,
    status: 'em_execucao', deadline_date: new Date().toISOString().slice(0, 10)
  }]);
  render(<HonorariosCentralPanel />);

  fireEvent.click(await screen.findByRole('button', { name: /Recebido/i }));
  expect(screen.getByText('Revisão de recebimento')).toBeInTheDocument();
  expect(screen.queryByText('Recebimento e encerramento confirmados.')).not.toBeInTheDocument();
  expect(mockApiJson).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Confirmar gravação' }));
  await waitFor(() => expect(screen.getByText('Recebimento e encerramento confirmados.')).toBeInTheDocument());
  expect(screen.queryByRole('button', { name: /Recebido/i })).not.toBeInTheDocument();
});
