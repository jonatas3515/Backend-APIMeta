/**
 * Regressão: cliente real buscando defesa (Paschoalotto/Consórcio Honda) vs
 * confusão de identidade "Neves Costa" (sem &), e anti-rajada de imagens.
 * Cobre o incidente real: 6 prints em 13s rejeitados 6x pelo assistente.
 * Não envia mensagens reais, não usa PII, não acessa Supabase real.
 */

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'your_supabase_service_role_key';
process.env.WEBHOOK_VERIFY_TOKEN = 'your_verify_token';
process.env.WHATSAPP_TOKEN = 'your_whatsapp_token';
process.env.WHATSAPP_PHONE_NUMBER_ID = 'MOCK-PHONE-ID-FOR-TESTING';
process.env.GOOGLE_AI_API_KEY = 'your_google_ai_api_key';
process.env.NEVES_COSTA_IMAGE_URL = 'https://example.com/Aviso.jpg';

global.__testMessages = [];
global.__testConversation = null;
global.__testUpdates = [];

// jsdom não expõe AbortSignal.timeout (usado por lib/whatsapp.js no envio de mídia).
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  AbortSignal.timeout = (ms) => new AbortController().signal;
}

const CONVERSATION_ID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => {
    const SYNTHETIC_CONVERSATION = {
      id: CONVERSATION_ID,
      client_phone: '5573999998888',
      client_phone_normalized: '7399998888',
      client_name: 'Cliente',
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

    const storageMock = {
      from: jest.fn(() => ({
        upload: jest.fn().mockResolvedValue({ data: { path: 'chat-files/test.jpg' }, error: null }),
        getPublicUrl: jest.fn().mockReturnValue({ data: { publicUrl: 'https://example.com/chat-files/test.jpg' } })
      }))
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

    const proxyTarget = { storage: storageMock };

    const chain = new Proxy(proxyTarget, {
      get(target, prop) {
        if (prop === 'storage') return target.storage;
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
            if (prop !== 'select') {
              context.writeOperation = prop;
            }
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

jest.mock('../../lib/knowledge-embeddings', () => ({
  semanticSearch: jest.fn(async () => ({
    chunks: []
  }))
}));

const { createMocks } = require('node-mocks-http');
const webhookHandler = require('../../pages/api/webhook').default;
const { SYSTEM_PROMPT } = require('../../lib/systemPrompt.js');
const {
  buildProfileFromSettings,
  buildLegacyAiPrimaryFullPrompt,
  renderGenericAiDirectives,
  renderGenericSystemPrompt
} = require('../../lib/assistantProfiles.js');

function buildTextPayload(text) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'entry-defense',
      changes: [{
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '5511999999999', phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING' },
          contacts: [{ profile: { name: 'Cliente' } }],
          messages: [{
            from: '5573999998888',
            id: `msg-${Math.random().toString(36).slice(2, 10)}`,
            timestamp: '1234567890',
            type: 'text',
            text: { body: text }
          }]
        },
        field: 'messages'
      }]
    }]
  };
}

function buildImagePayload(caption = '') {
  const image = { id: 'MEDIA-ID-IMAGE-001' };
  if (caption) image.caption = caption;
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'entry-defense-img',
      changes: [{
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '5511999999999', phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING' },
          contacts: [{ profile: { name: 'Cliente' } }],
          messages: [{
            from: '5573999998888',
            id: `msg-${Math.random().toString(36).slice(2, 10)}`,
            timestamp: '1234567890',
            type: 'image',
            image
          }]
        },
        field: 'messages'
      }]
    }]
  };
}

function seedMessage(senderType, contentType, text, ageMs) {
  return {
    conversation_id: CONVERSATION_ID,
    sender_type: senderType,
    content_type: contentType,
    text,
    created_at: new Date(Date.now() - ageMs).toISOString()
  };
}

