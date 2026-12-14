const { createMocks } = require('node-mocks-http');

jest.mock('@/lib/auth', () => ({
  withAuth: (handler) => handler,
  supabaseAdmin: {
    from: jest.fn()
  }
}));

jest.mock('@/lib/logger', () => jest.fn());

const { supabaseAdmin } = require('@/lib/auth');
const clientsHandler = require('@/pages/api/clients').default;
// withAuth real para provar o gate 401 (a rota é exportada embrulhada nele)
const { withAuth: realWithAuth } = jest.requireActual('@/lib/auth');

const OFFICE_A = 'office-aaaa-0001';
const OFFICE_B = 'office-bbbb-0002';

// Builder thenable: métodos encadeáveis retornam o próprio builder;
// await builder resolve `result`; .single() também resolve `result`.
function chain(result) {
  const b = {};
  ['select', 'insert', 'update', 'eq', 'order', 'limit', 'maybeSingle'].forEach((m) => {
    b[m] = jest.fn(() => b);
  });
  b.single = jest.fn(() => Promise.resolve(result));
  b.then = (resolve) => Promise.resolve(result).then(resolve);
  return b;
}

// Fila de builders por chamada a .from('conversations'); audit_logs usa builder genérico.
function mockFrom(convBuilders) {
  const auditBuilder = chain({ data: {} });
  supabaseAdmin.from.mockImplementation((table) => {
    if (table === 'audit_logs') return auditBuilder;
    return convBuilders.shift() || chain({ data: [] });
  });
  return auditBuilder;
}

const VALID_BODY = {
  client_name: 'Maria Teste',
  client_phone: '(73) 99934-8552',
  person_type: 'fisica',
  document_number: '123.456.789-00',
  email: 'maria@teste.com',
  birth_or_foundation_date: '1990-05-10',
  municipality: 'Ilhéus',
  state: 'BA'
};

function reqRes(body = VALID_BODY, user = {}) {
  const { req, res } = createMocks({ method: 'POST', body });
  req.user = {
    id: 'user-1',
    name: 'Dr. Bruno',
    email: 'bruno@escritorio.test',
    role: 'advogado',
    office_id: OFFICE_A,
    is_master: false,
    ...user
  };
  return { req, res };
}

describe('POST /api/clients — autenticação', () => {
  test('anônimo retorna 401 (withAuth real, sem token)', async () => {
    const guarded = realWithAuth(clientsHandler, { minRole: 'estagiario' });
    const { req, res } = createMocks({ method: 'POST', body: VALID_BODY, headers: {} });
    await guarded(req, res);
    expect(res._getStatusCode()).toBe(401);
  });
});

describe('POST /api/clients — criação', () => {
  beforeEach(() => jest.clearAllMocks());

  test('cria cliente com office_id da sessão e ignora spoofing no body', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-1', office_id: OFFICE_A } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes({ ...VALID_BODY, office_id: 'outro-office-hacker' });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const payload = insertB.insert.mock.calls[0][0];
    expect(payload.office_id).toBe(OFFICE_A);
    expect(payload.client_name).toBe('Maria Teste');
    expect(payload.status).toBe('open');
    expect(payload.mode).toBe('human');
    expect(payload.unread).toBe(false);
  });

  test('normaliza o telefone com o normalizador oficial (sem coluna phone)', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-2' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes({ ...VALID_BODY, client_phone: '55 73 99934-8552' });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const payload = insertB.insert.mock.calls[0][0];
    expect(payload.client_phone_normalized).toBe('7399348552');
    expect(payload.client_phone).toBe('5573999348552');
    expect(payload).not.toHaveProperty('phone');
  });

  test('duplicidade no mesmo escritório retorna 409 amigável', async () => {
    const dupCheck = chain({ data: [{ id: 'conv-existente' }] });
    mockFrom([dupCheck]);

    const { req, res } = reqRes();
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(409);
    const body = JSON.parse(res._getData());
    expect(body.error).toContain('Já existe um cliente');
    expect(body.error).not.toContain('PGRST');
    expect(body.error).not.toContain('23505');
  });

  test('mesmo telefone em escritório diferente é permitido (201)', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-3', office_id: OFFICE_B } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes(VALID_BODY, { office_id: OFFICE_B });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    // A checagem de duplicidade é escopada ao escritório da sessão
    expect(dupCheck.eq).toHaveBeenCalledWith('office_id', OFFICE_B);
    expect(insertB.insert.mock.calls[0][0].office_id).toBe(OFFICE_B);
  });

  test('erro 23505 na corrida também vira 409 amigável', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: null, error: { code: '23505', message: 'duplicate key' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes();
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(409);
    expect(JSON.parse(res._getData()).error).toContain('Já existe um cliente');
  });

  test('grava audit_logs sem PII sensível', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-4' } });
    const auditB = mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes();
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const auditPayload = auditB.insert.mock.calls[0][0];
    expect(auditPayload.action).toBe('client_create');
    expect(auditPayload.entity_type).toBe('conversations');
    expect(auditPayload.user_id).toBe('user-1');
    const details = JSON.stringify(auditPayload.details || {});
    expect(details).not.toContain('Maria Teste');
    expect(details).not.toContain('99934');
    expect(details).not.toContain('maria@teste.com');
  });
});

