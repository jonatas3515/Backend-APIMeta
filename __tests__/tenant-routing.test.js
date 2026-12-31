const { createMocks } = require('node-mocks-http');

jest.mock('@supabase/supabase-js', () => {
  const state = {
    calls: [],
    resultHandler: null
  };

  function makeQuery(table) {
    const q = {
      table,
      filters: [],
      selectArgs: [],
      insertPayload: null,
      updatePayload: null,
      operation: null
    };
    const chain = (name) => (...args) => {
      state.calls.push({ table, type: name, args });
      if (name === 'eq' || name === 'in' || name === 'ilike' || name === 'neq') q.filters.push([name, ...args]);
      if (name === 'select') q.selectArgs.push(args[0]);
      if (name === 'insert') { q.operation = 'insert'; q.insertPayload = args[0]; }
      if (name === 'update') { q.operation = 'update'; q.updatePayload = args[0]; }
      if (name === 'single' || name === 'maybeSingle') q.single = true;
      return q;
    };
    ['select', 'eq', 'neq', 'in', 'ilike', 'gte', 'order', 'limit', 'insert', 'update', 'single', 'maybeSingle', 'delete', 'is'].forEach((name) => {
      q[name] = chain(name);
    });
    q.then = (resolve, reject) => {
      const result = typeof state.resultHandler === 'function'
        ? state.resultHandler(q)
        : { data: null, error: null };
      return Promise.resolve(result || { data: null, error: null }).then(resolve, reject);
    };
    q.catch = (reject) => q.then(undefined, reject);
    return q;
  }

  return {
    createClient: jest.fn(() => ({
      from: jest.fn((table) => makeQuery(table)),
      rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
      auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: null }) },
      storage: { from: jest.fn(() => ({})) }
    })),
    __mockState: state
  };
});

jest.mock('../lib/officeWhatsAppChannels', () => ({
  readMaskedOfficeWhatsAppChannelByPhoneNumberId: jest.fn(),
  resolveWhatsAppChannelCredentials: jest.fn(async () => ({ ok: true, credentials: null }))
}));

jest.mock('@vercel/functions', () => ({
  waitUntil: jest.fn()
}));

jest.mock('../lib/knowledge-embeddings.js', () => ({
  semanticSearch: jest.fn(async () => ({ chunks: [], documents: [] }))
}));

const { __mockState: dbState } = require('@supabase/supabase-js');
const {
  readMaskedOfficeWhatsAppChannelByPhoneNumberId
} = require('../lib/officeWhatsAppChannels');
const {
  extractWebhookPhoneNumberId,
  resolveTenantContextFromWebhookValue,
  tenantResolutionLogMeta,
  logTenantResolution,
  TENANT_RESOLUTION_RESULTS
} = require('../lib/tenantResolver');
const webhookHandler = require('../pages/api/webhook').default;
const { __test__ } = require('../pages/api/webhook');
const { semanticSearch } = require('../lib/knowledge-embeddings.js');
const { loadClientMemory } = require('../lib/clientMemory');

const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';
const OFFICE_B_ID = '11111111-1111-1111-1111-111111111111';
const NUMERIC_CHANNEL_ID = '123456789012';
const LEGACY_TEST_CHANNEL_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || 'MOCK-PHONE-ID-FOR-TESTING';
const PHONE = '5511999999999';

function webhookValue(phoneNumberId = NUMERIC_CHANNEL_ID) {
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
    credential_source: officeId === MATRIX_OFFICE_ID ? 'legacy_matrix_env' : 'encrypted_channel',
    status: 'active'
  };
}

function webhookPayload(phoneNumberId = NUMERIC_CHANNEL_ID) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'waba-synthetic',
      changes: [{
        field: 'messages',
        value: {
          ...webhookValue(phoneNumberId),
          contacts: [{ profile: { name: 'Cliente Teste' }, wa_id: PHONE }],
          messages: [{
            from: PHONE,
            id: 'wamid.synthetic.tenant.routing',
            timestamp: '1790000000',
            type: 'text',
            text: { body: 'Olá' }
          }]
        }
      }]
    }]
  };
}

function officeFilter(query) {
  const filter = query.filters.find(([op, column]) => op === 'eq' && column === 'office_id');
  return filter?.[2] || null;
}