function setupFetchSpy() {
  return jest.spyOn(global, 'fetch').mockImplementation((url) => {
    const u = String(url);
    const baseResponse = (extra) => Promise.resolve({ text: async () => 'error', ...extra });
    if (u.includes('graph.facebook.com') && u.includes('MEDIA-ID')) {
      return baseResponse({
        ok: true,
        json: async () => ({ url: 'https://example.com/media-content.jpg', mime_type: 'image/jpeg' })
      });
    }
    if (u === 'https://example.com/media-content.jpg') {
      return baseResponse({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    }
    if (u.includes('/media')) {
      return baseResponse({ ok: true, json: async () => ({ id: 'media-synthetic-001' }) });
    }
    if (u.includes('/oembed')) {
      const oembedData = global.__oembedResponse || { title: 'Golpe do boleto falso explicado', author_name: 'Canal Exemplo' };
      if (global.__oembedStatus) {
        return baseResponse({ ok: false, status: global.__oembedStatus, statusText: 'Not Found' });
      }
      return baseResponse({ ok: true, json: async () => oembedData });
    }
    if (u.includes('generativelanguage.googleapis.com')) {
      if (global.__geminiStatus) {
        return baseResponse({ ok: false, status: global.__geminiStatus, statusText: 'Forbidden' });
      }
      const replyText = global.__geminiReply || 'Recebi os prints da cobrança da Paschoalotto sobre o Consórcio Honda. Você tem o contrato ou o número do processo para nossos advogados avaliarem?';
      return baseResponse({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: replyText }] } }]
        })
      });
    }
    return baseResponse({
      ok: true,
      json: async () => ({ messages: [{ id: 'wa-defense-001' }] }),
      arrayBuffer: async () => new ArrayBuffer(8)
    });
  });
}

const geminiCalls = (spy) => spy.mock.calls.filter(([u]) => String(u).includes('generativelanguage.googleapis.com'));
const whatsappCalls = (spy) => spy.mock.calls.filter(([u]) => String(u).includes('/messages'));
const responseData = (res) => typeof res._getData() === 'string' ? JSON.parse(res._getData()) : res._getData();

describe('Cliente real buscando defesa vs confusão de identidade', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = { client_name: 'Cliente', intake_data: {} };
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;
    global.__geminiReply = null;
    fetchSpy = setupFetchSpy();
  });

  afterEach(() => fetchSpy.mockRestore());

  test('relato Paschoalotto/Consórcio Honda por texto NÃO entra no fluxo de identidade nem envia Aviso.jpg', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildTextPayload('Vim por indicação da Joana. Preciso de ajuda com juros abusivos e cobrança de honorários do consórcio Honda, a Paschoalotto está ameaçando busca e apreensão do veículo')
    });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const data = responseData(res);
    expect(data.neves_costa).not.toBe(true);
    expect(data.special).not.toBe(true);

    const bodies = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body));
    // Nenhuma imagem institucional (Aviso.jpg) foi enviada
    expect(bodies.find(b => b.type === 'image')).toBeUndefined();
    // Nenhuma resposta rejeita o cliente ou o manda negociar com a cobradora
    const joined = bodies.map(b => b.text?.body || '').join(' ');
    expect(joined).not.toMatch(/não intermediamos acordos de terceiros/i);
    expect(joined).not.toMatch(/negocie diretamente|trate diretamente com eles/i);
    expect(joined).not.toMatch(/não temos relação/i);
  });

  test('diretrizes da matriz e SYSTEM_PROMPT instruem acolher cliente real buscando defesa', () => {
    expect(SYSTEM_PROMPT).toContain('DISTINÇÃO OBRIGATÓRIA');
    expect(SYSTEM_PROMPT).toContain('CLIENTE REAL querendo contratar o escritório');
    expect(SYSTEM_PROMPT).toContain('Paschoalotto');
    const full = buildLegacyAiPrimaryFullPrompt({ prompt: 'teste', firstTurn: false, greeting: '' });
    expect(full).toContain('DISTINÇÃO OBRIGATÓRIA');
    expect(full).toContain('CLIENTE REAL buscando contratação');
  });

  test('print da Paschoalotto enviado após o assistente pedir documento vai ao Gemini com regra de defesa', async () => {
    // Histórico: cliente relatou o caso e o assistente pediu o documento
    global.__testMessages = [
      seedMessage('client', 'text', 'Vim por indicação da Joana, estou com problema no consórcio Honda', 40000),
      seedMessage('bot', 'text', 'Você pode nos enviar aqui a foto ou o PDF do documento de cobrança ou do contrato para que nossos advogados avaliem o caso?', 30000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload() });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const calls = geminiCalls(fetchSpy);
    expect(calls.length).toBeGreaterThan(0);
    const body = JSON.parse(calls[0][1].body);
    const promptText = (body.contents?.[0]?.parts || []).map(p => p.text || '').join(' ');
    // O prompt orienta a tratar como cliente real buscando defesa, nunca rejeitar
    expect(promptText).toContain('CLIENTE REAL buscando defesa');
    expect(promptText).toMatch(/NUNCA diga "não temos relação com a empresa"/);
    // Resposta enviada ao cliente (não foi suprimida: resposta anterior foi a texto)
    const bodies = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body));
    const last = bodies.filter(b => b.type === 'text').pop();
    expect(last.text.body).toMatch(/Paschoalotto|Consórcio/i);
  });

  test('confusão real "boleto no nome de vocês" continua disparando aviso institucional (0 regressão)', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildTextPayload('Recebi um boleto no nome de vocês, é de vocês?')
    });
    await webhookHandler(req, res);

    const data = responseData(res);
    expect(data).toMatchObject({ success: true, neves_costa: true });

    const bodies = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body));
    // Imagem institucional enviada (Aviso.jpg flow usa type: 'image' via media id)
    expect(bodies.find(b => b.type === 'image')).toBeTruthy();
    const lastText = bodies.filter(b => b.type === 'text').pop();
    expect(lastText.text.body).toMatch(/não emitimos boletos|não possu[ií]mos cnpj|não fazemos cobranças/i);
  });
});

