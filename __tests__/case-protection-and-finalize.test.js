import React from 'react';
import { describe, it, expect, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

// ─── Mocks de módulos externos ────────────────────────────────────────────────

const mockApiJson = jest.fn();
jest.mock('../lib/apiClient', () => ({
  apiJson: (...args) => mockApiJson(...args)
}));

// Permite configurar comportamento de cada tabela individualmente por teste
const mockTasksSelect = jest.fn();
const mockTasksUpdateMaybeSingle = jest.fn();
const mockProcessesSelect = jest.fn();

jest.mock('../lib/supabaseClient', () => ({
  supabase: {
    from: jest.fn((table) => {
      if (table === 'tasks') {
        return {
          select: () => ({ eq: () => ({ in: mockTasksSelect }) }),
          update: () => ({ eq: () => ({ select: () => ({ maybeSingle: mockTasksUpdateMaybeSingle }) }) })
        };
      }
      if (table === 'case_processes') {
        return {
          select: () => ({ eq: () => ({ limit: mockProcessesSelect }) })
        };
      }
      return {};
    })
  }
}));

import CaseFinalizeModal from '../components/CaseFinalizeModal';

// ─── Dados base ────────────────────────────────────────────────────────────────

const baseCase = {
  id: 'case-1',
  title: 'Ação Teste',
  case_value: 10000,
  status: 'em_andamento',
  notes: ''
};

// Caso com fee_paid=true serializado em notes
const caseFeeAlreadyPaid = {
  id: 'case-paid',
  title: 'Caso Pago',
  case_value: 10000,
  status: 'em_andamento',
  notes: '[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_basis":"condenacao","awarded_value":null,"fee_fixed_value":null,"fee_final_value":null,"fee_paid":true,"fee_has_entry":false,"fee_entry_value":null,"fee_entry_paid":false,"fee_entry_date":null,"fee_is_installment":false,"fee_installments_count":1,"fee_due_date":null,"fee_notify_due":true}]'
};

beforeEach(() => {
  jest.clearAllMocks();
});

// ─── Testes existentes (preservados) ──────────────────────────────────────────

describe('CaseFinalizeModal — Proteção de Encerramento e Revisão de Tarefas', () => {

  it('mantém modal aberto e exibe erro se a API falhar ao encerrar (sem falso sucesso)', async () => {
    mockTasksSelect.mockResolvedValueOnce({ data: [], error: null });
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
    mockTasksSelect.mockResolvedValueOnce({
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
    expect(JSON.parse(mockApiJson.mock.calls[0][1].body).reviewed_task_ids).toEqual(['t-keep']);
  });

  // ─── Issue 1: query failure blocks finalize ──────────────────────────────────

  it('[Issue 1] erro na consulta de tarefas desabilita botão e bloqueia encerramento', async () => {
    // Simula erro de RLS/rede ao carregar tarefas
    mockTasksSelect.mockResolvedValueOnce({ data: null, error: new Error('RLS denied') });

    render(<CaseFinalizeModal caseItem={baseCase} onClose={jest.fn()} onRefresh={jest.fn()} />);

    // Aguarda o useEffect terminar (loadingTasks = false)
    await waitFor(() => {
      expect(screen.getByText(/encerramento está bloqueado/i)).toBeInTheDocument();
    });

    // Botão deve estar desabilitado (queryFailed=true)
    const submit = screen.getByText(/Confirmar Encerramento do Processo/i).closest('button');
    expect(submit).toBeDisabled();

    // Mesmo clicando programaticamente, não chama API
    fireEvent.click(submit);
    expect(mockApiJson).not.toHaveBeenCalled();
  });

  it('[Issue 1] exceção na consulta de tarefas também bloqueia encerramento', async () => {
    mockTasksSelect.mockRejectedValueOnce(new Error('Network failure'));

    render(<CaseFinalizeModal caseItem={baseCase} onClose={jest.fn()} onRefresh={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/encerramento está bloqueado/i)).toBeInTheDocument();
    });

    const submit = screen.getByText(/Confirmar Encerramento do Processo/i).closest('button');
    expect(submit).toBeDisabled();
  });

  // ─── Issue 2: existing fee fields preserved ───────────────────────────────────

  it('[Issue 2] fee_paid=true existente não é sobrescrito ao encerrar via modal comum', async () => {
    mockTasksSelect.mockResolvedValueOnce({ data: [], error: null });
    mockApiJson.mockResolvedValueOnce({ id: 'case-paid', status: 'encerrado' });

    render(<CaseFinalizeModal caseItem={caseFeeAlreadyPaid} onClose={jest.fn()} onRefresh={jest.fn()} />);

    await screen.findByText(/Confirmar Encerramento do Processo/i);
    fireEvent.click(screen.getByText(/Confirmar Encerramento do Processo/i));

    await waitFor(() => {
      expect(mockApiJson).toHaveBeenCalled();
    });

    // Verifica que fee_paid=true está preservado no body enviado à API
    const callArgs = mockApiJson.mock.calls[0];
    const body = JSON.parse(callArgs[1].body);
    // notes deve conter [HONORARIOS: {..., "fee_paid":true, ...}]
    expect(body.notes).toMatch(/"fee_paid":true/);
  });

  it('[Issue 2] markAsReceived=true força fee_paid=true mesmo quando era false', async () => {
    mockTasksSelect.mockResolvedValueOnce({ data: [], error: null });
    mockApiJson.mockResolvedValueOnce({ id: 'case-1', status: 'encerrado' });

    render(
      <CaseFinalizeModal
        caseItem={baseCase}
        markAsReceived={true}
        onClose={jest.fn()}
        onRefresh={jest.fn()}
      />
    );

    await screen.findByText(/Confirmar Encerramento do Processo/i);
    fireEvent.click(screen.getByText(/Confirmar Encerramento do Processo/i));

    await waitFor(() => {
      expect(mockApiJson).toHaveBeenCalled();
    });

    const body = JSON.parse(mockApiJson.mock.calls[0][1].body);
    expect(body.notes).toMatch(/"fee_paid":true/);
  });

  // ─── Issue 3: partial success on task update failure ─────────────────────────

  it('[Issue 3] falha na 2ª tarefa mostra mensagem de sucesso parcial e NÃO fecha modal', async () => {
    mockTasksSelect
      .mockResolvedValueOnce({
        data: [
          { id: 't1', title: 'Tarefa A', status: 'pendente' },
          { id: 't2', title: 'Tarefa B', status: 'pendente' }
        ],
        error: null
      })
      .mockResolvedValueOnce({
        data: [{ id: 't2', title: 'Tarefa B', status: 'pendente' }],
        error: null
      });

    const onClose = jest.fn();
    render(<CaseFinalizeModal caseItem={baseCase} onClose={onClose} onRefresh={jest.fn()} />);

    // Marca ambas para "concluir"
    const selects = await screen.findAllByRole('combobox', { name: /Decisão para tarefa/i });
    selects.forEach((s) => fireEvent.change(s, { target: { value: 'concluir' } }));

    // 1ª tarefa atualiza; 2ª falha
    mockTasksUpdateMaybeSingle
      .mockResolvedValueOnce({ data: { id: 't1', status: 'concluida' }, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('DB timeout') });

    fireEvent.click(screen.getByText(/Confirmar Encerramento do Processo/i));

    await waitFor(() => {
      // A mensagem deve mencionar a tarefa que falhou
      expect(screen.getByText(/Falha ao atualizar a tarefa "Tarefa B"/i)).toBeInTheDocument();
      // E informar qual já foi atualizada (pode aparecer em mais de um elemento)
      const matches = screen.getAllByText(/Tarefa A/i);
      expect(matches.length).toBeGreaterThan(0);
    });

    // Modal não fecha e API de caso não foi chamada
    expect(onClose).not.toHaveBeenCalled();
    expect(mockApiJson).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole('combobox', { name: /Decisão para tarefa Tarefa A/i })).not.toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: /Decisão para tarefa Tarefa B/i })).toHaveValue('concluir');
    });

    mockTasksUpdateMaybeSingle.mockResolvedValueOnce({ data: { id: 't2', status: 'concluida' }, error: null });
    mockApiJson.mockResolvedValueOnce({ id: 'case-1', status: 'encerrado' });
    fireEvent.click(screen.getByText(/Confirmar Encerramento do Processo/i));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockTasksUpdateMaybeSingle).toHaveBeenCalledTimes(3);
  });

  // ─── Issue 5: arquivado removido do select de status ─────────────────────────

  it('[Issue 5] modal não oferece opção "arquivado" no seletor de Status Final', async () => {
    mockTasksSelect.mockResolvedValueOnce({ data: [], error: null });

    render(<CaseFinalizeModal caseItem={baseCase} onClose={jest.fn()} onRefresh={jest.fn()} />);

    // Aguarda render completo
    await screen.findByText(/Confirmar Encerramento do Processo/i);

    // Deve existir "encerrado" mas não "arquivado"
    expect(screen.getByRole('option', { name: /Encerrado/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Arquivado/i })).not.toBeInTheDocument();
  });
});
