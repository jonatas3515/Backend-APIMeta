/**
 * Correção Planos: tabela public.planos como fonte única de preços/vitrine.
 */
const fs = require('fs');
const { createMocks } = require('node-mocks-http');
const { render, screen, fireEvent, waitFor } = require('@testing-library/react');
require('@testing-library/jest-dom');

const db = {
  queue: [],
  updates: [],
  inserts: [],
  reset() {
    this.queue = [];
    this.updates = [];
    this.inserts = [];
  }
};

function shift() {
  return db.queue.shift() || { data: null, error: null };
}

function makeQuery(table) {
  const query = {
    select: jest.fn(() => query),
    eq: jest.fn(() => query),
    order: jest.fn(() => query),
    limit: jest.fn(() => query),
    maybeSingle: jest.fn(async () => shift()),
    single: jest.fn(async () => shift()),
    update: jest.fn((payload) => {
      db.updates.push({ table, payload });
      return query;
    }),
    insert: jest.fn((payload) => {
      db.inserts.push({ table, payload });
      return query;
    }),
    delete: jest.fn(() => query),
    upsert: jest.fn(() => query),
    then(resolve, reject) {
      return Promise.resolve(shift()).then(resolve, reject);
    }
  };
  return query;
}

const mockSupabaseAdmin = { from: jest.fn((table) => makeQuery(table)) };

jest.mock('@/lib/auth', () => ({
  supabaseAdmin: mockSupabaseAdmin,
  withAuth: (handler, options = {}) => (req, res) => {
    if (!req.headers?.authorization) return res.status(401).json({ error: 'Token não fornecido' });
    req.user = req.__testUser;
    if (!req.user) return res.status(401).json({ error: 'Usuário inválido' });
    if (options.requireMaster && !req.user.is_master) {
      return res.status(403).json({ error: 'Acesso negado' });
    }
    return handler(req, res);
  }
}));

const planosHandler = require('@/pages/api/admin/planos').default;
const landingContentHandler = require('@/pages/api/admin/landing-content').default;
const checkoutHandler = require('@/pages/api/subscriptions/create-checkout').default;
const LandingPage = require('@/components/LandingPage').default;
const TrialExpiredBlocker = require('@/components/TrialExpiredBlocker').default;

const master = { id: 'master-1', role: 'admin', is_master: true };
const admin = { id: 'admin-1', role: 'admin', is_master: false };