describe('Anti-rajada de imagens (6 prints em 13s)', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = { client_name: 'Cliente', intake_data: {} };
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;
    global.__geminiReply = null;
    fetchSpy = setupFetchSpy();
  });

  afterEach(() => fetchSpy.mockRestore());

  test('2ª imagem em <20s após resposta a imagem é persistida mas NÃO dispara nova resposta', async () => {
    global.__testMessages = [
      seedMessage('client', 'image', '', 10000),
      seedMessage('bot', 'text', 'Recebi o print da cobrança da Paschoalotto sobre o Consórcio Honda.', 8000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload() });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(responseData(res)).toMatchObject({ success: true, image_burst_suppressed: true });

    // Não chamou Gemini nem enviou resposta no WhatsApp
    expect(geminiCalls(fetchSpy).length).toBe(0);
    expect(whatsappCalls(fetchSpy).length).toBe(0);

    // Mas a mídia foi baixada da Meta e persistida (storage upload chamado)
    const metaMediaCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('graph.facebook.com') && String(u).includes('MEDIA-ID'));
    expect(metaMediaCalls.length).toBeGreaterThan(0);
  });

  test('3ª imagem da rajada também é suprimida enquanto dentro da janela', async () => {
    global.__testMessages = [
      seedMessage('client', 'image', '', 12000),
      seedMessage('bot', 'text', 'Recebi o print da cobrança.', 11000),
      seedMessage('client', 'image', '', 3000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload() });
    await webhookHandler(req, res);

    expect(responseData(res)).toMatchObject({ image_burst_suppressed: true });
    expect(geminiCalls(fetchSpy).length).toBe(0);
    expect(whatsappCalls(fetchSpy).length).toBe(0);
  });

  test('imagem após >20s volta a responder normalmente', async () => {
    global.__testMessages = [
      seedMessage('client', 'image', '', 35000),
      seedMessage('bot', 'text', 'Recebi o print da cobrança.', 33000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload() });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(responseData(res).image_burst_suppressed).not.toBe(true);
    expect(geminiCalls(fetchSpy).length).toBeGreaterThan(0);
    expect(whatsappCalls(fetchSpy).length).toBeGreaterThan(0);
  });

  test('imagem dentro da janela responde quando a última resposta do bot foi a TEXTO', async () => {
    global.__testMessages = [
      seedMessage('client', 'text', 'Vim por indicação da Joana', 15000),
      seedMessage('bot', 'text', 'Seja bem-vindo! Me conte o que aconteceu.', 12000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload() });
    await webhookHandler(req, res);

    expect(responseData(res).image_burst_suppressed).not.toBe(true);
    expect(geminiCalls(fetchSpy).length).toBeGreaterThan(0);
  });

  test('imagem com legenda de pergunta dentro da janela responde normalmente', async () => {
    global.__testMessages = [
      seedMessage('client', 'image', '', 10000),
      seedMessage('bot', 'text', 'Recebi o print da cobrança.', 8000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload('o que significa essa ameaça?') });
    await webhookHandler(req, res);

    expect(responseData(res).image_burst_suppressed).not.toBe(true);
    expect(geminiCalls(fetchSpy).length).toBeGreaterThan(0);
  });
});

