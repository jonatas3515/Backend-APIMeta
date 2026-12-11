const { createMocks } = require('node-mocks-http');

jest.mock('@/lib/auth', () => ({
  withAuth: (handler, options = {}) => (req, res) => {
    req.user = req.__testUser;
    if (!req.user) return res.status(401).json({ error: 'Usuário inválido' });
    if (options.allowedRoles && !options.allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Acesso negado' });
    }
    return handler(req, res);
  },
  supabaseAdmin: { from: jest.fn() }
}));

jest.mock('@/lib/logger', () => jest.fn());
jest.mock('@/lib/safeLogger', () => ({ safeError: jest.fn() }));

const { supabaseAdmin } = require('@/lib/auth');
const migrateHandler = require('@/pages/api/subscriptions/migrate-basic').default;

const OFFICE_ID = '11111111-1111-4111-8111-111111111111';

function query(result) {
  const chain = {};
  ['select', 'eq', 'order', 'limit'].forEach((method) => {
    chain[method] = jest.fn(() => chain);
  });
  chain.maybeSingle = jest.fn().mockResolvedValue(result);
  chain.single = jest.fn().mockResolvedValue(result);
  chain.insert = jest.fn(() => chain);
  chain.update = jest.fn(() => chain);
  chain.delete = jest.fn(() => chain);
  return chain;
}

function mockMigrationTables({
  office = {
    id: OFFICE_ID,
    name: 'Nascimento Advogados',
    plan: 'trial',
    status: 'trial',
    trial_ends_at: '2030-01-01T00:00:00.000Z'
  },
  basicPlan = { tipo: 'basico', preco_mensal: 0, preco_anual: 0, ativo: true },
  latestSubscription = {
    id: 'sub-old',
    plan: 'trial',
    status: 'trialing',
    current_period_start: '2026-01-01T00:00:00.000Z',
    current_period_end: '2026-02-01T00:00:00.000Z',
    billing_cycle: 'monthly'
  },
  writtenSubscription = { id: 'sub-old', office_id: OFFICE_ID, plan: 'basico', status: 'active' },
  updatedOffice = null,
  officeUpdateError = null
} = {}) {
  const calls = { inserts: [], updates: [], deletes: [] };

  supabaseAdmin.from.mockImplementation((table) => {
    if (table === 'offices') {
      const selectQuery = query({ data: office, error: null });
      const updateQuery = query(
        officeUpdateError
          ? { data: null, error: officeUpdateError }
          : {
              data: updatedOffice || { ...office, plan: 'basico', status: 'active', trial_ends_at: null },
              error: null
            }
      );
      updateQuery.update = jest.fn((payload) => {
        calls.updates.push({ table, payload });
        return updateQuery;
      });
      return {
        select: selectQuery.select,
        eq: selectQuery.eq,
        maybeSingle: selectQuery.maybeSingle,
        update: updateQuery.update
      };
    }
    if (table === 'planos') {
      const planQuery = query({ data: basicPlan, error: null });
      return {
        select: planQuery.select,
        eq: planQuery.eq,
        maybeSingle: planQuery.maybeSingle
      };
    }
    if (table === 'subscriptions') {
      const selectQuery = query({ data: latestSubscription, error: null });
      const writeQuery = query({ data: writtenSubscription, error: null });
      writeQuery.insert = jest.fn((payload) => {
        calls.inserts.push({ table, payload });
        return writeQuery;
      });
      writeQuery.update = jest.fn((payload) => {
        calls.updates.push({ table, payload });
        return writeQuery;
      });
      const deleteQuery = query({ data: null, error: null });
      deleteQuery.delete = jest.fn(() => {
        calls.deletes.push({ table });
        return deleteQuery;
      });
      return {
        select: selectQuery.select,
        eq: selectQuery.eq,
        order: selectQuery.order,
        limit: selectQuery.limit,
        maybeSingle: selectQuery.maybeSingle,
        insert: writeQuery.insert,
        update: writeQuery.update,
        delete: deleteQuery.delete
      };
    }
    if (table === 'audit_logs') {
      const auditQuery = query({ data: null, error: null });
      auditQuery.insert = jest.fn((payload) => {
        calls.inserts.push({ table, payload });
        return Promise.resolve({ data: null, error: null });
      });
      return { insert: auditQuery.insert };
    }
    throw new Error(`Tabela inesperada: ${table}`);
  });

  return calls;
}

