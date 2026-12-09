const { createMocks } = require('node-mocks-http');

let currentClient;
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    from: (...args) => currentClient.from(...args)
  }))
}));

jest.mock('../lib/auth', () => ({
  withAuth: (handler) => async (req, res) => {
    req.user = { id: 'user-1', role: 'admin', office_id: 'office-1' };
    return handler(req, res);
  },
  getTenantOfficeId: () => 'office-1'
}));

jest.mock('../lib/cache', () => ({
  getCache: jest.fn(() => null),
  setCache: jest.fn(),
  clearCacheByPrefix: jest.fn()
}));

const handler = require('../pages/api/cases').default;

function feeNotes(overrides = {}) {
  return `[HONORARIOS: ${JSON.stringify({
    fee_type: 'percentual', fee_percentage: 30, fee_basis: 'condenacao',
    fee_paid: false, fee_due_date: '2026-12-10', fee_notify_due: true,
    ...overrides
  })}]`;
}

function makeClient({ caseData, existingTask }) {
  const calls = { taskInserts: [], taskUpdates: [] };
  const tasks = {
    select: jest.fn(() => tasks),
    eq: jest.fn(() => tasks),
    update: jest.fn((payload) => { calls.taskUpdates.push(payload); return tasks; }),
    insert: jest.fn((payload) => { calls.taskInserts.push(payload); return Promise.resolve({ error: null }); }),
    maybeSingle: jest.fn(() => Promise.resolve({ data: existingTask, error: null })),
    then: (resolve) => resolve({ data: existingTask, error: null })
  };
  const cases = {
    update: jest.fn(() => cases),
    eq: jest.fn(() => cases),
    is: jest.fn(() => cases),
    select: jest.fn(() => cases),
    maybeSingle: jest.fn(() => Promise.resolve({ data: caseData, error: null })),
    then: (resolve) => resolve({ data: caseData, error: null })
  };
  return {
    calls,
    from: jest.fn((table) => (table === 'tasks' ? tasks : cases))
  };
}

async function patchCase(notes) {
  const { req, res } = createMocks({
    method: 'PATCH',
    query: { id: 'case-1' },
    body: { notes }
  });
  await handler(req, res);
  return res;
}

describe('sincronização determinística da tarefa de honorários', () => {
  beforeEach(() => jest.clearAllMocks());

  test('salvamentos repetidos atualizam a mesma tarefa e não inserem duplicidade', async () => {
    const notes = feeNotes();
    const caseData = { id: 'case-1', office_id: 'office-1', title: 'Caso X', notes, case_value: 10000 };
    currentClient = makeClient({ caseData, existingTask: { id: 'task-1', status: 'pendente' } });

    const first = await patchCase(notes);
    const second = await patchCase(notes);

    expect(first._getStatusCode()).toBe(200);
    expect(second._getStatusCode()).toBe(200);
    expect(currentClient.calls.taskInserts).toHaveLength(0);
    expect(currentClient.calls.taskUpdates).toHaveLength(2);
    expect(currentClient.calls.taskUpdates[0]).not.toHaveProperty('status', 'cancelada');
  });

  test('sem tarefa existente cria uma única tarefa com idempotency_key determinística', async () => {
    const notes = feeNotes();
    const caseData = { id: 'case-1', office_id: 'office-1', title: 'Caso X', notes, case_value: 10000 };
    currentClient = makeClient({ caseData, existingTask: null });

    const res = await patchCase(notes);

    expect(res._getStatusCode()).toBe(200);
    expect(currentClient.calls.taskInserts).toHaveLength(1);
    expect(currentClient.calls.taskInserts[0]).toMatchObject({
      idempotency_key: 'case-fee-due:case-1',
      case_id: 'case-1',
      office_id: 'office-1',
      due_date: '2026-12-10',
      status: 'pendente'
    });
  });

  test('honorário pago ou alerta desativado cancela a cobrança pendente sem apagar histórico', async () => {
    const notes = feeNotes({ fee_paid: true });
    const caseData = { id: 'case-1', office_id: 'office-1', title: 'Caso X', notes, case_value: 10000 };
    currentClient = makeClient({ caseData, existingTask: { id: 'task-1', status: 'pendente' } });

    const res = await patchCase(notes);

    expect(res._getStatusCode()).toBe(200);
    expect(currentClient.calls.taskInserts).toHaveLength(0);
    expect(currentClient.calls.taskUpdates[0]).toMatchObject({
      status: 'cancelada',
      cancellation_reason: 'Honorários recebidos'
    });
  });
});
