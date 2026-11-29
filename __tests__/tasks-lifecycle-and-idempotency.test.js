import { describe, it, expect, jest } from '@jest/globals';
import fs from 'fs';
import path from 'path';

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
  it('remove tarefas passivas (aguardar, acompanhar intimação/citação) mantendo ações práticas', () => {
    const input = [
      'Aguardar manifestação da parte ré',
      'Acompanhar intimação do réu',
      'Acompanhar citação postal',
      'Monitorar andamento processual',
      'Participar da Audiência de Conciliação em 15/06/2026 às 14:00 e orientar cliente',
      'Protocolar Contestação até 25/06/2026'
    ];
    const filtered = filterPassiveTasks(input);
    expect(filtered).toEqual([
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
    expect(normalizeImportedTask({ status: 'em_andamento', done: false })).toEqual({
      status: 'em_andamento',
      done: false,
      cancellation_reason: null,
      idempotency_key: null
    });
  });

  it('CasesPanel e MonthlyCalendarPanel não executam mais baixa automática de tasks ao limpar prazo', () => {
    const casesPanel = fs.readFileSync(path.join(process.cwd(), 'components/CasesPanel.js'), 'utf8');
    const calendarPanel = fs.readFileSync(path.join(process.cwd(), 'components/MonthlyCalendarPanel.js'), 'utf8');

    expect(casesPanel).not.toMatch(/from\(['"]tasks['"]\)\s*\.update\(\{\s*status:\s*['"]concluida['"]/);
    expect(calendarPanel).not.toMatch(/from\(['"]tasks['"]\)\s*\.update\(\{\s*status:\s*['"]concluida['"]/);
  });

  it('TasksQuickPanel e PrioridadesPanel filtram por status pendente e em_andamento', () => {
    const quick = fs.readFileSync(path.join(process.cwd(), 'components/TasksQuickPanel.js'), 'utf8');
    const prio = fs.readFileSync(path.join(process.cwd(), 'components/PrioridadesPanel.js'), 'utf8');

    expect(quick).toContain(".in('status', ['pendente', 'em_andamento'])");
    expect(prio).toContain(".in('status', ['pendente', 'em_andamento'])");
  });
});