describe('PATCH /api/admin/planos', () => {
  beforeEach(() => {
    db.reset();
    jest.clearAllMocks();
  });

  test('normaliza vírgula decimal, grava atualizado_em e audita alteração', async () => {
    db.queue = [
      { data: { id: '11111111-1111-4111-8111-111111111111', preco_mensal: 74.99 }, error: null },
      { data: null, error: null }
    ];

    const { req, res } = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        nome: 'Básico',
        preco_mensal: '74,99',
        preco_anual: '749,90'
      }
    });

    await planosHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const update = db.updates.find((item) => item.table === 'planos');
    expect(update.payload.preco_mensal).toBe(74.99);
    expect(update.payload.preco_anual).toBe(749.9);
    expect(update.payload.atualizado_em).toEqual(expect.any(String));
    expect(update.payload).not.toHaveProperty('created_at');
    expect(update.payload).not.toHaveProperty('updated_at');

    const audit = db.inserts.find((item) => item.table === 'audit_logs');
    expect(audit.payload).toMatchObject({
      entity_type: 'planos',
      action: 'update',
      details: { fields: ['nome', 'preco_mensal', 'preco_anual'] }
    });
  });

  test('normaliza preço de referência e selo promocional', async () => {
    db.queue = [
      { data: { id: '11111111-1111-4111-8111-111111111111' }, error: null },
      { data: null, error: null }
    ];

    const { req, res } = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        preco_referencia_mensal: '24,99',
        preco_referencia_anual: '249,99',
        selo_promocional: 'Grátis na fase de testes'
      }
    });

    await planosHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const update = db.updates.find((item) => item.table === 'planos');
    expect(update.payload).toMatchObject({
      preco_referencia_mensal: 24.99,
      preco_referencia_anual: 249.99,
      selo_promocional: 'Grátis na fase de testes'
    });
  });

  test('aceita limite_clientes -1 como ilimitado e rejeita -2', async () => {
    db.queue = [
      { data: { id: '11111111-1111-4111-8111-111111111111', limite_clientes: -1 }, error: null },
      { data: null, error: null }
    ];

    const { req, res } = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        limite_clientes: -1
      }
    });

    await planosHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(db.updates.at(-1).payload.limite_clientes).toBe(-1);

    const invalid = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        limite_clientes: -2
      }
    });
    await planosHandler(invalid.req, invalid.res);
    expect(invalid.res._getStatusCode()).toBe(400);
  });

  test('rejeita valor negativo e campo fora da whitelist', async () => {
    const { req, res } = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        preco_mensal: -1
      }
    });
    await planosHandler(req, res);
    expect(res._getStatusCode()).toBe(400);

    const forbidden = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        updated_at: '2026-01-01T00:00:00.000Z'
      }
    });
    await planosHandler(forbidden.req, forbidden.res);
    expect(forbidden.res._getStatusCode()).toBe(400);

    const invalidOrder = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: master,
      body: {
        id: '11111111-1111-4111-8111-111111111111',
        ordem: -1
      }
    });
    await planosHandler(invalidOrder.req, invalidOrder.res);
    expect(invalidOrder.res._getStatusCode()).toBe(400);
    expect(db.updates).toHaveLength(0);
  });

  test('retorna 401 sem autenticação e 403 para admin não master', async () => {
    const anonymous = createMocks({ method: 'PATCH', body: { id: 'p1' } });
    await planosHandler(anonymous.req, anonymous.res);
    expect(anonymous.res._getStatusCode()).toBe(401);

    const notMaster = createMocks({
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      __testUser: admin,
      body: { id: 'p1', preco_mensal: 1 }
    });
    await planosHandler(notMaster.req, notMaster.res);
    expect(notMaster.res._getStatusCode()).toBe(403);
  });
});

describe('GET público de conteúdo da landing', () => {
  beforeEach(() => {
    db.reset();
    jest.clearAllMocks();
  });

  test('usa planos ativos de public.planos e expõe apenas campos de vitrine', async () => {
    db.queue = [
      { data: { data: { planos: [{ nome: 'Plano antigo', precoMensal: 999 }] } }, error: null },
      {
        data: [{
          tipo: 'basico',
          nome: 'Básico',
          preco_mensal: '0',
          preco_anual: '0',
          preco_referencia_mensal: '24.99',
          preco_referencia_anual: '249.990',
          selo_promocional: 'Grátis na fase de testes',
          subtitulo_landing: 'Essencial',
          descricao_landing: 'Recursos essenciais',
          tag_destaque: '',
          texto_botao: 'Contratar',
          funcionalidades: ['Recurso A'],
          ordem: 1
        }],
        error: null
      }
    ];

    const { req, res } = createMocks({ method: 'GET' });
    await landingContentHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const { content } = res._getJSONData();
    expect(content.planos).toHaveLength(1);
    expect(content.planos[0]).toMatchObject({
      tipo: 'basico',
      nome: 'Básico',
      precoMensal: 0,
      precoAnual: 0,
      precoReferenciaMensal: 24.99,
      precoReferenciaAnual: 249.99,
      seloPromocional: 'Grátis na fase de testes',
      subtituloLanding: 'Essencial',
      descricaoLanding: 'Recursos essenciais',
      funcionalidades: ['Recurso A']
    });
    expect(content.planos[0]).not.toHaveProperty('preco_mensal');
    expect(content.planos[0]).not.toHaveProperty('ativo');
  });

  test('usa PLANOS_PADRAO somente quando a consulta de planos falha', async () => {
    db.queue = [
      { data: null, error: null },
      { data: null, error: { message: 'planos indisponível' } }
    ];

    const { req, res } = createMocks({ method: 'GET' });
    await landingContentHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const { content } = res._getJSONData();
    expect(content.planos.map((plano) => plano.tipo)).toEqual(['basico', 'profissional', 'enterprise']);
  });
});

