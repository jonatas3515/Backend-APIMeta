import React from 'react';
import { describe, it, expect, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

const mockApiJson = jest.fn();
jest.mock('../lib/apiClient', () => ({
  apiJson: (...args) => mockApiJson(...args)
}));

const mockTasksSelectIn = jest.fn();
const mockTasksUpdateMaybeSingle = jest.fn();

jest.mock('../lib/supabaseClient', () => ({
  supabase: {
    from: jest.fn((table) => {
      if (table === 'tasks') {
        return {
          select: () => ({ eq: () => ({ in: mockTasksSelectIn }) }),
          update: () => ({ eq: () => ({ select: () => ({ maybeSingle: mockTasksUpdateMaybeSingle }) }) })
        };
      }
      return {};
    })
  }
}));

import CaseFinalizeModal from '../components/CaseFinalizeModal';

describe('CaseFinalizeModal — Proteção de Encerramento e Revisão de Tarefas', () => {
  const baseCase = { id: 'case-1', title: 'Ação Teste', case_value: 10000, status: 'em_andamento', notes: '' };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('mantém modal aberto e exibe erro se a API falhar ao encerrar (sem falso sucesso)', async () => {
    mockTasksSelectIn.mockResolvedValueOnce({ data: [], error: null });
    mockApiJson.mockRejectedValueOnce(new Error('Falha de rede no servidor'));

    const onClose = jest.fn();
    const onRefresh = jest.fn();
    render(<CaseFinalizeModal caseItem={baseCase} onClose={onClose} onRefresh={onRefresh} />);

    const submit = await screen.findByText(/Confirmar Encerramento do Processo/i);
    fireEvent.click(submit);

    await waitFor(() => {
      expect(screen.getByText(/Falha de rede no servidor/i)).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('exige justificativa ao cancelar tarefa aberta e permite manter tarefa aberta ao encerrar', async () => {
    mockTasksSelectIn.mockResolvedValueOnce({
      data: [
        { id: 't-keep', title: 'Cobrar honorários', status: 'pendente' },
        { id: 't-cancel', title: 'Protocolar réplica', status: 'pendente' }
      ],
      error: null
    });

    const onClose = jest.fn();
    const onRefresh = jest.fn();
    render(<CaseFinalizeModal caseItem={baseCase} onClose={onClose} onRefresh={onRefresh} />);

    const selectCancel = await screen.findByLabelText(/Decisão para tarefa Protocolar réplica/i);
    fireEvent.change(selectCancel, { target: { value: 'cancelar' } });

    // Tenta salvar sem justificativa -> bloqueia
    fireEvent.click(screen.getByText(/Confirmar Encerramento do Processo/i));
    await waitFor(() => {
      expect(screen.getByText(/Informe a justificativa para cancelar a tarefa "Protocolar réplica"/i)).toBeInTheDocument();
    });
    expect(mockApiJson).not.toHaveBeenCalled();

    // Preenche justificativa e mantém 'Cobrar honorários' aberta (default 'manter')
    fireEvent.change(screen.getByLabelText(/Justificativa para cancelar Protocolar réplica/i), {
      target: { value: 'Acordo homologado' }
    });
    mockTasksUpdateMaybeSingle.mockResolvedValueOnce({ data: { id: 't-cancel', status: 'cancelada' }, error: null });
    mockApiJson.mockResolvedValueOnce({ id: 'case-1', status: 'encerrado' });

    fireEvent.click(screen.getByText(/Confirmar Encerramento do Processo/i));

    await waitFor(() => {
      expect(onRefresh).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    // Apenas 1 tarefa atualizada (t-cancel); t-keep foi mantida aberta
    expect(mockTasksUpdateMaybeSingle).toHaveBeenCalledTimes(1);
  });
});