describe('Isolamento generic_v1 — regra de defesa sem identidade da matriz', () => {
  const genericProfile = buildProfileFromSettings({
    office_id: '11111111-1111-4111-8111-111111111111',
    profile_key: 'generic_v1',
    assistant_name: 'Marina',
    office_display_name: 'Silva & Prado Advocacia',
    city: 'Porto Seguro',
    state: 'BA',
    service_area: 'Direito Civil',
    website_url: 'https://silvaprado.example.com',
    identity_notice_enabled: false,
    feature_identity_notice: false
  });

  test('diretivas genéricas instruem acolher cliente real sem citar Neves & Costa', () => {
    const directives = renderGenericAiDirectives(genericProfile, 'REGRA');
    expect(directives).toContain('CLIENTE BUSCANDO DEFESA');
    expect(directives).toContain('cliente real buscando ajuda');
    expect(directives).not.toMatch(/Neves|Jhon|Aviso\.jpg|Itamaraju/i);

    const sys = renderGenericSystemPrompt(genericProfile);
    expect(sys).toContain('cobrança, juros, contrato, consórcio ou ameaça de terceiros');
    expect(sys).not.toMatch(/Neves|Jhon|Aviso\.jpg|Itamaraju/i);
  });
});

describe('Desculpas curtas e deduplicação de boas-vindas', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = { client_name: 'Cliente', intake_data: {} };
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;
    global.__geminiReply = null;
    fetchSpy = setupFetchSpy();
  });

  afterEach(() => fetchSpy.mockRestore());

  test('"Desculpa" recebe resposta breve determinística sem reabrir "em que posso ajudar"', async () => {
    // Mesma conversa do incidente: esclarecimento de identidade já foi dado
    global.__testMessages = [
      seedMessage('client', 'text', 'A sim entendi', 120000),
      seedMessage('bot', 'text', 'Que bom que ficou claro! Se precisar de ajuda para avaliar alguma proposta de acordo, basta enviar aqui.', 110000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('Desculpa') });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(responseData(res)).toMatchObject({ success: true, thanks: true });

    // Não chamou Gemini — resposta determinística
    expect(geminiCalls(fetchSpy).length).toBe(0);

    const bodies = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body));
    const last = bodies.filter(b => b.type === 'text').pop();
    expect(last.text.body).toMatch(/imagina|sem problemas|não se preocupe|disposição|chamar/i);
    expect(last.text.body).not.toMatch(/como posso ajudar|em que posso ajudar|como podemos ajudar/i);
  });

  test('"foi mal" também recebe resposta curta sem reabrir atendimento', async () => {
    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('foi mal') });
    await webhookHandler(req, res);

    expect(responseData(res)).toMatchObject({ success: true, thanks: true });
    expect(geminiCalls(fetchSpy).length).toBe(0);
    const last = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body)).filter(b => b.type === 'text').pop();
    expect(last.text.body).not.toMatch(/como posso ajudar|em que posso ajudar/i);
  });

  test('detectApology reconhece desculpas e ignora texto sem desculpa', () => {
    const { detectApology, getApologyReply } = require('../../lib/bot-responses.js');
    expect(detectApology('Desculpa')).toBe(true);
    expect(detectApology('foi mal')).toBe(true);
    expect(detectApology('perdão pela demora')).toBe(true);
    expect(detectApology('meu caso é urgente')).toBe(false);
    expect(getApologyReply()).toMatch(/sem problemas|disposição|conte conosco/i);
  });

  test('primeira mensagem com aviso LGPD NÃO duplica "Seja bem-vindo" quando a IA repete a saudação', async () => {
    // Reproduz o bug real: Gemini respondeu "Olá! Seja bem-vindo à Neves & Costa
    // Advocacia..." e o aviso LGPD também já tinha "Seja bem-vindo(a) à...".
    global.__geminiReply = 'Olá! Seja bem-vindo à Neves & Costa Advocacia e Consultoria. \n\nComo podemos ajudar você hoje?';

    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('Oi') });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const bodies = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body));
    const last = bodies.filter(b => b.type === 'text').pop();
    const welcomeCount = (last.text.body.match(/seja\s+bem[-\s]?vindo/gi) || []).length;
    expect(welcomeCount).toBe(1);
    expect(last.text.body).toContain('politica-de-privacidade');
    expect(last.text.body).toContain('Como podemos ajudar você hoje?');
  });

  test('dedup remove apresentação "Meu nome é Jhon" repetida no primeiro contato', async () => {
    global.__geminiReply = 'Olá! Meu nome é Jhon, assistente virtual do escritório. Como posso ajudar?';

    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('Olá') });
    await webhookHandler(req, res);

    const bodies = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body));
    const last = bodies.filter(b => b.type === 'text').pop();
    const introCount = (last.text.body.match(/meu nome é/gi) || []).length;
    expect(introCount).toBe(1);
    expect(last.text.body).toContain('Como posso ajudar?');
  });

  test('SYSTEM_PROMPT proíbe repetir saudação/apresentação e trata desculpas curtas', () => {
    expect(SYSTEM_PROMPT).toContain('NUNCA REPITA');
    expect(SYSTEM_PROMPT).toMatch(/NUNCA escreva "Seja bem-vindo"/);
    expect(SYSTEM_PROMPT).toContain('Meu nome é Jhon');
    expect(SYSTEM_PROMPT).toMatch(/desculpar.*frase curta e calorosa/s);
  });

  test('generic_v1 também instrui anti-duplicação sem citar a matriz', () => {
    const sys = renderGenericSystemPrompt(buildProfileFromSettings({
      office_id: '11111111-1111-4111-8111-111111111111',
      profile_key: 'generic_v1',
      assistant_name: 'Marina',
      office_display_name: 'Silva & Prado Advocacia'
    }));
    expect(sys).toMatch(/Não repita a saudação de boas-vindas/);
    expect(sys).not.toMatch(/Neves|Jhon|Itamaraju/i);
  });
});