describe('checkout de assinatura', () => {
  beforeEach(() => {
    db.reset();
    jest.clearAllMocks();
    delete process.env.STRIPE_SECRET_KEY;
  });

  test('plano gratuito não abre checkout Stripe', async () => {
    db.queue = [
      { data: { tipo: 'basico', nome: 'Básico', descricao: 'Beta Aberto', preco_mensal: '0', ativo: true }, error: null }
    ];
    global.fetch = jest.fn();

    const { req, res } = createMocks({
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      __testUser: { id: 'u1', role: 'advogado', office_id: 'office-1' },
      body: { plan: 'basico' }
    });
    await checkoutHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData()).toMatchObject({ free: true, checkoutUrl: null });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('usa o preço mensal atual de public.planos para planos conhecidos e customizados', async () => {
    db.queue = [
      { data: { tipo: 'basico', nome: 'Básico', descricao: 'Atualizado', preco_mensal: '74.99', ativo: true }, error: null },
      { data: { tipo: 'premium', nome: 'Premium', descricao: 'Custom', preco_mensal: '129.90', ativo: true }, error: null },
      { data: null, error: null }
    ];

    const basico = createMocks({
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      __testUser: { id: 'u1', role: 'advogado', office_id: 'office-1' },
      body: { plan: 'basico' }
    });
    await checkoutHandler(basico.req, basico.res);
    expect(basico.res._getStatusCode()).toBe(200);
    expect(basico.res._getJSONData().plan_details.price).toBe(74.99);

    const custom = createMocks({
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      __testUser: { id: 'u1', role: 'advogado', office_id: 'office-1' },
      body: { plan: 'premium' }
    });
    await checkoutHandler(custom.req, custom.res);
    expect(custom.res._getStatusCode()).toBe(200);
    expect(custom.res._getJSONData().plan_details).toMatchObject({ name: 'Premium', price: 129.9 });

    const inactive = createMocks({
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      __testUser: { id: 'u1', role: 'advogado', office_id: 'office-1' },
      body: { plan: 'profissional' }
    });
    await checkoutHandler(inactive.req, inactive.res);
    expect(inactive.res._getStatusCode()).toBe(400);
  });

  test('rejeita ciclo de cobrança inválido', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      __testUser: { id: 'u1', role: 'admin', office_id: 'office-1' },
      body: { plan: 'profissional', billing_cycle: 'weekly' }
    });
    await checkoutHandler(req, res);

    expect(res._getStatusCode()).toBe(400);
    expect(res._getJSONData().error).toBe('Ciclo de cobrança inválido');
  });

  test('usa preço anual de public.planos, ciclo yearly e office_id autenticado', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
    db.queue = [
      {
        data: {
          tipo: 'profissional',
          nome: 'Profissional',
          descricao: 'Plano anual',
          preco_mensal: '49.99',
          preco_anual: '499.99',
          ativo: true
        },
        error: null
      }
    ];
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'cs_year_1', url: 'https://checkout.stripe.com/pay/cs_year_1' })
    });

    const { req, res } = createMocks({
      method: 'POST',
      headers: { authorization: 'Bearer token' },
      __testUser: { id: 'u1', role: 'admin', office_id: 'office-1' },
      body: { plan: 'profissional', billing_cycle: 'yearly', office_id: 'office-spoof' }
    });
    await checkoutHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const params = new URLSearchParams(global.fetch.mock.calls[0][1].body);
    expect(params.get('line_items[0][price_data][unit_amount]')).toBe('49999');
    expect(params.get('line_items[0][price_data][recurring][interval]')).toBe('year');
    expect(params.get('metadata[billing_cycle]')).toBe('yearly');
    expect(params.get('client_reference_id')).toBe('office-1');
    expect(params.get('metadata[office_id]')).toBe('office-1');
  });
});

