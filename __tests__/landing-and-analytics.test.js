/**
 * Testes - Landing/Onboarding SaaS e metricas processuais
 */

const { createMocks } = require('node-mocks-http');

const OFFICE_ID = '00000000-0000-0000-0000-000000000001';

function supabaseBuilder() {
  const chain = {
    from: jest.fn(() => chain),
    select: jest.fn(() => chain),
    order: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    neq: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    update: jest.fn(() => chain),
    insert: jest.fn((payload) => {
      global.__supabaseInserts = global.__supabaseInserts || [];
      global.__supabaseInserts.push(payload);
      return chain;
    }),
    delete: jest.fn(() => chain),
    maybeSingle: jest.fn(() => chain),
    single: jest.fn(() => chain),
    then: (onFulfilled) => {
      const next = global.__supabaseQueue ? global.__supabaseQueue.shift() : { data: null, error: null };
      return onFulfilled ? onFulfilled(next) : Promise.resolve(next);
    }
  };
  return chain;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => supabaseBuilder())
}));

jest.mock('../lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = req.__testUser || { role: 'advogado', id: 'user-1' };
    return fn(req, res);
  },
  getTenantOfficeId: (req) => req?.user?.office_id || '00000000-0000-0000-0000-000000000001',
  hasMinimumRole: () => true,
  supabaseAdmin: Object.assign(supabaseBuilder(), {
    auth: {
      admin: {
        createUser: jest.fn(async () => ({ data: { user: { id: 'auth-u1' } }, error: null }))
      }
    }
  })
}));

const metricsHandler = require('../pages/api/cases/metrics').default;
const registerOfficeHandler = require('../pages/api/auth/register-office').default;

describe('GET /api/cases/metrics', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.__supabaseQueue = [];
  });

  test('agrega casos por tribunal, fase e valor da causa', async () => {
    global.__supabaseQueue = [
      {
        data: [
          { court: 'TRT', procedural_step: 'instrucao', case_value: 10000, status: 'em_analise' },
          { court: 'TRT', procedural_step: 'execucao', case_value: 30000, status: 'acao_protocolada' },
          { court: 'TJ', procedural_step: 'instrucao', case_value: null, status: 'prospect' },
          { court: null, procedural_step: null, case_value: null, status: 'em_analise' },
          { court: 'TJ', procedural_step: 'acordo', case_value: 20000, status: 'encerrado' } // encerrado: fora via neq no mock? neq nao filtra no builder
        ],
        error: null
      }
    ];

    const { req, res } = createMocks({
      method: 'GET',
      __testUser: { role: 'advogado', id: 'user-1' }
    });

    await metricsHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const body = res._getJSONData();
    expect(body.by_court.TRT).toBe(2);
    expect(body.by_court.TJ).toBeGreaterThanOrEqual(1);
    expect(body.by_procedural_step.instrucao).toBe(2);
    expect(body.case_value.count).toBeGreaterThanOrEqual(3);
    expect(body.case_value.average).toBeCloseTo(body.case_value.total / body.case_value.count);
  });

  test('códigos de tribunal específicos caem no bucket correto', async () => {
    global.__supabaseQueue = [
      {
        data: [
          { court: 'TJBA', procedural_step: 'execucao', case_value: 100, status: 'em_analise' },
          { court: 'TJSP', procedural_step: 'instrucao', case_value: 100, status: 'em_analise' },
          { court: 'TRT5', procedural_step: 'instrucao', case_value: 100, status: 'em_analise' },
          { court: 'TRF4', procedural_step: 'instrucao', case_value: 100, status: 'em_analise' },
          { court: 'STJ', procedural_step: 'instrucao', case_value: 100, status: 'em_analise' },
          { court: 'TRE-BA', procedural_step: 'instrucao', case_value: 100, status: 'em_analise' },
          { court: 'Sem Tribunal', procedural_step: 'instrucao', case_value: 100, status: 'em_analise' }
        ],
        error: null
      }
    ];

    const { req, res } = createMocks({
      method: 'GET',
      __testUser: { role: 'advogado', id: 'user-1' }
    });

    await metricsHandler(req, res);

    const body = res._getJSONData();
    expect(body.by_court.TJ).toBe(2);
    expect(body.by_court.TRT).toBe(1);
    expect(body.by_court.TRF).toBe(1);
    expect(body.by_court.STJ).toBe(1);
    expect(body.by_court.Outro).toBe(2);
  });

  test('retorna zerado quando nao ha casos', async () => {
    global.__supabaseQueue = [{ data: [], error: null }];

    const { req, res } = createMocks({ method: 'GET', __testUser: { role: 'admin', id: 'u' } });
    await metricsHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const body = res._getJSONData();
    expect(body.total).toBe(0);
    expect(body.case_value.average).toBe(0);
  });
});

