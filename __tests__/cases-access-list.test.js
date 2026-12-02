/**
 * Testes da regra oficial de visibilidade de casos:
 * admin/advogado veem o escritório; estagiário vê casos atribuídos diretamente
 * ou por meio da conversa atribuída a ele.
 */
const { createMocks } = require('node-mocks-http');
const OFFICE = '00000000-0000-0000-0000-000000000001';

const db = {
  conversations: [
    { id: 'conv-1', office_id: OFFICE, assigned_user_id: 'user-advogado-synthetic' },
    { id: 'conv-2', office_id: OFFICE, assigned_user_id: 'user-admin-synthetic' },
    { id: 'conv-3', office_id: OFFICE, assigned_user_id: 'user-advogado-2' },
    { id: 'conv-4', office_id: OFFICE, assigned_user_id: 'user-estagiario-synthetic' }
  ],
  cases: [
    { id: 'case-1', conversation_id: 'conv-1', office_id: OFFICE, status: 'em_analise', conversations: { assigned_user_id: 'user-advogado-synthetic' } },
    { id: 'case-2', conversation_id: 'conv-2', office_id: OFFICE, status: 'encerrado', conversations: { assigned_user_id: 'user-admin-synthetic' } },
    { id: 'case-3', conversation_id: 'conv-3', office_id: OFFICE, status: 'em_analise', conversations: { assigned_user_id: 'user-advogado-2' } },
    { id: 'case-4', conversation_id: 'conv-4', office_id: OFFICE, status: 'em_analise', conversations: { assigned_user_id: 'user-estagiario-synthetic' } },
    { id: 'case-5', conversation_id: null, assigned_user_id: 'user-estagiario-synthetic', office_id: OFFICE, status: 'em_analise', conversations: null }
  ]
};

function cell(row, field) {
  return field.split('.').reduce((value, part) => value?.[part], row);
}

function matchesOr(row, expression) {
  return expression.split(/,(?![^()]*\))/).some((clause) => {
    const eq = clause.match(/^([^.]+)\.eq\.(.+)$/);
    if (eq) return cell(row, eq[1]) === eq[2];
    const inn = clause.match(/^([^.]+)\.in\.\((.*)\)$/);
    if (inn) return inn[2].split(',').includes(cell(row, inn[1]));
    return false;
  });
}

function createBuilder(table) {
  const filters = [];
  const chain = {
    select: () => chain,
    eq: (field, value) => { filters.push({ field, value, op: 'eq' }); return chain; },
    neq: (field, value) => { filters.push({ field, value, op: 'neq' }); return chain; },
    or: (expression) => { filters.push({ expression, op: 'or' }); return chain; },
    order: () => chain,
    limit: () => chain,
    _getData: () => {
      let rows = [...(db[table] || [])];
      for (const f of filters) {
        rows = rows.filter((row) => {
          if (f.op === 'or') return matchesOr(row, f.expression);
          const value = cell(row, f.field);
          if (f.op === 'eq') return value === f.value;
          if (f.op === 'neq') return value !== f.value;
          return true;
        });
      }
      return rows;
    },
    then: (resolve) => resolve({ data: chain._getData(), error: null }),
    maybeSingle: async () => ({ data: chain._getData()[0] || null, error: null })
  };
  return chain;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ from: jest.fn((table) => createBuilder(table)) }))
}));

jest.mock('../lib/auth', () => ({
  withAuth: (handler) => async (req, res) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const users = {
      'admin-token': { id: 'user-admin-synthetic', role: 'admin', office_id: OFFICE },
      'advogado-token': { id: 'user-advogado-synthetic', role: 'advogado', office_id: OFFICE },
      'advogado-2-token': { id: 'user-advogado-2', role: 'advogado', office_id: OFFICE },
      'estagiario-token': { id: 'user-estagiario-synthetic', role: 'estagiario', office_id: OFFICE }
    };
    const user = users[token];
    if (!user) return res.status(401).json({ error: 'Token inválido' });
    req.user = user;
    return handler(req, res);
  },
  getTenantOfficeId: (req) => req.user.office_id
}));

const casesHandler = require('../pages/api/cases').default;
const getJson = (res) => JSON.parse(res._getData());
const request = (token, query = {}) => createMocks({
  method: 'GET', query, headers: { authorization: `Bearer ${token}` }
});

describe('Cases - regra oficial de visibilidade', () => {
  test('admin e advogado veem todos os casos do escritório', async () => {
    for (const token of ['admin-token', 'advogado-token']) {
      const { req, res } = request(token);
      await casesHandler(req, res);
      expect(res._getStatusCode()).toBe(200);
      expect(getJson(res)).toHaveLength(5);
    }
  });

  test('advogado acessa detalhe e conversa de outro advogado do mesmo escritório', async () => {
    const detail = request('advogado-token', { id: 'case-3' });
    await casesHandler(detail.req, detail.res);
    expect(detail.res._getStatusCode()).toBe(200);
    expect(getJson(detail.res).id).toBe('case-3');

    const byConversation = request('advogado-token', { conversation_id: 'conv-3' });
    await casesHandler(byConversation.req, byConversation.res);
    expect(byConversation.res._getStatusCode()).toBe(200);
    expect(getJson(byConversation.res).map((row) => row.id)).toEqual(['case-3']);
  });

  test('estagiário vê somente caso direto ou conversa atribuída a ele', async () => {
    const { req, res } = request('estagiario-token');
    await casesHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(getJson(res).map((row) => row.id).sort()).toEqual(['case-4', 'case-5']);
  });

  test('estagiário não acessa detalhe de caso não atribuído', async () => {
    const { req, res } = request('estagiario-token', { id: 'case-3' });
    await casesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(getJson(res).error).toBe('Acesso não autorizado');
  });

  test('conversation_id inexistente retorna 404 genérico', async () => {
    const { req, res } = request('advogado-token', { conversation_id: 'conv-inexistente' });
    await casesHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });
});
