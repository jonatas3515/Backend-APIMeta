const { createMocks } = require('node-mocks-http');

jest.mock('../lib/officeWhatsAppChannels', () => ({
  readMaskedOfficeWhatsAppChannelByPhoneNumberId: jest.fn()
}));

jest.mock('@vercel/functions', () => ({
  waitUntil: jest.fn()
}));

const {
  readMaskedOfficeWhatsAppChannelByPhoneNumberId
} = require('../lib/officeWhatsAppChannels');
const {
  extractWebhookPhoneNumberId,
  observeWebhookTenantResolution,
  resolveTenantFromWebhookValue,
  TENANT_SHADOW_RESULTS
} = require('../lib/tenantResolver');
const { waitUntil } = require('@vercel/functions');
const webhookHandler = require('../pages/api/webhook').default;

const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';
const OTHER_OFFICE_ID = '11111111-1111-1111-1111-111111111111';
const PHONE_NUMBER_ID = '123456789012';

function webhookValue(phoneNumberId = PHONE_NUMBER_ID) {
  return {
    metadata: {
      display_phone_number: '5511999999999',
      phone_number_id: phoneNumberId
    }
  };
}

function channelRow(officeId = MATRIX_OFFICE_ID) {
  return {
    office_id: officeId,
    channel_key: 'primary',
    provider: 'meta_whatsapp',
    credential_source: 'legacy_matrix_env',
    status: 'active'
  };
}

function webhookPayload(phoneNumberId = PHONE_NUMBER_ID) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'waba-synthetic',
      changes: [{
        field: 'messages',
        value: webhookValue(phoneNumberId)
      }]
    }]
  };
}

describe('Tenant Resolver shadow mode', () => {
  const originalAppSecret = process.env.WHATSAPP_APP_SECRET;
  const originalMetaAppSecret = process.env.META_APP_SECRET;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.WHATSAPP_APP_SECRET;
    delete process.env.META_APP_SECRET;
  });

  afterAll(() => {
    if (originalAppSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = originalAppSecret;
    if (originalMetaAppSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = originalMetaAppSecret;
  });

  test('extrai somente phone_number_id numérico do metadata da Meta', () => {
    expect(extractWebhookPhoneNumberId(webhookValue())).toBe(PHONE_NUMBER_ID);
    expect(extractWebhookPhoneNumberId(webhookValue('MOCK-PHONE-ID-FOR-TESTING'))).toBeNull();
    expect(extractWebhookPhoneNumberId({})).toBeNull();
  });

  test('resolve match quando o canal ativo pertence ao escritório padrão', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(MATRIX_OFFICE_ID));

    const resolution = await resolveTenantFromWebhookValue(webhookValue());

    expect(readMaskedOfficeWhatsAppChannelByPhoneNumberId).toHaveBeenCalledWith(PHONE_NUMBER_ID);
    expect(resolution.result).toBe(TENANT_SHADOW_RESULTS.MATCH);
    expect(resolution.channelKey).toBe('primary');
    expect(resolution.credentialSource).toBe('legacy_matrix_env');
    expect(resolution.phoneNumberIdHash).toBeTruthy();
    expect(resolution.resolvedOfficeHash).toBeTruthy();
    expect(JSON.stringify(resolution)).not.toContain(PHONE_NUMBER_ID);
    expect(JSON.stringify(resolution)).not.toContain(MATRIX_OFFICE_ID);
  });

  test('resolve mismatch quando o canal pertence a outro escritório', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(OTHER_OFFICE_ID));

    const resolution = await resolveTenantFromWebhookValue(webhookValue());

    expect(resolution.result).toBe(TENANT_SHADOW_RESULTS.MISMATCH);
    expect(resolution.resolvedOfficeHash).not.toBe(resolution.defaultOfficeHash);
  });

  test('resolve unknown_channel quando não há canal ativo para o phone_number_id', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(null);

    const resolution = await resolveTenantFromWebhookValue(webhookValue());

    expect(resolution.result).toBe(TENANT_SHADOW_RESULTS.UNKNOWN_CHANNEL);
  });

  test('resolve lookup_error sem expor mensagem, token ou identificadores completos', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockRejectedValue(
      Object.assign(new Error(`database failed bearer token-secret ${PHONE_NUMBER_ID}`), { code: 'PGRST000' })
    );

    const resolution = await resolveTenantFromWebhookValue(webhookValue());
    const serialized = JSON.stringify(resolution);

    expect(resolution.result).toBe(TENANT_SHADOW_RESULTS.LOOKUP_ERROR);
    expect(resolution.errorCode).toBe('PGRST000');
    expect(resolution.errorMessage).toBeUndefined();
    expect(serialized).not.toContain('token-secret');
    expect(serialized).not.toContain(PHONE_NUMBER_ID);
    expect(serialized).not.toContain('bearer');
  });

  test('observação registra resultado sanitizado sem vazar phone_number_id nem office_id', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(MATRIX_OFFICE_ID));
    const log = jest.fn();
    log.warn = jest.fn();

    await observeWebhookTenantResolution(webhookValue(), log);

    expect(log).toHaveBeenCalledWith('tenant_shadow_resolution', expect.objectContaining({
      result: TENANT_SHADOW_RESULTS.MATCH
    }));
    const serialized = JSON.stringify(log.mock.calls);
    expect(serialized).not.toContain(PHONE_NUMBER_ID);
    expect(serialized).not.toContain(MATRIX_OFFICE_ID);
    expect(serialized).not.toContain('5511999999999');
  });

  test('webhook responde normalmente mesmo quando a consulta shadow falha', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockRejectedValue(new Error('database unavailable'));
    const { req, res } = createMocks({
      method: 'POST',
      body: webhookPayload()
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toEqual({ success: true, processed: false });
    expect(waitUntil).toHaveBeenCalledTimes(1);

    await waitUntil.mock.calls[0][0];

    const shadowLog = console.warn.mock.calls
      .flat()
      .map(String)
      .find(line => line.includes('tenant_shadow_resolution'));
    expect(shadowLog).toBeTruthy();
    expect(JSON.parse(shadowLog).result).toBe(TENANT_SHADOW_RESULTS.LOOKUP_ERROR);
    expect(shadowLog).not.toContain(PHONE_NUMBER_ID);
  });

  test('assinatura inválida continua rejeitada antes de qualquer lookup shadow', async () => {
    process.env.WHATSAPP_APP_SECRET = 'test-app-secret';
    const body = webhookPayload();
    const { req, res } = createMocks({
      method: 'POST',
      headers: {
        'x-hub-signature-256': `sha256=${'0'.repeat(64)}`
      },
      body
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(401);
    expect(readMaskedOfficeWhatsAppChannelByPhoneNumberId).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });
});
