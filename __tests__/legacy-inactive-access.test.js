const { createMocks } = require('node-mocks-http');
const icalHandler = require('../pages/api/calendar/ical').default;
const calendarTokenHandler = require('../pages/api/calendar/token').default;
const signatureStatusHandler = require('../pages/api/signatures/status').default;

const mockGetIcalEvents = jest.fn();
const mockAuthGetUser = jest.fn();
const mockEqCalls = [];
let mockUsersResult;
let mockDocumentsResult;

function makeChain(result) {
  const chain = {};
  chain.eq = jest.fn((...args) => { mockEqCalls.push(args); return chain; });
  chain.single = jest.fn(() => Promise.resolve(result));
  chain.maybeSingle = chain.single;
  chain.then = (resolve) => resolve(result);
  return chain;
}

jest.mock('../lib/calendar', () => ({
  getIcalEvents: (...args) => mockGetIcalEvents(...args),
  generateIcal: () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'
}));

jest.mock('../lib/auth', () => ({
  supabaseAdmin: {
    auth: { getUser: (...args) => mockAuthGetUser(...args) },
    from: (table) => ({
      select: () => makeChain(table === 'users' ? mockUsersResult : mockDocumentsResult)
    })
  },
  isMasterAdmin: () => false
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockEqCalls.length = 0;
  mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null });
  mockUsersResult = { data: null, error: null };
  mockDocumentsResult = { data: [], error: null };
  mockGetIcalEvents.mockResolvedValue([]);
});

test('feed iCal não expõe agenda de usuário inativo', async () => {
  mockUsersResult = { data: { id: 'user-1', name: 'Advogado', is_active: false }, error: null };
  const { req, res } = createMocks({ method: 'GET', query: { token: 'ical-token' } });
  await icalHandler(req, res);
  expect(res._getStatusCode()).toBe(404);
});

test('gestão do token iCal exige perfil ativo', async () => {
  mockUsersResult = { data: { id: 'user-1', is_active: false }, error: null };
  const { req, res } = createMocks({ method: 'GET', headers: { authorization: 'Bearer token' } });
  await calendarTokenHandler(req, res);
  expect(res._getStatusCode()).toBe(403);
});

test('status de assinaturas exige perfil ativo', async () => {
  mockUsersResult = { data: { id: 'user-1', is_active: false }, error: null };
  const { req, res } = createMocks({
    method: 'GET', headers: { authorization: 'Bearer token' },
    query: { case_id: '11111111-1111-1111-1111-111111111111' }
  });
  await signatureStatusHandler(req, res);
  expect(res._getStatusCode()).toBe(403);
});

test('status de assinaturas restringe a consulta ao escritório do usuário', async () => {
  mockUsersResult = { data: {
    id: 'user-1', email: 'adv@example.com', role: 'advogado', office_id: 'office-1',
    is_active: true, is_master: false
  }, error: null };
  const { req, res } = createMocks({
    method: 'GET', headers: { authorization: 'Bearer token' },
    query: { case_id: '11111111-1111-1111-1111-111111111111' }
  });
  await signatureStatusHandler(req, res);
  expect(res._getStatusCode()).toBe(200);
  expect(mockEqCalls).toContainEqual(['office_id', 'office-1']);
});


test('feed iCal ativo usa o escritório do dono do token', async () => {
  mockUsersResult = { data: { id: 'user-1', name: 'Advogado', role: 'advogado', is_active: true, office_id: 'office-1' }, error: null };
  const { req, res } = createMocks({ method: 'GET', query: { token: 'ical-token' } });
  await icalHandler(req, res);
  expect(res._getStatusCode()).toBe(200);
  expect(mockGetIcalEvents).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'office-1', expect.objectContaining({ id: 'user-1', office_id: 'office-1', role: 'advogado' }));
});
