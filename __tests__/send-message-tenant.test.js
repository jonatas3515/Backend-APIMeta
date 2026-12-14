const { createMocks } = require('node-mocks-http');

const MATRIX = '00000000-0000-0000-0000-000000000001';
const OFFICE_B = '11111111-1111-4111-8111-111111111111';

const mkChain = (result) => {
  const c = {
    select: jest.fn(() => c),
    eq: jest.fn(() => c),
    in: jest.fn(() => c),
    order: jest.fn(() => c),
    limit: jest.fn(() => c),
    insert: jest.fn(async () => result),
    update: jest.fn(() => c),
    single: jest.fn(async () => result),
    maybeSingle: jest.fn(async () => result),
    then: (res, rej) => Promise.resolve(result).then(res, rej)
  };
  return c;
};

const mockFrom = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ from: mockFrom }))
}));

jest.mock('@/lib/whatsapp', () => ({
  sendWhatsAppMessage: jest.fn().mockResolvedValue('wamid-1'),
  uploadMediaToWhatsApp: jest.fn().mockResolvedValue('media-1'),
  sendWhatsAppMediaMessage: jest.fn().mockResolvedValue('wamid-media-1')
}));

jest.mock('@/lib/officeWhatsAppChannels', () => ({
  MATRIX_OFFICE_ID: '00000000-0000-0000-0000-000000000001',
  resolveWhatsAppChannelCredentials: jest.fn(),
  isWhatsAppChannelConfigured: jest.fn()
}));

jest.mock('@/lib/audio', () => ({
  convertAudioToOgg: jest.fn().mockResolvedValue(null)
}));

jest.mock('@/lib/webhookLog', () => ({
  sanitizeError: jest.fn(() => 'err'),
  hashIdentifier: jest.fn(() => 'hash')
}));

jest.mock('@/lib/safeLogger', () => ({
  safeLog: jest.fn(),
  safeError: jest.fn()
}));

jest.mock('@/lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    if (req.__noAuth) return res.status(401).json({ error: 'Token não fornecido' });
    req.user = req.__testUser || { id: 'u1', role: 'admin', office_id: 'x' };
    return fn(req, res);
  }
}));

jest.mock('@/lib/logger', () => jest.fn());

const { sendWhatsAppMessage } = require('@/lib/whatsapp');
const { resolveWhatsAppChannelCredentials, isWhatsAppChannelConfigured } = require('@/lib/officeWhatsAppChannels');
const sendHandler = require('../pages/api/send-message').default;
const statusHandler = require('../pages/api/office/whatsapp-status').default;

const CONV = { client_phone: '73999998888', assigned_user_id: 'u1' };

function mkUser(over = {}) {
  return {
    id: 'u1',
    role: 'admin',
    office_id: MATRIX,
    is_master: false,
    office: { id: MATRIX, name: 'Neves & Costa', plan: 'enterprise', status: 'active' },
    ...over
  };
}

function mkReq(body, user, extra = {}) {
  const { req, res } = createMocks({ method: 'POST', body });
  if (user === null) req.__noAuth = true;
  else req.__testUser = user;
  Object.assign(req, extra);
  return { req, res };
}

