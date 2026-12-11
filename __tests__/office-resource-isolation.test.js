/**
 * Isolamento multi-escritório de document_templates e legal_routines.
 * Garante que um escritório não pode ver, editar ou excluir modelos/rotinas
 * de outro escritório (ex.: matriz Neves & Costa).
 */

const { createMocks } = require('node-mocks-http');

const calls = { or: [], eq: [], insert: [], update: [] };

function supabaseBuilder() {
  const self = {
    from: jest.fn(() => self),
    select: jest.fn(() => self),
    order: jest.fn(() => self),
    eq: jest.fn((...args) => { calls.eq.push(args); return self; }),
    or: jest.fn((expr) => { calls.or.push(expr); return self; }),
    is: jest.fn(() => self),
    update: jest.fn((payload) => { calls.update.push(payload); return self; }),
    delete: jest.fn(() => self),
    insert: jest.fn((payload) => { calls.insert.push(payload); return self; }),
    single: jest.fn(() => self),
    maybeSingle: jest.fn(() => self),
    then: (onFulfilled) => {
      const next = global.__supabaseQueue ? global.__supabaseQueue.shift() : { data: null, error: null };
      return onFulfilled ? onFulfilled(next) : Promise.resolve(next);
    }
  };
  return self;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => supabaseBuilder())
}));

jest.mock('../lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = req.__testUser || { role: 'admin', id: 'user-1', office_id: 'office-1' };
    return fn(req, res);
  },
  hasMinimumRole: () => true
}));

jest.mock('../lib/caseAuth', () => ({
  verifyCaseAccess: jest.fn(async () => ({ allowed: true })),
  verifyConversationAccess: jest.fn(async () => ({ allowed: true }))
}));

jest.mock('../lib/metrics', () => ({ incrementMetric: jest.fn() }));
jest.mock('../lib/cache', () => ({ getCache: jest.fn(() => null), setCache: jest.fn(), clearCacheByPrefix: jest.fn() }));
jest.mock('../lib/logger', () => jest.fn());

const templatesHandler = require('../pages/api/templates').default;
const routinesHandler = require('../pages/api/routines').default;

const MATRIX_OFFICE = '00000000-0000-0000-0000-000000000001';

function request({ method = 'GET', query = {}, body = {}, user } = {}) {
  const { req, res } = createMocks({ method, query, body });
  if (user) req.__testUser = user;
  return { req, res };
}

beforeEach(() => {
  jest.clearAllMocks();
  calls.or.length = 0;
  calls.eq.length = 0;
  calls.insert.length = 0;
  calls.update.length = 0;
  global.__supabaseQueue = [];
});