describe('POST /api/auth/register-office', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.__supabaseQueue = [];
    global.__supabaseInserts = [];
  });

  test('cria escritorio no Básico gratuito sem trial + assinatura ativa + admin', async () => {
    global.__supabaseQueue = [
      { data: { tipo: 'basico', preco_mensal: 0, preco_anual: 0 }, error: null }, // validação do plano
      { data: { id: 'office-new', name: 'Silva Advogados', plan: 'basico', status: 'active', trial_ends_at: null }, error: null }, // offices insert
      { data: { id: 'as-1' }, error: null }, // office_assistant_settings seed
      { data: { id: 'sub-1' }, error: null }, // subscriptions insert
      { data: { id: 'user-1' }, error: null } // users insert
    ];

    const { req, res } = createMocks({
      method: 'POST',
      body: {
        office_name: 'Silva Advogados',
        admin_name: 'Ana Silva',
        email: 'ana@silva.adv.br',
        phone: '82999990000',
        password: 'senhaForte123'
      }
    });

    await registerOfficeHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const body = res._getJSONData();
    expect(body.success).toBe(true);
    expect(body.trial_days).toBe(0);
    expect(body.plan).toBe('basico');

    const [officeInsert, assistantInsert, subInsert, userInsert] = global.__supabaseInserts;
    expect(officeInsert.status).toBe('active');
    expect(officeInsert.plan).toBe('basico');
    expect(officeInsert.name).toBe('Silva Advogados');
    expect(officeInsert.trial_ends_at).toBeNull();

    expect(assistantInsert).toMatchObject({
      office_id: 'office-new',
      profile_key: 'generic_v1',
      office_display_name: 'Silva Advogados'
    });

    expect(subInsert).toMatchObject({ office_id: 'office-new', plan: 'basico', status: 'active', current_period_end: null });
    expect(userInsert).toMatchObject({ email: 'ana@silva.adv.br', role: 'admin', office_id: 'office-new' });
  });

  test('campos obrigatorios ausentes retornam 400', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: { office_name: 'X' }
    });

    await registerOfficeHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('senha curta e email invalido retornam 400', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: { office_name: 'X', admin_name: 'Y', email: 'invalido', password: '123' }
    });

    await registerOfficeHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  describe('reCAPTCHA v3', () => {
    const SECRET = 'test-secret';
    const validBody = {
      office_name: 'Silva Advogados',
      admin_name: 'Ana Silva',
      email: 'ana@silva.adv.br',
      password: 'senhaForte123',
      recaptcha_token: 'token-ok'
    };

    beforeEach(() => {
      process.env.RECAPTCHA_SECRET_KEY = SECRET;
      delete process.env.RECAPTCHA_MIN_SCORE;
      global.fetch.mockReset();
    });

    afterEach(() => {
      delete process.env.RECAPTCHA_SECRET_KEY;
      global.fetch.mockReset();
    });

    function mockSiteverify(payload) {
      return global.fetch.mockResolvedValue({
        json: async () => payload
      });
    }

    test('token ausente com secret configurado retorna 400', async () => {
      const { req, res } = createMocks({ method: 'POST', body: { ...validBody, recaptcha_token: undefined } });
      await registerOfficeHandler(req, res);
      expect(res._getStatusCode()).toBe(400);
      expect(global.__supabaseInserts).toHaveLength(0);
    });

    test('score baixo rejeita com 403', async () => {
      mockSiteverify({ success: true, action: 'register_office', score: 0.1, hostname: 'app.nevesecosta.com.br' });
      const { req, res } = createMocks({ method: 'POST', body: validBody });
      await registerOfficeHandler(req, res);
      expect(res._getStatusCode()).toBe(403);
      expect(global.__supabaseInserts).toHaveLength(0);
    });

    test('action divergente rejeita com 403', async () => {
      mockSiteverify({ success: true, action: 'login', score: 0.9, hostname: 'app.nevesecosta.com.br' });
      const { req, res } = createMocks({ method: 'POST', body: validBody });
      await registerOfficeHandler(req, res);
      expect(res._getStatusCode()).toBe(403);
    });

    test('hostname fora do allowlist rejeita com 403', async () => {
      mockSiteverify({ success: true, action: 'register_office', score: 0.9, hostname: 'evil.com' });
      const { req, res } = createMocks({ method: 'POST', body: validBody });
      await registerOfficeHandler(req, res);
      expect(res._getStatusCode()).toBe(403);
    });

    test('token valido segue o fluxo e cria escritorio', async () => {
      mockSiteverify({ success: true, action: 'register_office', score: 0.9, hostname: 'app.nevesecosta.com.br' });
      global.__supabaseQueue = [
        { data: { tipo: 'basico', preco_mensal: 0, preco_anual: 0 }, error: null },
        { data: { id: 'office-new', name: 'Silva Advogados', plan: 'basico', status: 'active', trial_ends_at: null }, error: null },
        { data: { id: 'as-1' }, error: null },
        { data: { id: 'sub-1' }, error: null },
        { data: { id: 'user-1' }, error: null }
      ];
      const { req, res } = createMocks({ method: 'POST', body: validBody });
      await registerOfficeHandler(req, res);
      expect(res._getStatusCode()).toBe(201);
    });

    test('falha de rede no siteverify nao bloqueia cadastro', async () => {
      global.fetch.mockRejectedValue(new Error('network down'));
      global.__supabaseQueue = [
        { data: { tipo: 'basico', preco_mensal: 0, preco_anual: 0 }, error: null },
        { data: { id: 'office-new', name: 'Silva Advogados', plan: 'basico', status: 'active', trial_ends_at: null }, error: null },
        { data: { id: 'as-1' }, error: null },
        { data: { id: 'sub-1' }, error: null },
        { data: { id: 'user-1' }, error: null }
      ];
      const { req, res } = createMocks({ method: 'POST', body: validBody });
      await registerOfficeHandler(req, res);
      expect(res._getStatusCode()).toBe(201);
    });
  });
});