describe('Áreas de atuação e formatação compacta', () => {
  test('SYSTEM_PROMPT proíbe recusar área e orienta resposta simples com especialidades + parceiros', () => {
    // Incidente real: cliente perguntou a área de atuação e o assistente
    // respondeu que o escritório "não pode atuar/cobrar" fora das áreas.
    expect(SYSTEM_PROMPT).toContain('ÁREAS DE ATUAÇÃO');
    expect(SYSTEM_PROMPT).toMatch(/não atuamos.*não podemos atuar|NUNCA diga "não atuamos"/i);
    expect(SYSTEM_PROMPT).toContain('mais variadas áreas do Direito');
    expect(SYSTEM_PROMPT).toContain('escritórios parceiros');
    // Especialidades declaradas
    expect(SYSTEM_PROMPT).toMatch(/cível, consumidor, trabalhista e previdenciário/);
    // Sem afirmar especialistas em tudo
    expect(SYSTEM_PROMPT).toMatch(/NUNCA afirme que temos especialistas em todas as áreas/);
  });

  test('generic_v1 instrui nunca recusar área sem citar especialidades da matriz', () => {
    const profile = buildProfileFromSettings({
      office_id: '11111111-1111-4111-8111-111111111111',
      profile_key: 'generic_v1',
      assistant_name: 'Marina',
      office_display_name: 'Silva & Prado Advocacia',
      service_area: 'Direito Civil'
    });
    const sys = renderGenericSystemPrompt(profile);
    const dir = renderGenericAiDirectives(profile, 'REGRA');
    for (const text of [sys, dir]) {
      expect(text).toMatch(/não atua|não pode atuar/i);
      expect(text).toMatch(/mais variadas áreas do Direito/i);
      expect(text).not.toMatch(/Neves|Jhon|Itamaraju|previdenciário|consumidor/i);
    }
    // Com service_area configurada, apresenta como especialidade
    expect(sys).toContain('Direito Civil');
  });

  test('saudação seguida de pergunta NÃO deve ser fragmentada em parágrafos', () => {
    // Incidente real: "Bom dia!\n\nComo posso ajudar você hoje?" — a regra de
    // arejamento foi aplicada até em mensagens de duas frases curtas.
    expect(SYSTEM_PROMPT).toMatch(/Bom dia! Como posso ajudar você hoje\?/);
    expect(SYSTEM_PROMPT).toMatch(/NÃO fragmente mensagens curtas/i);
    expect(SYSTEM_PROMPT).toMatch(/mesma linha/i);
  });

  test('SYSTEM_PROMPT proíbe insistir/justificar saudação quando cliente aponta erro de horário', () => {
    // Incidente real: cliente estranhou "Boa noite" às 16:47 e o bot insistiu
    // "pelo horário aqui já anoiteceu" duas vezes, repetindo "Como posso ajudar".
    expect(SYSTEM_PROMPT).toMatch(/SAUDAÇÃO POR PERÍODO DO DIA/);
    expect(SYSTEM_PROMPT).toMatch(/NÃO insista.*NÃO justifique/s);
    expect(SYSTEM_PROMPT).toMatch(/pelo horário aqui/);

    const sys = renderGenericSystemPrompt(buildProfileFromSettings({
      office_id: '11111111-1111-4111-8111-111111111111',
      profile_key: 'generic_v1',
      assistant_name: 'Marina',
      office_display_name: 'Silva & Prado Advocacia'
    }));
    expect(sys).toMatch(/estranhar a saudação/i);
    expect(sys).toMatch(/não insista nem justifique/i);
    expect(sys).not.toMatch(/Neves|Jhon|Itamaraju/i);
  });
});

