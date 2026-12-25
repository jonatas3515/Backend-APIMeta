// Gate de reCAPTCHA no login: o endpoint deve verificar o token ANTES de
// chamar o Supabase Auth, bloqueando credential stuffing via formulário.

const mockVerifyRecaptcha = jest.fn();
const mockSignInWithPassword = jest.fn();
const mockSingle = jest.fn();
const mockUpdateEq = jest.fn();

jest.mock('@/lib/recaptcha', () => ({
  verifyRecaptcha: (...args) => mockVerifyRecaptcha(...args)
}));

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { signInWithPassword: (...args) => mockSignInWithPassword(...args) },
    from: () => ({
      select: () => ({ eq: () => ({ single: mockSingle }) }),
      update: () => ({ eq: mockUpdateEq })
    })
  })
}));

const handler = require('../pages/api/auth/login').default;

function mockReq(body = {}) {
  return {
    method: 'POST',
    body: { email: 'adv@ex.com', password: 'senha123', recaptcha_token: 'tok', ...body },
    headers: {},
    socket: {}
  };
}

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockVerifyRecaptcha.mockResolvedValue({ ok: true });
  mockSignInWithPassword.mockResolvedValue({
    data: {
      user: { id: 'auth-1' },
      session: { access_token: 'at', refresh_token: 'rt', expires_at: 123 }
    },
    error: null
  });
  mockSingle.mockResolvedValue({
    data: { id: 'u1', name: 'Adv', email: 'adv@ex.com', role: 'advogado', is_active: true, auth_user_id: 'auth-1' },
    error: null
  });
  mockUpdateEq.mockResolvedValue({ error: null });
});

describe('/api/auth/login — reCAPTCHA gate', () => {
  test('reCAPTCHA reprovado → bloqueia antes de chamar o Supabase Auth', async () => {
    mockVerifyRecaptcha.mockResolvedValue({ ok: false, status: 403, error: 'Verificação falhou' });
    const res = mockRes();
    await handler(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Verificação falhou' });
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
  });

  test('token ausente → verifyRecaptcha rejeita e login não prossegue', async () => {
    mockVerifyRecaptcha.mockResolvedValue({ ok: false, status: 400, error: 'Verificação de segurança obrigatória. Recarregue a página e tente novamente.' });
    const res = mockRes();
    await handler(mockReq({ recaptcha_token: undefined }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
  });

  test('token válido + credenciais válidas → 200 com tokens de sessão', async () => {
    const res = mockRes();
    await handler(mockReq(), res);
    expect(mockVerifyRecaptcha).toHaveBeenCalledWith('tok', 'login', expect.anything());
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].token).toBe('at');
    expect(res.json.mock.calls[0][0].refreshToken).toBe('rt');
  });

  test('token válido + credenciais inválidas → 401 genérico', async () => {
    mockSignInWithPassword.mockResolvedValue({ data: {}, error: { message: 'invalid' } });
    const res = mockRes();
    await handler(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