describe('LandingPage e modais responsivos', () => {
  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      json: async () => ({
        content: {
          planos: [
            { tipo: 'trial', nome: 'Trial', precoMensal: 0, precoAnual: 0, textoBotao: 'Testar' },
            {
              tipo: 'basico',
              nome: 'Básico',
              precoMensal: 0,
              precoAnual: 0,
              precoReferenciaMensal: 24.99,
              precoReferenciaAnual: 249.99,
              seloPromocional: 'Grátis na fase de testes',
              tagDestaque: '',
              textoBotao: 'Entrar no Beta grátis',
              funcionalidades: ['clientes', 'processos']
            },
            { tipo: 'profissional', nome: 'Profissional', precoMensal: 49.99, precoAnual: 499.99, textoBotao: 'Assinar' },
            { tipo: 'enterprise', nome: 'Enterprise', precoMensal: 74.99, precoAnual: 749.99, textoBotao: 'Assinar' }
          ]
        }
      })
    }));
  });

  test('renderiza preço dinâmico do banco nos cards e no modal de contratação', async () => {
    render(<LandingPage />);

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/admin/landing-content'));
    await screen.findByText('Grátis na fase de testes');
    expect(screen.queryByText('Trial')).not.toBeInTheDocument();
    expect(screen.getAllByText('Gestão de Clientes').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Gestão de Processos').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/de R\$ 249,99\/ano/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByText('Entrar no Beta grátis')[0]);
    expect(await screen.findByText(/Cadastro gratuito do Beta Aberto/)).toBeInTheDocument();
    expect(screen.queryByText(/Dados de Faturamento e Cartão de Crédito/)).not.toBeInTheDocument();
  });

  test('não bloqueia o Básico gratuito e usa paleta sóbria no blocker', () => {
    const { container } = render(
      <TrialExpiredBlocker office={{ id: 'o1', name: 'Escritório Beta', plan: 'basico', status: 'suspended' }} profile={{ role: 'admin' }} />
    );
    expect(container).toBeEmptyDOMElement();

    const blockerSource = fs.readFileSync('components/TrialExpiredBlocker.js', 'utf8');
    const subscriptionSource = fs.readFileSync('components/SubscriptionModal.js', 'utf8');
    expect(blockerSource).not.toMatch(/(?:bg|text|border|from|via|to|ring|shadow)-(?:amber|yellow|purple|green|emerald|blue|cyan|indigo|pink|rose)/);
    expect(subscriptionSource).not.toMatch(/(?:bg|text|border|from|via|to|ring|shadow)-(?:amber|yellow|purple|green|emerald|blue|cyan|indigo|pink|rose)/);
  });

  test('layout mobile mantém grids responsivos nos modais', () => {
    const landingSource = fs.readFileSync('components/LandingPage.js', 'utf8');
    const adminSource = fs.readFileSync('components/AdminMasterPanel.js', 'utf8');

    expect(landingSource).toContain('p-2 sm:p-4');
    expect(landingSource).toContain('`grid grid-cols-2 ${modalPlanGridClass} gap-2`');
    expect(landingSource).toContain('md:grid-cols-3 max-w-6xl');
    expect(landingSource).toContain('[...Array(Math.max(1, pricingPlanos.length || 3)).keys()].map');
    expect(landingSource).toContain('whitespace-nowrap');
    expect(landingSource).not.toMatch(/(?:bg|text|border|from|via|to|ring|shadow)-(?:blue|purple|green|emerald|yellow|amber|pink|cyan|indigo|rose)/);
    expect(landingSource).not.toContain('nc-yellow');
    expect(landingSource).not.toContain('R$ 490/ano');
    expect(landingSource).not.toContain('R$ 990/ano');
    expect(landingSource).not.toContain('R$ 1.990/ano');
    expect(landingSource).not.toContain('R$ 49/mês');
    expect(landingSource).not.toContain('R$ 99/mês');
    expect(landingSource).not.toContain('R$ 199/mês');
    expect(landingSource).not.toContain('Começar 30 dias grátis');
    expect(adminSource).toContain('grid grid-cols-1 sm:grid-cols-2 gap-3');
    expect(adminSource).toContain('inputMode="decimal"');
    expect(adminSource).toContain('max-h-[92vh] overflow-y-auto');
  });
});
