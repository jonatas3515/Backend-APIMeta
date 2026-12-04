/**
 * Testes de API para documentos gerados.
 */

const { createMocks } = require('node-mocks-http');
const docsHandler = require('../pages/api/generated-documents').default;

jest.mock('../lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = { office_id: 'office-1', ...(req.__testUser || { role: 'advogado', id: 'user-1' }) };
    return fn(req, res);
  }
}));

function supabaseBuilder() {
  const self = {
    from: jest.fn(() => self),
    select: jest.fn(() => self),
    order: jest.fn(() => self),
    eq: jest.fn(() => self),
    is: jest.fn(() => self),
    update: jest.fn(() => self),
    delete: jest.fn(() => self),
    insert: jest.fn(() => self),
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

describe('API /api/generated-documents - isolamento por caso', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.__supabaseQueue = [];
  });

  test('documento do caso A nao aparece no caso B', async () => {
    global.__supabaseQueue = [
      { data: [], error: null }
    ];
    const { req, res } = createMocks({
      method: 'GET',
      query: { case_id: 'case-B' }
    });
    await docsHandler(req, res);
    expect(res._getJSONData()).toEqual([]);
  });

  test('documento gerado grava case_id', async () => {
    global.__supabaseQueue = [
      { data: [{ id: 'doc-A', case_id: 'case-A', conversation_id: 'conv-A' }], error: null }
    ];
    const { req, res } = createMocks({
      method: 'GET',
      query: { case_id: 'case-A' }
    });
    await docsHandler(req, res);
    const data = res._getJSONData();
    expect(data[0].case_id).toBe('case-A');
  });

  test('busca prioriza case_id e usa conversation_id apenas como fallback', async () => {
    global.__supabaseQueue = [
      { data: [{ id: 'doc-A', case_id: 'case-A', conversation_id: 'conv-A' }], error: null },
      { data: [], error: null }
    ];
    const { req, res } = createMocks({
      method: 'GET',
      query: { case_id: 'case-A', conversation_id: 'conv-A' }
    });
    await docsHandler(req, res);
    const data = res._getJSONData();
    expect(data).toHaveLength(1);
    expect(data[0].case_id).toBe('case-A');
  });

  test('PATCH de status por estagiario retorna 403', async () => {
    const { req, res } = createMocks({
      method: 'PATCH',
      query: { id: 'doc-1' },
      body: { status: 'review' },
      __testUser: { role: 'estagiario', id: 'user-2' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(res._getJSONData().error).toMatch(/advogados e administradores/i);
  });

  test('DELETE por estagiario retorna 403', async () => {
    const { req, res } = createMocks({
      method: 'DELETE',
      query: { id: 'doc-1' },
      __testUser: { role: 'estagiario', id: 'user-2' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(res._getJSONData().error).toMatch(/advogados e administradores/i);
  });

  test('advogado atribuido ao caso pode atualizar status', async () => {
    global.__supabaseQueue = [
      { data: { case_id: 'case-1' }, error: null },
      { data: { id: 'case-1', assigned_user_id: 'user-1', office_id: 'office-1', conversations: null }, error: null },
      { data: { id: 'doc-1', status: 'review' }, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PATCH',
      query: { id: 'doc-1' },
      body: { status: 'review' },
      __testUser: { role: 'advogado', id: 'user-1' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData().status).toBe('review');
  });

  test('advogado nao atribuido ao caso do mesmo escritorio pode atualizar status', async () => {
    global.__supabaseQueue = [
      { data: { case_id: 'case-1' }, error: null },
      { data: { id: 'case-1', assigned_user_id: 'user-2', office_id: 'office-1', conversations: null }, error: null },
      { data: { id: 'doc-1', status: 'review' }, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PATCH',
      query: { id: 'doc-1' },
      body: { status: 'review' },
      __testUser: { role: 'advogado', id: 'user-1' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData().status).toBe('review');
  });

  test('advogado nao acessa documento de caso de outro escritorio', async () => {
    global.__supabaseQueue = [
      { data: { case_id: 'case-1' }, error: null },
      { data: { id: 'case-1', assigned_user_id: 'user-2', office_id: 'office-2', conversations: null }, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PATCH',
      query: { id: 'doc-1' },
      body: { status: 'review' },
      __testUser: { role: 'advogado', id: 'user-1' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(global.__supabaseQueue).toHaveLength(0);
  });

  test('admin pode atualizar status mesmo sem atribuicao', async () => {
    global.__supabaseQueue = [
      { data: { case_id: 'case-1' }, error: null },
      { data: { id: 'case-1', assigned_user_id: 'user-2', office_id: 'office-1', conversations: null }, error: null },
      { data: { id: 'doc-1', status: 'review' }, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PATCH',
      query: { id: 'doc-1' },
      body: { status: 'review' },
      __testUser: { role: 'admin', id: 'admin-1' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData().status).toBe('review');
  });

  test('advogado do mesmo escritorio pode excluir mesmo sem atribuicao', async () => {
    global.__supabaseQueue = [
      { data: { case_id: 'case-1' }, error: null },
      { data: { id: 'case-1', assigned_user_id: 'user-2', office_id: 'office-1', conversations: null }, error: null },
      { data: { success: true }, error: null }
    ];
    const { req, res } = createMocks({
      method: 'DELETE',
      query: { id: 'doc-1' },
      __testUser: { role: 'advogado', id: 'user-1' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(204);
  });

  test('admin pode excluir sem atribuicao', async () => {
    global.__supabaseQueue = [
      { data: { case_id: 'case-1' }, error: null },
      { data: { id: 'case-1', assigned_user_id: 'user-2', office_id: 'office-1', conversations: null }, error: null },
      { data: { success: true }, error: null }
    ];
    const { req, res } = createMocks({
      method: 'DELETE',
      query: { id: 'doc-1' },
      __testUser: { role: 'admin', id: 'admin-1' }
    });
    await docsHandler(req, res);
    expect(res._getStatusCode()).toBe(204);
  });
});
