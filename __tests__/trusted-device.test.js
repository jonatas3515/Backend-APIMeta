// Dispositivos confiáveis — check-device valida hash+expiração;
// trust-device exige sessão AAL2 para impedir bypass de MFA por sessão roubada.

const mockVerifyAuth = jest.fn();
const mockSelect = jest.fn();
const mockMaybeSingle = jest.fn();
const mockUpdate = jest.fn();
const mockUpsert = jest.fn();
const mockDelete = jest.fn();

const buildJwt = (payload) =>
  'h.' + Buffer.from(JSON.stringify(payload)).toString('base64') + '.s';

jest.mock('../lib/auth', () => ({
  verifyAuthAndGetUser: (...args) => mockVerifyAuth(...args),
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            gt: () => ({ maybeSingle: mockMaybeSingle })
          })
        })
      }),
      update: () => ({ eq: mockUpdate }),
      upsert: mockUpsert,
      delete: () => ({
        eq: () => ({ lt: jest.fn().mockResolvedValue({ error: null }) })
      })
    })
  }
}));

const checkDevice = require('../pages/api/auth/check-device').default;
const trustDevice = require('../pages/api/auth/trust-device').default;

function mockReq(body = {}, headers = {}) {
  return {
    method: 'POST',
    body,
    headers: { authorization: 'Bearer ' + buildJwt({ aal: 'aal2' }), 'user-agent': 'test-agent', ...headers }
  };
}

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const AUTH_OK = { authUser: { id: 'auth-1' }, profile: { id: 'u1' } };

beforeEach(() => {
  jest.clearAllMocks();
  mockVerifyAuth.mockResolvedValue(AUTH_OK);
  mockMaybeSingle.mockResolvedValue({ data: null, error: null });
  mockUpdate.mockResolvedValue({ error: null });
  mockUpsert.mockResolvedValue({ error: null });
});

describe('/api/auth/check-device', () => {
  test('token válido + não expirado → trusted:true e atualiza last_used_at', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { id: 'd1', expires_at: '2099-01-01' }, error: null });
    const res = mockRes();
    await checkDevice(mockReq({ device_token: 'x'.repeat(64) }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ trusted: true });
    expect(mockUpdate).toHaveBeenCalledWith('id', 'd1');
  });

  test('token desconhecido → trusted:false (sem erro)', async () => {
    const res = mockRes();
    await checkDevice(mockReq({ device_token: 'x'.repeat(64) }), res);
    expect(res.json).toHaveBeenCalledWith({ trusted: false });
  });

  test('token ausente/curto → trusted:false sem consultar banco', async () => {
    const res = mockRes();
    await checkDevice(mockReq({ device_token: 'abc' }), res);
    expect(res.json).toHaveBeenCalledWith({ trusted: false });
    expect(mockMaybeSingle).not.toHaveBeenCalled();
  });

  test('não autenticado → 401', async () => {
    mockVerifyAuth.mockRejectedValue(new Error('Token inválido ou expirado'));
    const res = mockRes();
    await checkDevice(mockReq({ device_token: 'x'.repeat(64) }), res);
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe('/api/auth/trust-device', () => {
  test('sessão aal2 registra dispositivo com hash (nunca o token cru)', async () => {
    const res = mockRes();
    await trustDevice(mockReq({ device_token: 'y'.repeat(64) }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    const upsertArg = mockUpsert.mock.calls[0][0];
    expect(upsertArg.auth_user_id).toBe('auth-1');
    expect(upsertArg.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(upsertArg.token_hash).not.toBe('y'.repeat(64));
  });

  test('sessão aal1 (só senha) é rejeitada — sem bypass de MFA', async () => {
    const req = mockReq({ device_token: 'y'.repeat(64) }, {
      authorization: 'Bearer ' + buildJwt({ aal: 'aal1' })
    });
    const res = mockRes();
    await trustDevice(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  test('token inválido → 400', async () => {
    const res = mockRes();
    await trustDevice(mockReq({ device_token: 'curto' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