describe('Despedidas repetidas e falha de visão', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = { client_name: 'Cliente', intake_data: {} };
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;
    global.__geminiReply = null;
    global.__geminiStatus = null;
    fetchSpy = setupFetchSpy();
  });

  afterEach(() => { fetchSpy.mockRestore(); global.__geminiStatus = null; });

  test('"Obrigado" após despedida com oferta NÃO repete "estamos por aqui/à disposição"', async () => {
    // Incidente real: "Ok" recebeu "...estou à disposição" e o "Obrigado" seguinte
    // respondeu "...estamos por aqui" — a MESMA ideia de fechamento duas vezes.
    global.__testMessages = [
      seedMessage('client', 'text', 'Ok', 120000),
      seedMessage('bot', 'text', 'Que ótimo que ficou claro! Se surgir qualquer questão jurídica, estou à disposição.', 110000)
    ];

    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('Obrigado') });
    await webhookHandler(req, res);

    expect(responseData(res)).toMatchObject({ success: true, thanks: true });
    expect(geminiCalls(fetchSpy).length).toBe(0);
    const last = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body)).filter(b => b.type === 'text').pop();
    expect(last.text.body).toMatch(/nada|imagina|ajudar|prazer/i);
    // Sem oferta de ajuda repetida: a mensagem anterior já fechou assim
    expect(last.text.body).not.toMatch(/estamos por aqui|à disposição|é só chamar|conte conosco|se surgir/i);
  });

  test('"Desculpa" após despedida com oferta também evita repetir o fechamento', async () => {
    global.__testMessages = [
      seedMessage('bot', 'text', 'Sem problemas! Qualquer coisa, é só chamar.', 90000)
    ];
    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('desculpa') });
    await webhookHandler(req, res);
    const last = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body)).filter(b => b.type === 'text').pop();
    expect(last.text.body).not.toMatch(/é só chamar|qualquer coisa|à disposição|conosco/i);
  });

  test('resposta do Gemini com despedida igual à anterior tem o fechamento removido', async () => {
    global.__testMessages = [
      seedMessage('client', 'text', 'Ok', 120000),
      seedMessage('bot', 'text', 'Perfeito! Se surgir qualquer questão jurídica, estamos por aqui.', 110000)
    ];
    // Consentimento já ativo: sem prepend LGPD, o texto medido é a resposta pura.
    global.__testConversation = { client_name: 'Cliente', intake_data: { consent_request_sent_at: '2026-12-20T00:00:00Z', consent_request_status: 'granted' } };
    global.__geminiReply = 'Combinado! Se surgir qualquer questão jurídica, estamos por aqui.';

    const { req, res } = createMocks({ method: 'POST', body: buildTextPayload('Então combinado, muito obrigado pela atenção viu') });
    await webhookHandler(req, res);

    const last = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body)).filter(b => b.type === 'text').pop();
    expect(last.text.body).toContain('Combinado!');
    expect(last.text.body).not.toMatch(/estamos por aqui|se surgir/i);
  });

  test('falha da API Gemini na imagem responde acolhendo + pedindo descrição (sem "não consegui analisar")', async () => {
    global.__testMessages = [
      seedMessage('client', 'text', 'Estou enviando o boleto', 120000)
    ];
    global.__testConversation = { client_name: 'Cliente', intake_data: { consent_request_sent_at: '2026-12-20T00:00:00Z', consent_request_status: 'granted' } };
    global.__geminiStatus = 403; // suspenção de billing/cota do projeto

    const { req, res } = createMocks({ method: 'POST', body: buildImagePayload() });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const last = whatsappCalls(fetchSpy).map(([, init]) => JSON.parse(init.body)).filter(b => b.type === 'text').pop();
    expect(last.text.body).toMatch(/Recebi a sua imagem/i);
    expect(last.text.body).toMatch(/descrever|o que aparece/i);
    expect(last.text.body).not.toMatch(/Não consegui analisar/i);
  });
});

