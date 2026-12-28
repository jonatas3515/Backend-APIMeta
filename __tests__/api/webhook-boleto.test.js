/**
 * Testes de fluxo de boleto/cobrança no endpoint /api/webhook.
 * Não envia mensagens reais, não usa PII.
 */

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'your_supabase_service_role_key';
process.env.WEBHOOK_VERIFY_TOKEN = 'your_verify_token';
process.env.WHATSAPP_TOKEN = 'your_whatsapp_token';
process.env.WHATSAPP_PHONE_NUMBER_ID = 'MOCK-PHONE-ID-FOR-TESTING';

global.__testMessages = [];
global.__testConversation = null;
global.__testUpdates = [];

// jsdom não expõe AbortSignal.timeout (usado por lib/whatsapp.js no envio de mídia).
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  AbortSignal.timeout = (ms) => new AbortController().signal;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => {
    const SYNTHETIC_CONVERSATION = {
      id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      client_phone: '5573999998888',
      client_phone_normalized: '7399998888',
      client_name: 'Andreza',
      status: null,
      mode: null,
      archived: false,
      intake_data: {}
    };
    const SYNTHETIC_MESSAGE = { id: 1 };

    const context = {
      table: null,
      operation: null,
      writeOperation: null,
      resultType: 'array',
      gte: null,
      eqFilters: []
    };

    function resolveData() {
      if (context.table === 'conversations' && context.resultType === 'object') {
        return { ...SYNTHETIC_CONVERSATION, ...(global.__testConversation || {}) };
      }
      if (context.table === 'conversations' && context.resultType === 'array') return [];
      if (context.table === 'conversations' && context.operation === 'insert') return SYNTHETIC_CONVERSATION;
      if (context.table === 'messages' && context.resultType === 'object') return SYNTHETIC_MESSAGE;
      if (context.table === 'messages' && context.resultType === 'array') {
        let messages = global.__testMessages || [];
        if (context.eqFilters.length > 0) {
          messages = messages.filter(m => context.eqFilters.every(({ field, value }) => m[field] === value));
        }
        if (context.gte) {
          const threshold = new Date(context.gte).getTime();
          messages = messages.filter(m => new Date(m.created_at).getTime() >= threshold);
        }
        return messages;
      }
      if (context.table === 'messages' && context.operation === 'insert') return SYNTHETIC_MESSAGE;
      return null;
    }

    const chain = new Proxy({}, {
      get(target, prop) {
        if (prop === 'then') {
          return (onFulfilled) => {
            const shouldFail = global.__testUpdateShouldFail && context.writeOperation === 'update' && context.table === 'conversations';
            const error = shouldFail ? { message: 'forced update error' } : null;
            return onFulfilled({ data: error ? null : resolveData(), error });
          };
        }
        return (...args) => {
          if (prop === 'from') {
            context.table = args[0];
            context.operation = null;
            context.writeOperation = null;
            context.resultType = 'array';
            context.gte = null;
            context.eqFilters = [];
          }
          if (['select', 'insert', 'update', 'delete'].includes(prop)) {
            context.operation = prop;
            if (prop !== 'select') context.writeOperation = prop;
            if (prop === 'update' && context.table === 'conversations') {
              global.__testUpdates.push(args[0]);
            }
          }
          if (prop === 'single') context.resultType = 'object';
          if (prop === 'limit') context.resultType = 'array';
          if (prop === 'gte') context.gte = args[1];
          if (prop === 'eq') context.eqFilters.push({ field: args[0], value: args[1] });
          return chain;
        };
      }
    });

    return chain;
  })
}));

const { createMocks } = require('node-mocks-http');
const webhookHandler = require('../../pages/api/webhook').default;

function buildPayload(text) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'entry-boleto',
      changes: [{
        value: {
          messaging_product: 'whatsapp',
          metadata: {
            display_phone_number: '5511999999999',
            phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING',
          },
          contacts: [{ profile: { name: 'Andreza' }, wa_id: '5573999998888' }],
          messages: [{
            from: '5573999998888',
            id: 'msg-boleto-001',
            timestamp: '1234567890',
            type: 'text',
            text: { body: text },
          }],
        },
        field: 'messages',
      }],
    }],
  };
}

function whatsappPayloads(fetchSpy) {
  return fetchSpy.mock.calls
    .filter(([url]) => String(url).includes('/messages'))
    .map(([, init]) => JSON.parse(init.body));
}

