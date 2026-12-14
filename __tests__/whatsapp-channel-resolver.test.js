const MATRIX = '00000000-0000-0000-0000-000000000001';
const OFFICE_B = '11111111-1111-4111-8111-111111111111';
const VALID_KEY = 'a1'.repeat(32);

const mkChain = (result) => {
  const c = {
    select: jest.fn(() => c),
    eq: jest.fn(() => c),
    maybeSingle: jest.fn(async () => result),
    then: (res, rej) => Promise.resolve(result).then(res, rej)
  };
  return c;
};

const mockFrom = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (...args) => mockFrom(...args) }
}));

const {
  resolveWhatsAppChannelCredentials,
  isWhatsAppChannelConfigured,
  encryptWhatsAppChannelSecret,
  MATRIX_OFFICE_ID
} = require('../lib/officeWhatsAppChannels');

const originalKey = process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY;

describe('resolveWhatsAppChannelCredentials — fail-closed por escritório', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY = VALID_KEY;
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY;
    else process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY = originalKey;
  });

  test('sem officeId retorna NOT_CONFIGURED', async () => {
    const r = await resolveWhatsAppChannelCredentials({ officeId: null });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('WHATSAPP_NOT_CONFIGURED');
  });

  test('escritório não-matriz sem canal ativo retorna NOT_CONFIGURED', async () => {
    mockFrom.mockImplementation(() => mkChain({ data: null, error: null }));
    const r = await resolveWhatsAppChannelCredentials({ officeId: OFFICE_B });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('WHATSAPP_NOT_CONFIGURED');
    expect(r.credentials).toBeUndefined();
  });

  test('canal legacy_matrix_env fora da matriz é rejeitado (fail-closed)', async () => {
    mockFrom.mockImplementation(() => mkChain({
      data: { office_id: OFFICE_B, credential_source: 'legacy_matrix_env', status: 'active', phone_number_id: '123' },
      error: null
    }));
    const r = await resolveWhatsAppChannelCredentials({ officeId: OFFICE_B });
    expect(r.ok).toBe(false);
  });

  test('canal cifrado decifra token em memória e retorna credenciais do escritório', async () => {
    const enc = encryptWhatsAppChannelSecret('token-secreto-escritorio-b');
    mockFrom.mockImplementation(() => mkChain({
      data: {
        office_id: OFFICE_B,
        credential_source: 'encrypted_channel',
        status: 'active',
        phone_number_id: '555000111',
        access_token_encrypted: enc
      },
      error: null
    }));
    const r = await resolveWhatsAppChannelCredentials({ officeId: OFFICE_B });
    expect(r.ok).toBe(true);
    expect(r.credentials.phoneNumberId).toBe('555000111');
    expect(r.credentials.accessToken).toBe('token-secreto-escritorio-b');
  });

  test('canal cifrado sem access_token retorna NOT_CONFIGURED', async () => {
    mockFrom.mockImplementation(() => mkChain({
      data: {
        office_id: OFFICE_B,
        credential_source: 'encrypted_channel',
        status: 'active',
        phone_number_id: '555000111',
        access_token_encrypted: null
      },
      error: null
    }));
    const r = await resolveWhatsAppChannelCredentials({ officeId: OFFICE_B });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('WHATSAPP_NOT_CONFIGURED');
  });

  test('matriz sem linha usa envs legadas (credentials null)', async () => {
    mockFrom.mockImplementation(() => mkChain({ data: null, error: null }));
    const r = await resolveWhatsAppChannelCredentials({ officeId: MATRIX });
    expect(r.ok).toBe(true);
    expect(r.credentialSource).toBe('legacy_matrix_env');
    expect(r.credentials).toBeNull();
  });

  test('matriz com linha legacy_matrix_env usa envs legadas', async () => {
    mockFrom.mockImplementation(() => mkChain({
      data: { office_id: MATRIX, credential_source: 'legacy_matrix_env', status: 'active' },
      error: null
    }));
    const r = await resolveWhatsAppChannelCredentials({ officeId: MATRIX_OFFICE_ID });
    expect(r.ok).toBe(true);
    expect(r.credentials).toBeNull();
  });
});

describe('isWhatsAppChannelConfigured — checagem leve', () => {
  beforeEach(() => jest.clearAllMocks());

  test('matriz sempre configurada (envs legadas), sem consulta', async () => {
    const r = await isWhatsAppChannelConfigured({ officeId: MATRIX });
    expect(r).toBe(true);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  test('não-matriz sem canal retorna false', async () => {
    mockFrom.mockImplementation(() => mkChain({ data: null, error: null }));
    expect(await isWhatsAppChannelConfigured({ officeId: OFFICE_B })).toBe(false);
  });

  test('não-matriz com canal completo retorna true', async () => {
    mockFrom.mockImplementation(() => mkChain({
      data: { id: 'ch1', phone_number_id: '999', access_token_encrypted: 'aabb:ccdd:ee', status: 'active' },
      error: null
    }));
    expect(await isWhatsAppChannelConfigured({ officeId: OFFICE_B })).toBe(true);
  });
});