describe('Links enviados pelo cliente', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = { client_name: 'Cliente', intake_data: {} };
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;
    global.__geminiReply = null;
    global.__geminiStatus = null;
    global.__oembedResponse = null;
    global.__oembedStatus = null;
    fetchSpy = setupFetchSpy();
  });

  afterEach(() => fetchSpy.mockRestore());

  test('link do YouTube enriquece o prompt com título/canal via oEmbed', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildTextPayload('Olha esse vídeo https://youtu.be/cN1pRFVcY88?si=ZL2ZrY6rPFCqiXdw que achei')
    });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const calls = geminiCalls(fetchSpy);
    expect(calls.length).toBeGreaterThan(0);
    const body = JSON.parse(calls[0][1].body);
    const promptText = (body.contents?.[0]?.parts || []).map(p => p.text || '').join(' ');
    expect(promptText).toContain('[CONTEXTO DE LINK RECEBIDO]');
    expect(promptText).toContain('YouTube');
    expect(promptText).toContain('Golpe do boleto falso explicado');
    expect(promptText).toContain('Canal Exemplo');
    // A resposta da IA foi enviada normalmente
    expect(whatsappCalls(fetchSpy).length).toBeGreaterThan(0);
  });

  test('link de domínio desconhecido informa a classificação sem fetch externo', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildTextPayload('veja isso https://site-estranho-exemplo.xyz/pagina por favor')
    });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const calls = geminiCalls(fetchSpy);
    expect(calls.length).toBeGreaterThan(0);
    const body = JSON.parse(calls[0][1].body);
    const promptText = (body.contents?.[0]?.parts || []).map(p => p.text || '').join(' ');
    expect(promptText).toContain('[CONTEXTO DE LINK RECEBIDO]');
    expect(promptText).toContain('site-estranho-exemplo.xyz');
    // Sem chamada oEmbed para domínios fora da allowlist (sem SSRF)
    const oembedCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/oembed'));
    expect(oembedCalls.length).toBe(0);
  });

  test('texto sem link não gera bloco de contexto', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildTextPayload('Vim por indicação da Joana. Preciso de ajuda com juros abusivos e parcelas do consórcio Honda')
    });
    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const calls = geminiCalls(fetchSpy);
    expect(calls.length).toBeGreaterThan(0);
    const body = JSON.parse(calls[0][1].body);
    const promptText = (body.contents?.[0]?.parts || []).map(p => p.text || '').join(' ');
    expect(promptText).not.toContain('[CONTEXTO DE LINK RECEBIDO]');
  });

  test('regras de prompt instruem anti-loop e uso do contexto de link', () => {
    expect(SYSTEM_PROMPT).toContain('CONTEXTO JÁ FORNECIDO');
    expect(SYSTEM_PROMPT).toContain('NÃO RE-PERGUNTE');
    expect(SYSTEM_PROMPT).toContain('[CONTEXTO DE LINK RECEBIDO]');
    const full = buildLegacyAiPrimaryFullPrompt({ prompt: 'teste', firstTurn: false, greeting: '' });
    expect(full).toContain('CONTEXTO JÁ FORNECIDO');
    expect(full).toContain('LINKS RECEBIDOS');
  });
});