describe('Fluxo de boleto/cobrança no webhook', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = null;
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/media')) {
        return { ok: true, json: async () => ({ id: 'media-synthetic-001' }), text: async () => '' };
      }
      if (u.includes('/messages')) {
        return { ok: true, json: async () => ({ messages: [{ id: 'wa-boleto-001' }] }), text: async () => '' };
      }
      return {
        ok: true,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        json: async () => ({})
      };
    });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  test('primeira mensagem gera esclarecimento sem telefone', async () => {
    global.__testConversation = { client_name: 'Andreza', intake_data: {} };

    const { req, res } = createMocks({
      method: 'POST',
      body: buildPayload('Queria saber de um boleto que foi emitido no meu nome'),
    });
    await webhookHandler(req, res);

    const payloads = whatsappPayloads(fetchSpy);
    const image = payloads.find((body) => body.type === 'image');
    const body = payloads.filter((item) => item.type === 'text').pop();
    expect(image).toBeTruthy();
    expect(body.text.body).toMatch(/não emitimos boletos/i);
    expect(body.text.body).toMatch(/aviso acima|outra empresa|banco/i);
    expect(body.text.body).not.toMatch(/\d{10,}/);
  });

  test('segunda insistência gera resposta contextual, não duplicada', async () => {
    global.__testConversation = { client_name: 'Andreza', intake_data: { identity_image_sent_at: new Date().toISOString(), identity_notice_sent_at: new Date().toISOString() } };
    const now = new Date().toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    global.__testMessages = [
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'client', text: 'Queria saber de um boleto', created_at: twoMinutesAgo },
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'bot', text: 'Andreza, somos a Neves & Costa Advocacia (com &). Informamos que não emitimos boletos, e nem fazemos cobranças, além de não possuirmos CNPJ. Não temos relação nenhuma com a "Advocacia Neves Costa".', created_at: oneMinuteAgo },
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'client', text: 'Mais tem um boleto que tá o nome de vcs', created_at: now }
    ];

    const { req, res } = createMocks({
      method: 'POST',
      body: buildPayload('Mais tem um boleto que tá o nome de vcs'),
    });
    await webhookHandler(req, res);

    const body = whatsappPayloads(fetchSpy).filter((item) => item.type === 'text').pop();
    expect(body.text.body).toMatch(/aviso anterior|não emitimos boletos|verifique diretamente/i);
    expect(body.text.body).toMatch(/neves & costa|não emitimos boletos/i);
    expect(body.text.body).not.toMatch(/não temos relação nenhuma com a/i);
    expect(body.text.body).not.toMatch(/\d{10,}/);
    expect(body.text.body).not.toMatch(/se houver outra dúvida/i);
  });

  test('boleto após previdenciário não repete pergunta de benefício', async () => {
    global.__testConversation = {
      client_name: 'Andreza',
      legal_area: 'previdenciario',
      intake_data: {
        triage_step: 1,
        triage_completed: true,
        current_step: 0,
        answers: {
          previdenciario_facts: {
            theme: 'aposentadoria',
            benefit_denied: true,
            benefit_type: null
          }
        }
      }
    };
    const now = new Date().toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString();
    global.__testMessages = [
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'client', text: 'Meu benefício foi negado', created_at: oneMinuteAgo },
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'bot', text: 'Entendi. Qual benefício foi negado e quando você recebeu essa decisão?', created_at: now }
    ];

    const { req, res } = createMocks({
      method: 'POST',
      body: buildPayload('Queria saber de um boleto emitido no meu nome'),
    });
    await webhookHandler(req, res);

    const data = typeof res._getData() === 'string' ? JSON.parse(res._getData()) : res._getData();
    expect(data).toMatchObject({ success: true, neves_costa: true });

    const body = whatsappPayloads(fetchSpy).filter((item) => item.type === 'text').pop();
    expect(body.text.body).toMatch(/não emitimos boletos|não possu[ií]mos cnpj|não fazemos cobranças/i);
    expect(body.text.body).not.toMatch(/qual benefício foi negado/i);

    const geminiCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('generativelanguage.googleapis.com'));
    expect(geminiCalls.length).toBe(0);
  });

  test('segunda insistência após previdenciário mantém resposta contextual', async () => {
    global.__testConversation = {
      client_name: 'Andreza',
      legal_area: 'previdenciario',
      intake_data: {
        triage_step: 1,
        triage_completed: true,
        current_step: 0,
        identity_image_sent_at: new Date().toISOString(),
        identity_notice_sent_at: new Date().toISOString(),
        answers: {
          previdenciario_facts: {
            theme: 'aposentadoria',
            benefit_denied: true,
            benefit_type: null
          }
        }
      }
    };
    const now = new Date().toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    global.__testMessages = [
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'client', text: 'Queria saber de um boleto emitido no meu nome', created_at: twoMinutesAgo },
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'bot', text: 'Andreza, somos a Neves & Costa Advocacia (com &). Informamos que não emitimos boletos, e nem fazemos cobranças, além de não possuirmos CNPJ. Não temos relação nenhuma com a "Advocacia Neves Costa".', created_at: oneMinuteAgo },
      { conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', sender_type: 'client', text: 'Mas tem um boleto que está no nome de vocês', created_at: now }
    ];

    const { req, res } = createMocks({
      method: 'POST',
      body: buildPayload('Mas tem um boleto que está no nome de vocês'),
    });
    await webhookHandler(req, res);

    const data = typeof res._getData() === 'string' ? JSON.parse(res._getData()) : res._getData();
    expect(data).toMatchObject({ success: true, special: true });

    const body = whatsappPayloads(fetchSpy).filter((item) => item.type === 'text').pop();
    expect(body.text.body).toMatch(/aviso anterior|não emitimos boletos|verifique diretamente/i);
    expect(body.text.body).not.toMatch(/qual benefício foi negado/i);
    expect(body.text.body).not.toMatch(/\d{10,}/);

    const geminiCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('generativelanguage.googleapis.com'));
    expect(geminiCalls.length).toBe(0);
  });
});
