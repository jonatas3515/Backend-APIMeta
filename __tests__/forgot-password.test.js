const GENERIC_MSG = 'Se este e-mail estiver cadastrado e ativo, você receberá um link para redefinir sua senha.';

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    setHeader(k, v) { this.headers[k] = v; }
  };
}

function loadHandler({ userRow = null, resetError = null } = {}) {
  jest.resetModules();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.test';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
  const maybeSingle = jest.fn(async () => ({ data: userRow, error: null }));
  const eqIsActive = jest.fn(() => ({ maybeSingle }));
  const eqEmail = jest.fn(() => ({ eq: eqIsActive }));
  const select = jest.fn(() => ({ eq: eqEmail }));
  const from = jest.fn(() => ({ select }));
  const resetPasswordForEmail = jest.fn(async () => ({ error: resetError }));

  jest.doMock('../lib/supabaseServer', () => ({
    supabaseServer: { from }
  }));
  jest.doMock('@supabase/supabase-js', () => ({
    createClient: jest.fn(() => ({ auth: { resetPasswordForEmail } }))
  }));
  jest.doMock('../lib/safeLogger', () => ({
    safeLog: jest.fn(),
    safeError: jest.fn()
  }));

  const handler = require('../pages/api/auth/forgot-password').default;
  return { handler, mocks: { from, maybeSingle, resetPasswordForEmail } };
}

function makeReq(body, ip = '1.2.3.4') {
  return {
    method: 'POST',
    body,
    headers: { 'x-forwarded-for': ip, host: 'app.nevesecosta.com.br', 'x-forwarded-proto': 'https' },
    socket: {}
  };
}

describe('POST /api/auth/forgot-password', () => {
  test('rejeita métodos que não são POST', async () => {
    const { handler } = loadHandler();
    const res = makeRes();
    await handler({ method: 'GET', headers: {}, socket: {} }, res);
    expect(res.statusCode).toBe(405);
  });

  test('rejeita e-mail malformado com 400', async () => {
    const { handler, mocks } = loadHandler();
    const res = makeRes();
    await handler(makeReq({ email: 'nao-e-email' }), res);
    expect(res.statusCode).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  test('e-mail desconhecido: mesma resposta genérica 200 e NÃO envia e-mail', async () => {
    const { handler, mocks } = loadHandler({ userRow: null });
    const res = makeRes();
    await handler(makeReq({ email: 'desconhecido@exemplo.com' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.message).toBe(GENERIC_MSG);
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  test('conta inativa/não ativa não recebe e-mail (gate is_active na query)', async () => {
    const { handler, mocks } = loadHandler({ userRow: null });
    const res = makeRes();
    await handler(makeReq({ email: 'inativo@exemplo.com' }), res);
    expect(res.statusCode).toBe(200);
    // A query filtra is_active = true — usuário inativo retorna null e não dispara e-mail
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  test('usuário ativo recebe e-mail oficial apontando para /auth/reset-password', async () => {
    const { handler, mocks } = loadHandler({ userRow: { id: 'u1', is_active: true } });
    const res = makeRes();
    await handler(makeReq({ email: 'Ativo@Exemplo.com' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.message).toBe(GENERIC_MSG);
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledTimes(1);
    const [emailArg, opts] = mocks.resetPasswordForEmail.mock.calls[0];
    expect(emailArg).toBe('ativo@exemplo.com');
    expect(opts.redirectTo).toMatch(/\/auth\/reset-password$/);
  });

  test('anti-enumeração: resposta idêntica para e-mail existente e inexistente', async () => {
    const known = loadHandler({ userRow: { id: 'u2', is_active: true } });
    const res1 = makeRes();
    await known.handler(makeReq({ email: 'existe@exemplo.com' }), res1);

    const unknown = loadHandler({ userRow: null });
    const res2 = makeRes();
    await unknown.handler(makeReq({ email: 'naoexiste@exemplo.com' }), res2);

    expect(res1.statusCode).toBe(res2.statusCode);
    expect(res1.body).toEqual(res2.body);
  });

  test('rate limit por e-mail: no máximo 3 envios por janela, sempre 200', async () => {
    const { handler, mocks } = loadHandler({ userRow: { id: 'u3', is_active: true } });
    const email = 'limite@exemplo.com';
    for (let i = 0; i < 6; i++) {
      const res = makeRes();
      await handler(makeReq({ email }), res);
      expect(res.statusCode).toBe(200);
      expect(res.body.message).toBe(GENERIC_MSG);
    }
    // lookups à tabela users e envios param no limite de 3
    expect(mocks.from).toHaveBeenCalledTimes(3);
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledTimes(3);
  });

  test('rate limit por IP: no máximo 10 requisições por janela', async () => {
    const { handler, mocks } = loadHandler({ userRow: null });
    for (let i = 0; i < 12; i++) {
      const res = makeRes();
      await handler(makeReq({ email: `u${i}@exemplo.com` }, '9.9.9.9'), res);
      expect(res.statusCode).toBe(200);
    }
    expect(mocks.from).toHaveBeenCalledTimes(10);
  });

  test('falha do provedor de e-mail não vaza erro (resposta continua genérica)', async () => {
    const { handler } = loadHandler({ userRow: { id: 'u4', is_active: true }, resetError: new Error('smtp down') });
    const res = makeRes();
    await handler(makeReq({ email: 'falha@exemplo.com' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.message).toBe(GENERIC_MSG);
  });
});