function request({ user, body = {}, method = 'POST' }) {
  const { req, res } = createMocks({ method, body });
  req.__testUser = user;
  return { req, res };
}

const adminUser = {
  id: 'user-admin',
  role: 'admin',
  is_active: true,
  is_master: false,
  office_id: OFFICE_ID,
  office: { id: OFFICE_ID, name: 'Nascimento Advogados', plan: 'trial', status: 'trial' }
};

describe('POST /api/subscriptions/migrate-basic', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('admin do próprio escritório migra trial antigo para Básico gratuito com auditoria', async () => {
    const calls = mockMigrationTables();
    const { req, res } = request({ user: adminUser, body: { office_id: OFFICE_ID } });

    await migrateHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(calls.updates).toContainEqual({
      table: 'offices',
      payload: { plan: 'basico', status: 'active', trial_ends_at: null }
    });
    expect(calls.updates).toContainEqual(expect.objectContaining({
      table: 'subscriptions',
      payload: expect.objectContaining({ office_id: OFFICE_ID, plan: 'basico', status: 'active', billing_cycle: 'monthly' })
    }));
    expect(calls.inserts).not.toContainEqual(expect.objectContaining({ table: 'subscriptions' }));
    expect(calls.inserts).toContainEqual(expect.objectContaining({
      table: 'audit_logs',
      payload: expect.objectContaining({ entity_type: 'offices', entity_id: OFFICE_ID, action: 'migrate_trial_to_basic_beta' })
    }));
  });

  test('insere assinatura quando o escritório em trial ainda não possui linha em subscriptions', async () => {
    const calls = mockMigrationTables({ latestSubscription: null });
    const { req, res } = request({ user: adminUser });

    await migrateHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(calls.inserts).toContainEqual(expect.objectContaining({
      table: 'subscriptions',
      payload: expect.objectContaining({ office_id: OFFICE_ID, plan: 'basico', status: 'active' })
    }));
    expect(calls.updates).not.toContainEqual(expect.objectContaining({ table: 'subscriptions' }));
  });

  test('restaura a assinatura anterior se a atualização do escritório falhar', async () => {
    const calls = mockMigrationTables({ officeUpdateError: { message: 'db exploded' } });
    const { req, res } = request({ user: adminUser });

    await migrateHandler(req, res);

    expect(res._getStatusCode()).toBe(500);
    const subscriptionUpdates = calls.updates.filter((call) => call.table === 'subscriptions');
    expect(subscriptionUpdates).toHaveLength(2);
    expect(subscriptionUpdates[1].payload).toMatchObject({
      plan: 'trial',
      status: 'trialing',
      billing_cycle: 'monthly'
    });
    expect(calls.inserts).not.toContainEqual(expect.objectContaining({ table: 'audit_logs' }));
  });

  test('bloqueia usuário não admin, spoofing de office_id, master e matriz', async () => {
    mockMigrationTables();
    const cases = [
      { user: { ...adminUser, role: 'advogado' }, body: {} },
      { user: adminUser, body: { office_id: '22222222-2222-4222-8222-222222222222' } },
      { user: { ...adminUser, is_master: true }, body: {} },
      {
        user: {
          ...adminUser,
          office_id: '00000000-0000-0000-0000-000000000001',
          office: { id: '00000000-0000-0000-0000-000000000001', name: 'Neves & Costa Advogados', plan: 'trial' }
        },
        body: {}
      }
    ];

    for (const item of cases) {
      const { req, res } = request(item);
      await migrateHandler(req, res);
      expect([403]).toContain(res._getStatusCode());
    }
  });

  test('rejeita escritório já fora de trial e Básico que voltou a ser pago', async () => {
    mockMigrationTables({
      office: { id: OFFICE_ID, name: 'Nascimento Advogados', plan: 'profissional', status: 'active', trial_ends_at: null },
      latestSubscription: { id: 'sub-paid', plan: 'profissional', status: 'active' }
    });
    const paidOffice = request({ user: adminUser });
    await migrateHandler(paidOffice.req, paidOffice.res);
    expect(paidOffice.res._getStatusCode()).toBe(409);

    mockMigrationTables({ basicPlan: { tipo: 'basico', preco_mensal: 24.99, preco_anual: 249.99, ativo: true } });
    const paidBasic = request({ user: adminUser });
    await migrateHandler(paidBasic.req, paidBasic.res);
    expect(paidBasic.res._getStatusCode()).toBe(409);
  });
});