describe('API /api/templates - isolamento por escritório', () => {
  test('lista filtra por office_id do usuário com is_global', async () => {
    global.__supabaseQueue = [{ data: [{ id: 'tpl-1', office_id: 'office-1' }], error: null }];
    const { req, res } = request();
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(calls.or).toContain('office_id.eq.office-1,is_global.eq.true');
  });

  test('GET por id de template da matriz retorna 404 para outro escritório', async () => {
    global.__supabaseQueue = [{ data: { id: 'tpl-matrix', office_id: MATRIX_OFFICE, is_global: false }, error: null }];
    const { req, res } = request({ query: { id: 'tpl-matrix' } });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('template global da plataforma é legível por qualquer escritório', async () => {
    global.__supabaseQueue = [{ data: { id: 'tpl-global', office_id: MATRIX_OFFICE, is_global: true }, error: null }];
    const { req, res } = request({ query: { id: 'tpl-global' } });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
  });

  test('PATCH em template de outro escritório retorna 404 e ignora office_id/is_global do body', async () => {
    global.__supabaseQueue = [{ data: null, error: null }];
    const { req, res } = request({
      method: 'PATCH',
      query: { id: 'tpl-matrix' },
      body: { name: 'Sequestro', office_id: 'office-1', is_global: true }
    });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
    expect(calls.update[0]).toEqual({ name: 'Sequestro' });
    expect(calls.eq).toContainEqual(['office_id', 'office-1']);
  });

  test('DELETE em template de outro escritório retorna 404', async () => {
    global.__supabaseQueue = [{ data: [], error: null }];
    const { req, res } = request({ method: 'DELETE', query: { id: 'tpl-matrix' } });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('POST força office_id do usuário e is_global=false', async () => {
    global.__supabaseQueue = [{ data: { id: 'tpl-new', office_id: 'office-1', is_global: false }, error: null }];
    const { req, res } = request({
      method: 'POST',
      body: { name: 'Petição', template_text: 'Texto', office_id: MATRIX_OFFICE, is_global: true }
    });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(201);
    expect(calls.insert[0]).toMatchObject({ office_id: 'office-1', is_global: false });
  });

  test('action=generate rejeita conversa de outro escritório', async () => {
    global.__supabaseQueue = [
      { data: { id: 'tpl-1', office_id: 'office-1', template_text: 'Texto' }, error: null },
      { data: { id: 'conv-2', office_id: 'office-2' }, error: null }
    ];
    const { req, res } = request({
      query: { action: 'generate', template_id: 'tpl-1', conversation_id: 'conv-2' },
      user: { role: 'advogado', id: 'user-1', office_id: 'office-1' }
    });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
    expect(res._getJSONData().error).toMatch(/Conversa não encontrada/i);
  });

  test('usuário sem office_id recebe 403', async () => {
    const { req, res } = request({ user: { role: 'admin', id: 'user-x' } });
    await templatesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });
});

describe('API /api/routines - isolamento por escritório', () => {
  test('lista filtra por office_id do usuário com is_global', async () => {
    global.__supabaseQueue = [{ data: [], error: null }];
    const { req, res } = request();
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(calls.or).toContain('office_id.eq.office-1,is_global.eq.true');
  });

  test('GET por id de rotina da matriz retorna 404 para outro escritório', async () => {
    global.__supabaseQueue = [{ data: { id: 'rt-matrix', office_id: MATRIX_OFFICE, is_global: false }, error: null }];
    const { req, res } = request({ query: { id: 'rt-matrix' } });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('PATCH em rotina de outro escritório retorna 404', async () => {
    global.__supabaseQueue = [{ data: null, error: null }];
    const { req, res } = request({ method: 'PATCH', query: { id: 'rt-matrix' }, body: { name: 'X' } });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
    expect(calls.eq).toContainEqual(['office_id', 'office-1']);
  });

  test('DELETE em rotina de outro escritório retorna 404', async () => {
    global.__supabaseQueue = [{ data: [], error: null }];
    const { req, res } = request({ method: 'DELETE', query: { id: 'rt-matrix' } });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('POST força office_id do usuário e is_global=false', async () => {
    global.__supabaseQueue = [{ data: { id: 'rt-new', office_id: 'office-1' }, error: null }];
    const { req, res } = request({
      method: 'POST',
      body: { name: 'Rotina', legal_area: 'Cível', office_id: MATRIX_OFFICE, is_global: true }
    });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(201);
    expect(calls.insert[0]).toMatchObject({ office_id: 'office-1', is_global: false });
  });

  test('suggest rejeita conversa de outro escritório', async () => {
    global.__supabaseQueue = [
      { data: { id: 'conv-2', legal_area: 'Cível', office_id: 'office-2' }, error: null }
    ];
    const { req, res } = request({ query: { action: 'suggest', conversation_id: 'conv-2' } });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('executions rejeita conversa de outro escritório', async () => {
    global.__supabaseQueue = [
      { data: { id: 'conv-2', office_id: 'office-2' }, error: null }
    ];
    const { req, res } = request({ query: { action: 'executions', conversation_id: 'conv-2' } });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('execute rejeita conversa de outro escritório', async () => {
    global.__supabaseQueue = [
      { data: { id: 'conv-2', office_id: 'office-2' }, error: null }
    ];
    const { req, res } = request({
      query: { action: 'execute', routine_id: 'rt-1', conversation_id: 'conv-2', confirmed: 'true' },
      user: { role: 'advogado', id: 'user-1', office_id: 'office-1' }
    });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
    expect(res._getJSONData().error).toMatch(/Vincule uma conversa/i);
  });

  test('execute rejeita rotina de outro escritório', async () => {
    global.__supabaseQueue = [
      { data: { id: 'conv-1', office_id: 'office-1' }, error: null },
      { data: { id: 'rt-matrix', office_id: MATRIX_OFFICE, is_global: false }, error: null }
    ];
    const { req, res } = request({
      query: { action: 'execute', routine_id: 'rt-matrix', conversation_id: 'conv-1', confirmed: 'true' },
      user: { role: 'advogado', id: 'user-1', office_id: 'office-1' }
    });
    await routinesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });
});