describe('POST /api/send-message — isolamento multi-tenant e canal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // default: conversa encontrada + resolver ok (matriz)
    mockFrom.mockImplementation(() => mkChain({ data: CONV, error: null }));
    resolveWhatsAppChannelCredentials.mockResolvedValue({ ok: true, credentialSource: 'legacy_matrix_env', credentials: null });
  });

  test('anônimo retorna 401', async () => {
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'oi' }, null);
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(401);
  });

  test('usuário sem office_id na sessão retorna 403', async () => {
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'oi' }, mkUser({ office_id: null }));
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('conversa de outro escritório retorna 404 (isolamento)', async () => {
    mockFrom.mockImplementation(() => mkChain({ data: null, error: null }));
    const { req, res } = mkReq({ conversation_id: 'conv-outro-office', text: 'oi' }, mkUser());
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });

  test('estagiário sem atribuição recebe 403 com mensagem clara', async () => {
    mockFrom.mockImplementation(() => mkChain({ data: { ...CONV, assigned_user_id: 'u-outro' }, error: null }));
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'oi' },
      mkUser({ id: 'u-est', role: 'estagiario' }));
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(res._getJSONData().error).toBe('Você só pode enviar mensagens em conversas atribuídas a você.');
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });

  test('plano Básico recebe 403 WHATSAPP_PLAN_REQUIRED e nunca chama a Meta', async () => {
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'oi' },
      mkUser({ office_id: OFFICE_B, office: { id: OFFICE_B, name: 'Nascimento', plan: 'basico', status: 'active' } }));
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    const body = res._getJSONData();
    expect(body.code).toBe('WHATSAPP_PLAN_REQUIRED');
    expect(body.error).toContain('Profissional');
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    expect(resolveWhatsAppChannelCredentials).not.toHaveBeenCalled();
  });

  test('plano Profissional sem canal Meta retorna 422 WHATSAPP_NOT_CONFIGURED', async () => {
    resolveWhatsAppChannelCredentials.mockResolvedValue({ ok: false, code: 'WHATSAPP_NOT_CONFIGURED' });
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'oi' },
      mkUser({ office_id: OFFICE_B, office: { id: OFFICE_B, name: 'Nascimento', plan: 'profissional', status: 'active' } }));
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(422);
    const body = res._getJSONData();
    expect(body.code).toBe('WHATSAPP_NOT_CONFIGURED');
    expect(body.error).toContain('Configurações');
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });

  test('matriz legacy_matrix_env envia com credenciais vazias (envs legadas)', async () => {
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'Olá cliente' }, mkUser());
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData().success).toBe(true);
    expect(sendWhatsAppMessage).toHaveBeenCalledWith('73999998888', 'Olá cliente', {});
  });

  test('escritório com canal cifrado envia com as credenciais dele, nunca as da matriz', async () => {
    const creds = { phoneNumberId: '555000111', accessToken: 'token-escritorio-b' };
    resolveWhatsAppChannelCredentials.mockResolvedValue({ ok: true, credentialSource: 'encrypted_channel', credentials: creds });
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'Olá cliente' },
      mkUser({ office_id: OFFICE_B, office: { id: OFFICE_B, name: 'Nascimento', plan: 'profissional', status: 'active' } }));
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(sendWhatsAppMessage).toHaveBeenCalledWith('73999998888', 'Olá cliente', creds);
    const calledCreds = sendWhatsAppMessage.mock.calls[0][2];
    expect(calledCreds.accessToken).toBe('token-escritorio-b');
    expect(calledCreds.phoneNumberId).toBe('555000111');
  });

  test('resolver chamado com o office_id da sessão (nunca do body)', async () => {
    const { req, res } = mkReq({ conversation_id: 'c1', text: 'oi', office_id: 'spoof' }, mkUser());
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(resolveWhatsAppChannelCredentials).toHaveBeenCalledWith({ officeId: MATRIX });
  });
});

describe('GET /api/office/whatsapp-status — checagem leve', () => {
  beforeEach(() => jest.clearAllMocks());

  test('plano Básico retorna whatsapp_plan false sem consultar canal', async () => {
    const { req, res } = createMocks({ method: 'GET' });
    req.__testUser = mkUser({ office_id: OFFICE_B, office: { id: OFFICE_B, plan: 'basico', status: 'active' } });
    await statusHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    const body = res._getJSONData();
    expect(body.whatsapp_plan).toBe(false);
    expect(body.can_send).toBe(false);
    expect(isWhatsAppChannelConfigured).not.toHaveBeenCalled();
  });

  test('profissional sem Meta conectada retorna channel_configured false', async () => {
    isWhatsAppChannelConfigured.mockResolvedValue(false);
    const { req, res } = createMocks({ method: 'GET' });
    req.__testUser = mkUser({ office_id: OFFICE_B, office: { id: OFFICE_B, plan: 'profissional', status: 'active' } });
    await statusHandler(req, res);
    const body = res._getJSONData();
    expect(body.whatsapp_plan).toBe(true);
    expect(body.channel_configured).toBe(false);
    expect(body.can_send).toBe(false);
  });

  test('matriz com canal configurado retorna can_send true', async () => {
    isWhatsAppChannelConfigured.mockResolvedValue(true);
    const { req, res } = createMocks({ method: 'GET' });
    req.__testUser = mkUser();
    await statusHandler(req, res);
    const body = res._getJSONData();
    expect(body.whatsapp_plan).toBe(true);
    expect(body.channel_configured).toBe(true);
    expect(body.can_send).toBe(true);
  });
});
