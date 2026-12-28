const { createMocks } = require('node-mocks-http');

jest.mock('@/lib/auth', () => ({
  withAuth: (handler) => handler,
  supabaseAdmin: {
    from: jest.fn(),
    storage: { from: jest.fn() }
  }
}));

jest.mock('@/lib/logger', () => jest.fn());

const { supabaseAdmin } = require('@/lib/auth');
const messagesHandler = require('@/pages/api/office/messages').default;

const OFFICE_ID = 'off-0000-1111';
const MATRIZ_ID = '00000000-0000-0000-0000-000000000001';

// Builder thenable: cada método encadeável retorna o próprio builder;
// await builder resolve `result`; .single() também resolve `result`.
function chain(result) {
  const b = {};
  ['select', 'insert', 'update', 'eq', 'order', 'limit'].forEach((m) => {
    b[m] = jest.fn(() => b);
  });
  b.single = jest.fn(() => Promise.resolve(result));
  b.then = (resolve) => Promise.resolve(result).then(resolve);
  return b;
}

function reqRes(method, body = {}, user = {}) {
  const { req, res } = createMocks({ method, body });
  req.user = {
    id: 'user-1',
    name: 'Dra. Ana',
    email: 'ana@escritorio.test',
    role: 'advogado',
    office_id: OFFICE_ID,
    is_master: false,
    ...user
  };
  return { req, res };
}

describe('GET /api/office/messages', () => {
  beforeEach(() => jest.clearAllMocks());

  test('retorna apenas mensagens do próprio escritório (isolamento office_id)', async () => {
    const b = chain({ data: [
      { id: '1', remetente: 'escritorio', lida: true },
      { id: '2', remetente: 'admin', lida: false },
      { id: '3', remetente: 'admin', lida: false }
    ] });
    supabaseAdmin.from.mockReturnValue(b);

    const { req, res } = reqRes('GET');
    await messagesHandler(req, res);

    expect(supabaseAdmin.from).toHaveBeenCalledWith('mensagens_admin');
    expect(b.eq).toHaveBeenCalledWith('escritorio_id', OFFICE_ID);
    expect(res._getStatusCode()).toBe(200);
    const body = JSON.parse(res._getData());
    expect(body.mensagens).toHaveLength(3);
    expect(body.nao_lidas_admin).toBe(2);
  });

  test('bloqueia Admin Master', async () => {
    const { req, res } = reqRes('GET', {}, { is_master: true });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('bloqueia escritório matriz', async () => {
    const { req, res } = reqRes('GET', {}, { office_id: MATRIZ_ID });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('bloqueia estagiário (403) — canal restrito a admin e advogado', async () => {
    const { req, res } = reqRes('GET', {}, { role: 'estagiario' });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });
});

describe('POST /api/office/messages', () => {
  beforeEach(() => jest.clearAllMocks());

  test('insere mensagem com escritorio_id da sessão (ignora spoofing no body)', async () => {
    const b = chain({ data: { id: 'm-1' } });
    supabaseAdmin.from.mockReturnValue(b);

    const { req, res } = reqRes('POST', {
      mensagem: 'Preciso de ajuda com a tela de relatórios',
      escritorio_id: 'outro-office-hacker',
      remetente: 'admin'
    });
    await messagesHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const insertPayload = b.insert.mock.calls[0][0];
    expect(insertPayload.escritorio_id).toBe(OFFICE_ID);
    expect(insertPayload.remetente).toBe('escritorio');
    expect(insertPayload.lida).toBe(false);
  });

  test('grava identidade do remetente a partir da sessão (nunca do body)', async () => {
    const b = chain({ data: { id: 'm-2' } });
    supabaseAdmin.from.mockReturnValue(b);

    const { req, res } = reqRes('POST', {
      mensagem: 'Mensagem com tentativa de spoof de identidade',
      sender_name: 'Hacker Fake',
      sender_email: 'fake@evil.test',
      sender_user_id: 'outro-user'
    });
    await messagesHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const insertPayload = b.insert.mock.calls[0][0];
    expect(insertPayload.sender_user_id).toBe('user-1');
    expect(insertPayload.sender_name).toBe('Dra. Ana');
    expect(insertPayload.sender_email).toBe('ana@escritorio.test');
  });

  test('rejeita mensagem curta demais', async () => {
    const { req, res } = reqRes('POST', { mensagem: 'oi' });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('rejeita mensagem acima do limite', async () => {
    const { req, res } = reqRes('POST', { mensagem: 'x'.repeat(2001) });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('bloqueia POST do Admin Master', async () => {
    const { req, res } = reqRes('POST', { mensagem: 'teste de envio master' }, { is_master: true });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('bloqueia POST de estagiário (403)', async () => {
    const { req, res } = reqRes('POST', { mensagem: 'mensagem do estagiário' }, { role: 'estagiario' });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('aceita mensagem só com anexos (sem texto) e grava metadados', async () => {
    const b = chain({ data: { id: 'm-9', anexos: [] } });
    supabaseAdmin.from.mockReturnValue(b);

    const { req, res } = reqRes('POST', {
      mensagem: '',
      anexos: [
        { name: 'contrato.pdf', path: `support/${OFFICE_ID}/1700000000-ab12-contrato.pdf`, type: 'application/pdf', size: 1024 }
      ]
    });
    await messagesHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    const insertPayload = b.insert.mock.calls[0][0];
    expect(insertPayload.anexos).toHaveLength(1);
    expect(insertPayload.anexos[0].path).toContain(`support/${OFFICE_ID}/`);
  });

  test('rejeita anexo apontando para namespace de outro escritório', async () => {
    const { req, res } = reqRes('POST', {
      mensagem: 'mensagem com anexo inválido',
      anexos: [
        { name: 'roubado.pdf', path: 'support/outro-escritorio/x.pdf', type: 'application/pdf', size: 100 }
      ]
    });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('rejeita mais de 5 anexos', async () => {
    const anexos = Array.from({ length: 6 }, (_, i) => ({
      name: `f${i}.pdf`, path: `support/${OFFICE_ID}/f${i}.pdf`, type: 'application/pdf', size: 10
    }));
    const { req, res } = reqRes('POST', { mensagem: 'muitos anexos aqui', anexos });
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });
});

describe('PATCH /api/office/messages', () => {
  beforeEach(() => jest.clearAllMocks());

  test('marca como lidas somente respostas do admin do próprio escritório', async () => {
    const b = chain({ data: null, error: null });
    supabaseAdmin.from.mockReturnValue(b);

    const { req, res } = reqRes('PATCH');
    await messagesHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(b.eq).toHaveBeenCalledWith('escritorio_id', OFFICE_ID);
    expect(b.eq).toHaveBeenCalledWith('remetente', 'admin');
    expect(b.eq).toHaveBeenCalledWith('lida', false);
  });
});

describe('métodos não permitidos', () => {
  test('DELETE retorna 405', async () => {
    const { req, res } = reqRes('DELETE');
    await messagesHandler(req, res);
    expect(res._getStatusCode()).toBe(405);
  });
});