describe('POST /api/clients — validação', () => {
  beforeEach(() => jest.clearAllMocks());

  test.each([
    ['sem client_name', { ...VALID_BODY, client_name: '' }],
    ['sem client_phone', { ...VALID_BODY, client_phone: '' }],
    ['telefone curto demais', { ...VALID_BODY, client_phone: '123' }],
    ['e-mail inválido', { ...VALID_BODY, email: 'nao-e-email' }],
    ['data inválida', { ...VALID_BODY, birth_or_foundation_date: 'data-lixo' }]
  ])('%s retorna 400', async (_label, body) => {
    mockFrom([]);
    const { req, res } = reqRes(body);
    await clientsHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('person_type inválido cai para fisica (nunca valor arbitrário)', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-5' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes({ ...VALID_BODY, person_type: 'alien' });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    expect(insertB.insert.mock.calls[0][0].person_type).toBe('fisica');
  });

  test('usuário sem office_id na sessão retorna 403', async () => {
    const { req, res } = reqRes(VALID_BODY, { office_id: null });
    await clientsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('GET retorna 405', async () => {
    const { req, res } = createMocks({ method: 'GET' });
    req.user = { id: 'u', role: 'admin', office_id: OFFICE_A };
    await clientsHandler(req, res);
    expect(res._getStatusCode()).toBe(405);
  });
});

describe('POST /api/clients — município/UF', () => {
  beforeEach(() => jest.clearAllMocks());

  test('"Itamaraju/BA" no campo município é separado sem duplicar UF', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-m1' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes({ ...VALID_BODY, municipality: 'Itamaraju/BA', state: 'BA' });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const payload = insertB.insert.mock.calls[0][0];
    expect(payload.municipality).toBe('Itamaraju');
    expect(payload.state).toBe('BA');
  });

  test('"Ilhéus - BA" extrai UF do município quando state não vem', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-m2' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes({ ...VALID_BODY, municipality: 'Ilhéus - BA', state: '' });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const payload = insertB.insert.mock.calls[0][0];
    expect(payload.municipality).toBe('Ilhéus');
    expect(payload.state).toBe('BA');
  });

  test('state explícito vence a UF embutida no município', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-m3' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes({ ...VALID_BODY, municipality: 'São Paulo/SP', state: 'MG' });
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const payload = insertB.insert.mock.calls[0][0];
    expect(payload.municipality).toBe('São Paulo');
    expect(payload.state).toBe('MG');
  });

  test('sem state nem UF no município, usa UF do escritório da sessão', async () => {
    const dupCheck = chain({ data: [] });
    const insertB = chain({ data: { id: 'conv-m4' } });
    mockFrom([dupCheck, insertB]);

    const { req, res } = reqRes(
      { ...VALID_BODY, municipality: 'Porto Alegre', state: '' },
      { office: { id: OFFICE_A, name: 'Sul Advogados', address_state: 'RS' } }
    );
    await clientsHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const payload = insertB.insert.mock.calls[0][0];
    expect(payload.municipality).toBe('Porto Alegre');
    expect(payload.state).toBe('RS');
  });
});

describe('ClientsList — contratos de fonte', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'ClientsList.js'), 'utf8');

  test('handleCreateClient chama /api/clients via apiJson', () => {
    expect(src).toContain("apiJson('/api/clients'");
    expect(src).not.toContain(".from('conversations')\n        .insert");
    expect(src).not.toContain("'00000000-0000-0000-0000-000000000001'");
    expect(src).not.toContain('phone: canonicalPhone');
  });

  test('erros exibidos inline (sem alert() nativo)', () => {
    expect(src).not.toContain('alert(');
    expect(src).toContain('newClientError');
    expect(src).toContain('role="alert"');
  });
});
