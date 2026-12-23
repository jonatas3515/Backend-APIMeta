/**
 * Auto-sync de itens já vinculados ao Google Calendar.
 * - PATCH /api/cases com campos do evento → atualiza evento no Google
 * - PATCH com deadline_date null (Concluir/Limpar) → remove evento do Google
 * - PATCH de campos não relacionados → não chama Google
 * - Falha de auth do Google → 200 com warning, sem quebrar o PATCH
 * - DELETE /api/reminders → remove evento órfão do Google
 */

const { createMocks } = require('node-mocks-http');

const mockUpdateGoogleEvent = jest.fn(async () => ({ id: 'ext-1', htmlLink: 'https://cal/ev' }));
const mockCreateGoogleEvent = jest.fn(async () => ({ id: 'new-ext', htmlLink: 'https://cal/new' }));
const mockDeleteGoogleEvent = jest.fn(async () => ({ success: true }));

jest.mock('../lib/googleCalendar', () => ({
  createGoogleEvent: (...args) => mockCreateGoogleEvent(...args),
  updateGoogleEvent: (...args) => mockUpdateGoogleEvent(...args),
  deleteGoogleEvent: (...args) => mockDeleteGoogleEvent(...args),
  getValidAccessToken: jest.fn(),
  markIntegrationInvalid: jest.fn()
}));

jest.mock('../lib/auth', () => ({
  withAuth: (handler) => async (req, res) => {
    req.user = { id: 'user-1', role: 'admin', office_id: 'office-1' };
    return handler(req, res);
  },
  getTenantOfficeId: () => 'office-1',
  verifyAuthAndGetUser: jest.fn(async () => ({ id: 'user-1', role: 'admin' }))
}));

jest.mock('../lib/cache', () => ({
  getCache: jest.fn(() => null),
  setCache: jest.fn(),
  clearCacheByPrefix: jest.fn()
}));

function chainFor({ awaitValue = { data: null, error: null }, singleValue = { data: null, error: null } } = {}) {
  const c = {};
  ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'update', 'upsert', 'delete', 'gte', 'lte', 'not', 'insert']
    .forEach((m) => { c[m] = jest.fn(() => c); });
  c.single = jest.fn(() => Promise.resolve(singleValue));
  c.maybeSingle = jest.fn(() => Promise.resolve(singleValue));
  c.then = (resolve) => resolve(awaitValue);
  return c;
}

let tables;
let supabaseCalls;

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    from: (table) => {
      supabaseCalls.push(table);
      return tables[table] || chainFor();
    }
  }))
}));

const UPDATED_CASE = {
  id: 'case-1',
  office_id: 'office-1',
  title: 'Caso X',
  case_type: 'Cível',
  legal_area: 'Cível',
  municipality: 'Itamaraju',
  priority: 'alta',
  deadline_date: '2026-12-20',
  notes: null,
  fee_management: null
};

function setupTables({ bindings = [], updatedCase = UPDATED_CASE } = {}) {
  tables = {
    cases: chainFor({ singleValue: { data: updatedCase, error: null } }),
    tasks: chainFor({ singleValue: { data: null, error: null } }),
    chat_reminders: chainFor({ awaitValue: { error: null }, singleValue: { data: null, error: null } }),
    calendar_synced_events: chainFor({
      awaitValue: { data: bindings, error: null },
      singleValue: { data: bindings[0] ? { external_event_id: bindings[0].external_event_id } : null, error: null }
    }),
    user_calendar_integrations: chainFor()
  };
}

const casesHandler = require('../pages/api/cases').default;
const remindersHandler = require('../pages/api/reminders').default;

async function patchCase(body) {
  const { req, res } = createMocks({ method: 'PATCH', query: { id: 'case-1' }, body });
  await casesHandler(req, res);
  return res;
}

