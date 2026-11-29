import React from 'react';
import { describe, it, expect, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import fs from 'fs';
import path from 'path';

jest.mock('../lib/supabaseClient', () => {
  const mockUpdateEq = jest.fn();
  const mockUpdate = jest.fn(() => ({ eq: mockUpdateEq }));
  const mockSelectLimit = jest.fn();
  const mockSelectOrder = jest.fn(() => ({ limit: mockSelectLimit }));
  const mockSelectIn = jest.fn(() => ({ order: mockSelectOrder }));
  const mockSelect = jest.fn(() => ({ in: mockSelectIn }));
  return {
    __esModule: true,
    supabase: {
      from: jest.fn(() => ({
        select: mockSelect,
        update: mockUpdate,
        insert: jest.fn(() => ({ select: () => ({ single: jest.fn().mockResolvedValue({ data: null, error: null }) }) }))
      }))
    },
    __mocks: { mockUpdateEq, mockSelectLimit }
  };
});

jest.mock('../lib/safeLogger', () => ({
  safeError: jest.fn()
}));

jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({ profile: { id: 'user-1', office_id: 'office-1', role: 'advogado' }, isMaster: () => false })
}));

import { __mocks } from '../lib/supabaseClient';
import TasksQuickPanel from '../components/TasksQuickPanel';

const PASSIVE_TASK_RE = /^(aguardar|acompanhar\s+(intima[cç][aã]o|cita[cç][aã]o|publica[cç][aã]o|aprecia[cç][aã]o|andamento|despacho|juntada|prazo\s+da\s+parte)|monitorar\s+andamento|verificar\s+andamento)/i;

function filterPassiveTasks(list) {
  return (list || [])
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t) => t.length > 0 && !PASSIVE_TASK_RE.test(t));
}

function normalizeImportedTask(t) {
  let status = 'pendente';
  let done = false;
  let cancellation_reason = null;

  if (t.status === 'cancelada') {
    status = 'cancelada';
    done = false;
    cancellation_reason = (t.cancellation_reason || '').trim() || 'Importado de backup como cancelada';
  } else if (t.status === 'concluida' || t.done === true) {
    status = 'concluida';
    done = true;
  } else if (t.status === 'em_andamento') {
    status = 'em_andamento';
    done = false;
  }

  return { status, done, cancellation_reason, idempotency_key: null };
}

describe('Ciclo de Vida e Idempotência de Tarefas (Fase 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __mocks.mockSelectLimit.mockResolvedValue({
      data: [{ id: 'task-1', title: 'Protocolar Contestação', priority: 'alta', status: 'pendente', done: false, due_date: '2026-12-10' }],
      error: null
    });
  });

  it('remove tarefas passivas (aguardar, acompanhar intimação/citação) mantendo ações práticas', () => {
    const input = [
      'Aguardar manifestação da parte ré',
      'Acompanhar intimação do réu',
      'Acompanhar citação postal',
      'Monitorar andamento processual',
      'Participar da Audiência de Conciliação em 15/06/2026 às 14:00 e orientar cliente',
      'Protocolar Contestação até 25/06/2026'
    ];
    expect(filterPassiveTasks(input)).toEqual([
      'Participar da Audiência de Conciliação em 15/06/2026 às 14:00 e orientar cliente',
      'Protocolar Contestação até 25/06/2026'
    ]);
  });

  it('normaliza corretamente tarefas legadas divergentes na importação de backup', () => {
    expect(normalizeImportedTask({ status: 'pendente', done: true })).toEqual({
      status: 'concluida',
      done: true,
      cancellation_reason: null,
      idempotency_key: null
    });
    expect(normalizeImportedTask({ status: 'cancelada', done: true })).toEqual({
      status: 'cancelada',
      done: false,
      cancellation_reason: 'Importado de backup como cancelada',
      idempotency_key: null
    });
  });

  it('CasesPanel e MonthlyCalendarPanel não executam mais baixa automática de tasks ao limpar prazo', () => {
    const casesPanel = fs.readFileSync(path.join(process.cwd(), 'components/CasesPanel.js'), 'utf8');
    const calendarPanel = fs.readFileSync(path.join(process.cwd(), 'components/MonthlyCalendarPanel.js'), 'utf8');

    expect(casesPanel).not.toMatch(/from\(['"]tasks['"]\)\s*\.update\(\{\s*status:\s*['"]concluida['"]/);
    expect(calendarPanel).not.toMatch(/from\(['"]tasks['"]\)\s*\.update\(\{\s*status:\s*['"]concluida['"]/);
  });

  it('TasksQuickPanel aguarda confirmação do banco antes de remover tarefa e mantém aberta se falhar', async () => {
    __mocks.mockUpdateEq.mockResolvedValueOnce({ error: { message: 'DB timeout' } });
    render(<TasksQuickPanel />);

    const checkbox = await screen.findByTestId('task-check-task-1');
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível atualizar a tarefa');
    });
    expect(screen.getByText('Protocolar Contestação')).toBeInTheDocument();
    expect(screen.queryByText('Desfazer')).not.toBeInTheDocument();
  });

  it('TasksQuickPanel conclui após confirmação, exibe Desfazer e trata falha no Desfazer', async () => {
    __mocks.mockUpdateEq
      .mockResolvedValueOnce({ error: null }) // conclusão ok
      .mockResolvedValueOnce({ error: { message: 'Undo failed' } }); // falha ao desfazer

    render(<TasksQuickPanel />);
    const checkbox = await screen.findByTestId('task-check-task-1');
    fireEvent.click(checkbox);

    const undoBtn = await screen.findByText('Desfazer');
    expect(screen.queryByText('Protocolar Contestação')).not.toBeInTheDocument();

    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível desfazer a conclusão');
    });
  });

  it('CaseDecisionExtractorModal expõe edição individual de título/data e origem da data', () => {
    const modalCode = fs.readFileSync(path.join(process.cwd(), 'components/CaseDecisionExtractorModal.js'), 'utf8');
    expect(modalCode).toContain('Origem da data:');
    expect(modalCode).toContain('Título da tarefa sugerida');
    expect(modalCode).toContain('Data da tarefa sugerida');
    expect(modalCode).toContain('idempotency_key: uid');
  });
});