describe('Tenant Resolver — roteamento real controlado', () => {
  const originalPhoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const originalAppSecret = process.env.WHATSAPP_APP_SECRET;
  const originalMetaAppSecret = process.env.META_APP_SECRET;

  beforeEach(() => {
    jest.clearAllMocks();
    dbState.calls = [];
    dbState.resultHandler = null;
    process.env.WHATSAPP_PHONE_NUMBER_ID = LEGACY_TEST_CHANNEL_ID;
    delete process.env.WHATSAPP_APP_SECRET;
    delete process.env.META_APP_SECRET;
  });

  afterAll(() => {
    process.env.WHATSAPP_PHONE_NUMBER_ID = originalPhoneNumberId;
    if (originalAppSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = originalAppSecret;
    if (originalMetaAppSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = originalMetaAppSecret;
  });

  test('extrai somente phone_number_id numérico para lookup no banco', () => {
    expect(extractWebhookPhoneNumberId(webhookValue())).toBe(NUMERIC_CHANNEL_ID);
    expect(extractWebhookPhoneNumberId(webhookValue(LEGACY_TEST_CHANNEL_ID))).toBeNull();
    expect(extractWebhookPhoneNumberId({})).toBeNull();
  });

  test('canal da matriz resolve officeId real da matriz sem expor esse ID no log sanitizado', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(MATRIX_OFFICE_ID));

    const context = await resolveTenantContextFromWebhookValue(webhookValue());
    const meta = tenantResolutionLogMeta(context);

    expect(context.ok).toBe(true);
    expect(context.officeId).toBe(MATRIX_OFFICE_ID);
    expect(context.result).toBe(TENANT_RESOLUTION_RESULTS.MATCH);
    expect(readMaskedOfficeWhatsAppChannelByPhoneNumberId).toHaveBeenCalledWith(NUMERIC_CHANNEL_ID);
    expect(JSON.stringify(meta)).not.toContain(MATRIX_OFFICE_ID);
    expect(JSON.stringify(meta)).not.toContain(NUMERIC_CHANNEL_ID);
  });

  test('canal válido de outro escritório resolve o officeId desse escritório', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(OFFICE_B_ID));

    const context = await resolveTenantContextFromWebhookValue(webhookValue());

    expect(context.ok).toBe(true);
    expect(context.officeId).toBe(OFFICE_B_ID);
    expect(context.result).toBe(TENANT_RESOLUTION_RESULTS.TENANT_RESOLVED);
    expect(context.isDefaultOffice).toBe(false);
  });

  test('canal desconhecido fora da matriz falha fechado sem officeId', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(null);

    const context = await resolveTenantContextFromWebhookValue(webhookValue());

    expect(context.ok).toBe(false);
    expect(context.result).toBe(TENANT_RESOLUTION_RESULTS.UNKNOWN_CHANNEL);
    expect(context.officeId).toBeNull();
  });

  test('fallback legado é permitido somente para o WHATSAPP_PHONE_NUMBER_ID exato da matriz', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(null);

    const context = await resolveTenantContextFromWebhookValue(webhookValue(LEGACY_TEST_CHANNEL_ID));

    expect(context.ok).toBe(true);
    expect(context.officeId).toBe(MATRIX_OFFICE_ID);
    expect(context.source).toBe('legacy_matrix_env_fallback');
    expect(readMaskedOfficeWhatsAppChannelByPhoneNumberId).not.toHaveBeenCalled();
  });

  test('fallback legado também vale para phone_number_id numérico da matriz quando o canal ainda não está cadastrado', async () => {
    process.env.WHATSAPP_PHONE_NUMBER_ID = NUMERIC_CHANNEL_ID;
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(null);

    const context = await resolveTenantContextFromWebhookValue(webhookValue(NUMERIC_CHANNEL_ID));

    expect(context.ok).toBe(true);
    expect(context.officeId).toBe(MATRIX_OFFICE_ID);
    expect(context.source).toBe('legacy_matrix_env_fallback');
    expect(readMaskedOfficeWhatsAppChannelByPhoneNumberId).toHaveBeenCalledWith(NUMERIC_CHANNEL_ID);
  });

  test('erro de lookup falha fechado mesmo quando o phone_number_id é o legado da matriz', async () => {
    process.env.WHATSAPP_PHONE_NUMBER_ID = NUMERIC_CHANNEL_ID;
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockRejectedValue(
      Object.assign(new Error(`database failed bearer token-secret ${NUMERIC_CHANNEL_ID}`), { code: 'PGRST000' })
    );

    const context = await resolveTenantContextFromWebhookValue(webhookValue());
    const meta = tenantResolutionLogMeta(context);
    const serialized = JSON.stringify(meta);

    expect(context.ok).toBe(false);
    expect(context.result).toBe(TENANT_RESOLUTION_RESULTS.LOOKUP_ERROR);
    expect(context.officeId).toBeNull();
    expect(meta.errorCode).toBe('PGRST000');
    expect(meta.errorMessage).toBeUndefined();
    expect(serialized).not.toContain('token-secret');
    expect(serialized).not.toContain(NUMERIC_CHANNEL_ID);
    expect(serialized).not.toContain('bearer');
  });

  test('logTenantResolution não registra phone_number_id nem office_id completos', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(MATRIX_OFFICE_ID));
    const log = jest.fn();
    log.warn = jest.fn();
    const context = await resolveTenantContextFromWebhookValue(webhookValue());

    logTenantResolution(context, log);

    expect(log).toHaveBeenCalledWith('tenant_resolution', expect.objectContaining({
      result: TENANT_RESOLUTION_RESULTS.MATCH
    }));
    const serialized = JSON.stringify(log.mock.calls);
    expect(serialized).not.toContain(NUMERIC_CHANNEL_ID);
    expect(serialized).not.toContain(MATRIX_OFFICE_ID);
    expect(serialized).not.toContain('5511999999999');
  });

  test('webhook falha fechado em canal desconhecido: não processa mensagem nem chama WhatsApp', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(null);
    global.fetch.mockClear();
    const { req, res } = createMocks({
      method: 'POST',
      body: webhookPayload()
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toEqual({ success: true, processed: false });
    expect(global.fetch).not.toHaveBeenCalled();
    const logs = [...console.log.mock.calls, ...console.warn.mock.calls].flat().map(String).join('\n');
    expect(logs).not.toContain('message_received');
    expect(logs).not.toContain('invalid_conversation');
  });

  test('webhook falha fechado em erro de lookup: não processa mensagem nem chama WhatsApp', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockRejectedValue(
      Object.assign(new Error('temporary database failure'), { code: 'PGRST000' })
    );
    global.fetch.mockClear();
    const { req, res } = createMocks({
      method: 'POST',
      body: webhookPayload()
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toEqual({ success: true, processed: false });
    expect(global.fetch).not.toHaveBeenCalled();
    const logs = [...console.log.mock.calls, ...console.warn.mock.calls].flat().map(String).join('\n');
    expect(logs).not.toContain('message_received');
    expect(logs).not.toContain('invalid_conversation');
  });

  test('assinatura inválida continua rejeitada antes de qualquer lookup de tenant', async () => {
    process.env.WHATSAPP_APP_SECRET = 'test-app-secret';
    const { req, res } = createMocks({
      method: 'POST',
      headers: {
        'x-hub-signature-256': `sha256=${'0'.repeat(64)}`
      },
      body: webhookPayload()
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(401);
    expect(readMaskedOfficeWhatsAppChannelByPhoneNumberId).not.toHaveBeenCalled();
  });

  test('webhook falha fechado quando escritório B não possui configuração de assistente', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(OFFICE_B_ID));
    dbState.resultHandler = (query) => {
      if (query.table === 'office_assistant_settings') return { data: null, error: null };
      return { data: null, error: null };
    };
    global.fetch.mockClear();
    const { req, res } = createMocks({
      method: 'POST',
      body: webhookPayload()
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toEqual({ success: true, processed: false });
    expect(global.fetch).not.toHaveBeenCalled();
    const logs = [...console.log.mock.calls, ...console.warn.mock.calls].flat().map(String).join('\n');
    expect(logs).toContain('assistant_profile_resolution_failed');
    expect(logs).toContain('ASSISTANT_PROFILE_NOT_FOUND');
    expect(logs).not.toContain('message_received');
    expect(logs).not.toContain('Neves & Costa');
    expect(logs).not.toContain(OFFICE_B_ID);
  });

  test('webhook falha fechado quando configuração de assistente do escritório B falha no banco', async () => {
    readMaskedOfficeWhatsAppChannelByPhoneNumberId.mockResolvedValue(channelRow(OFFICE_B_ID));
    dbState.resultHandler = (query) => {
      if (query.table === 'office_assistant_settings') return { data: null, error: { message: 'database unavailable', code: 'PGRST000' } };
      return { data: null, error: null };
    };
    global.fetch.mockClear();
    const { req, res } = createMocks({
      method: 'POST',
      body: webhookPayload()
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toEqual({ success: true, processed: false });
    expect(global.fetch).not.toHaveBeenCalled();
    const logs = [...console.log.mock.calls, ...console.warn.mock.calls].flat().map(String).join('\n');
    expect(logs).toContain('assistant_profile_resolution_failed');
    expect(logs).toContain('ASSISTANT_PROFILE_LOOKUP_ERROR');
    expect(logs).not.toContain('database unavailable');
    expect(logs).not.toContain('message_received');
  });
});

describe('Isolamento de dados por escritório', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    dbState.calls = [];
    dbState.resultHandler = null;
  });

  test('mesmo telefone cria conversas distintas na matriz e no escritório B, sempre filtrando office_id', async () => {
    dbState.resultHandler = (query) => {
      if (query.table === 'conversations' && query.operation === 'insert') {
        return {
          data: {
            id: `conversation-${query.insertPayload.office_id}`,
            ...query.insertPayload
          },
          error: null
        };
      }
      return { data: null, error: null };
    };

    const matrixConversation = await __test__.getOrCreateConversation(PHONE, 'Cliente Teste', MATRIX_OFFICE_ID);
    const officeBConversation = await __test__.getOrCreateConversation(PHONE, 'Cliente Teste', OFFICE_B_ID);

    expect(matrixConversation.id).not.toBe(officeBConversation.id);
    expect(matrixConversation.office_id).toBe(MATRIX_OFFICE_ID);
    expect(officeBConversation.office_id).toBe(OFFICE_B_ID);

    const lookupQueries = dbState.calls
      .filter((call) => call.table === 'conversations' && call.type === 'eq' && call.args[0] === 'office_id')
      .map((call) => call.args[1]);
    expect(lookupQueries).toContain(MATRIX_OFFICE_ID);
    expect(lookupQueries).toContain(OFFICE_B_ID);
  });

  test('consentimento LGPD herdado por telefone é filtrado por office_id e não vaza entre escritórios', async () => {
    dbState.resultHandler = (query) => {
      if (query.table === 'conversations' && query.selectArgs.includes('id, intake_data')) {
        const officeId = officeFilter(query);
        const hasConsent = officeId === MATRIX_OFFICE_ID;
        return {
          data: [{ id: `conv-${officeId}`, intake_data: hasConsent ? { consent: true } : {} }],
          error: null
        };
      }
      if (query.table === 'consent_logs') return { data: [], error: null };
      return { data: null, error: null };
    };

    await expect(__test__.hasClientActiveLgpdConsent(null, PHONE, MATRIX_OFFICE_ID)).resolves.toBe(true);
    await expect(__test__.hasClientActiveLgpdConsent(null, PHONE, OFFICE_B_ID)).resolves.toBe(false);

    const consentConversationQueries = dbState.calls
      .filter((call) => call.table === 'conversations' && call.type === 'eq' && call.args[0] === 'office_id')
      .map((call) => call.args[1]);
    expect(consentConversationQueries).toContain(MATRIX_OFFICE_ID);
    expect(consentConversationQueries).toContain(OFFICE_B_ID);
  });

  test('validação de casos no askGemini filtra office_id da conversa e da busca por cliente', async () => {
    dbState.resultHandler = () => ({ data: [], error: null });
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'resposta sintética' }] } }] })
    });
    const conversation = {
      id: 'conversation-office-b',
      office_id: OFFICE_B_ID,
      intake_data: {},
      contact_phone: PHONE
    };

    const reply = await __test__.askGemini('existe algum processo? qual é o prazo?', '', conversation, () => {}, null, '', OFFICE_B_ID);

    expect(reply).toBe('resposta sintética');
    const caseOfficeFilters = dbState.calls
      .filter((call) => call.table === 'cases' && call.type === 'eq' && call.args[0] === 'office_id')
      .map((call) => call.args[1]);
    expect(caseOfficeFilters.length).toBeGreaterThan(0);
    expect(caseOfficeFilters.every((officeId) => officeId === OFFICE_B_ID)).toBe(true);
    expect(semanticSearch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      officeId: OFFICE_B_ID
    }));
  });

  test('memória de casos filtra office_id e não usa insights compartilhados fora da matriz', async () => {
    dbState.resultHandler = (query) => {
      if (query.table === 'conversations') {
        return { data: { id: 'conversation-office-b', office_id: OFFICE_B_ID, legal_area: 'trabalhista' }, error: null };
      }
      if (query.table === 'cases') return { data: [], error: null };
      return { data: [], error: null };
    };

    await loadClientMemory('conversation-office-b', PHONE, OFFICE_B_ID);

    const caseOfficeFilters = dbState.calls
      .filter((call) => call.table === 'cases' && call.type === 'eq' && call.args[0] === 'office_id')
      .map((call) => call.args[1]);
    expect(caseOfficeFilters).toContain(OFFICE_B_ID);
    expect(dbState.calls.some((call) => call.table === 'case_insights')).toBe(false);

    dbState.calls = [];
    dbState.resultHandler = (query) => {
      if (query.table === 'conversations') {
        return { data: { id: 'conversation-matrix', office_id: MATRIX_OFFICE_ID, legal_area: 'trabalhista' }, error: null };
      }
      return { data: [], error: null };
    };

    await loadClientMemory('conversation-matrix', PHONE, MATRIX_OFFICE_ID);
    expect(dbState.calls.some((call) => call.table === 'case_insights')).toBe(true);
  });
});