describe('auto-sync de eventos vinculados ao Google Calendar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    supabaseCalls = [];
    setupTables({ bindings: [{ user_id: 'user-1', external_event_id: 'ext-1' }] });
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  });

  test('alteração de prazo re-sincroniza o evento existente no Google', async () => {
    const res = await patchCase({ deadline_date: '2026-12-20', title: 'Caso X' });

    expect(res._getStatusCode()).toBe(200);
    expect(mockUpdateGoogleEvent).toHaveBeenCalledTimes(1);
    const [arg] = mockUpdateGoogleEvent.mock.calls[0];
    expect(arg.userId).toBe('user-1');
    expect(arg.eventId).toBe('ext-1');
    expect(arg.event.event_date).toBe('2026-12-20');
    expect(arg.event.title).toBe('Prazo: Caso X');
    expect(mockCreateGoogleEvent).not.toHaveBeenCalled();
    expect(mockDeleteGoogleEvent).not.toHaveBeenCalled();
  });

  test('prazo limpo (Concluir/Limpar) remove o evento do Google', async () => {
    setupTables({
      bindings: [{ user_id: 'user-1', external_event_id: 'ext-1' }],
      updatedCase: { ...UPDATED_CASE, deadline_date: null }
    });

    const res = await patchCase({ deadline_date: null, deadline_type: null });

    expect(res._getStatusCode()).toBe(200);
    expect(mockDeleteGoogleEvent).toHaveBeenCalledTimes(1);
    expect(mockDeleteGoogleEvent.mock.calls[0][0]).toMatchObject({ userId: 'user-1', eventId: 'ext-1' });
    expect(mockUpdateGoogleEvent).not.toHaveBeenCalled();
    expect(mockCreateGoogleEvent).not.toHaveBeenCalled();
  });

  test('campo fora do evento (notes) não aciona o Google', async () => {
    const res = await patchCase({ notes: 'anotação comum' });

    expect(res._getStatusCode()).toBe(200);
    expect(mockUpdateGoogleEvent).not.toHaveBeenCalled();
    expect(mockCreateGoogleEvent).not.toHaveBeenCalled();
    expect(mockDeleteGoogleEvent).not.toHaveBeenCalled();
    expect(supabaseCalls).not.toContain('calendar_synced_events');
  });

  test('sem vinculação existente nenhum evento é criado no Google', async () => {
    setupTables({ bindings: [] });

    const res = await patchCase({ deadline_date: '2026-12-20' });

    expect(res._getStatusCode()).toBe(200);
    expect(mockUpdateGoogleEvent).not.toHaveBeenCalled();
    expect(mockCreateGoogleEvent).not.toHaveBeenCalled();
  });

  test('múltiplas vinculações sincronizam na agenda de cada usuário', async () => {
    setupTables({
      bindings: [
        { user_id: 'user-1', external_event_id: 'ext-1' },
        { user_id: 'user-2', external_event_id: 'ext-2' }
      ]
    });

    const res = await patchCase({ deadline_date: '2026-12-20' });

    expect(res._getStatusCode()).toBe(200);
    expect(mockUpdateGoogleEvent).toHaveBeenCalledTimes(2);
    const userIds = mockUpdateGoogleEvent.mock.calls.map(([a]) => a.userId).sort();
    expect(userIds).toEqual(['user-1', 'user-2']);
  });

  test('falha de auth do Google não quebra o PATCH e retorna warning', async () => {
    const authError = new Error('Conexão com o Google Calendar expirou.');
    authError.code = 'GOOGLE_AUTH_REQUIRED';
    authError.reconnect = true;
    mockUpdateGoogleEvent.mockRejectedValueOnce(authError);

    const res = await patchCase({ deadline_date: '2026-12-20' });

    expect(res._getStatusCode()).toBe(200);
    const body = JSON.parse(res._getData());
    expect(body.warning).toContain('Google Calendar');
  });

  test('DELETE /api/reminders remove evento órfão do Google', async () => {
    const { req, res } = createMocks({ method: 'DELETE', query: { id: 'rem-1' } });
    await remindersHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(mockDeleteGoogleEvent).toHaveBeenCalledTimes(1);
    expect(mockDeleteGoogleEvent.mock.calls[0][0]).toMatchObject({ userId: 'user-1', eventId: 'ext-1' });
  });
});
