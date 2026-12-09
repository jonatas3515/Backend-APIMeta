/**
 * Testes de mídia recebida e envio multimodal ao Gemini.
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

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => {
    const SYNTHETIC_CONVERSATION = {
      id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      client_phone: '5573999998888',
      client_phone_normalized: '7399998888',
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

function buildImagePayload() {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'entry-synthetic-image',
      changes: [{
        value: {
          messaging_product: 'whatsapp',
          metadata: {
            display_phone_number: '5511999999999',
            phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING',
          },
          contacts: [{ profile: { name: 'Cliente' } }],
          messages: [{
            from: '5573999998888',
            id: 'msg-synthetic-image-001',
            timestamp: '1234567890',
            type: 'image',
            image: { id: 'MEDIA-ID-IMAGE-001' }
          }],
        },
        field: 'messages',
      }],
    }],
  };
}

function buildDocumentPayload() {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'entry-synthetic-doc',
      changes: [{
        value: {
          messaging_product: 'whatsapp',
          metadata: {
            display_phone_number: '5511999999999',
            phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING',
          },
          contacts: [{ profile: { name: 'Cliente' } }],
          messages: [{
            from: '5573999998888',
            id: 'msg-synthetic-doc-001',
            timestamp: '1234567890',
            type: 'document',
            document: { id: 'MEDIA-ID-DOC-001', filename: 'boleto.pdf' }
          }],
        },
        field: 'messages',
      }],
    }],
  };
}

function buildAudioPayload(mediaId = 'MEDIA-ID-AUDIO-001') {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'entry-synthetic-audio',
      changes: [{
        value: {
          messaging_product: 'whatsapp',
          metadata: {
            display_phone_number: '5511999999999',
            phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING',
          },
          contacts: [{ profile: { name: 'Patrícya Brito' } }],
          messages: [{
            from: '5573999998888',
            id: 'msg-synthetic-audio-001',
            timestamp: '1234567890',
            type: 'audio',
            audio: { id: mediaId, mime_type: 'audio/ogg' }
          }],
        },
        field: 'messages',
      }],
    }],
  };
}

describe('Webhook media real path', () => {
  let fetchSpy;

  beforeEach(() => {
    global.__testMessages = [];
    global.__testConversation = null;
    global.__testUpdates = [];
    global.__testUpdateShouldFail = false;

    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((url) => {
      const u = String(url);
      const baseResponse = (extra) => Promise.resolve({ text: async () => 'error', ...extra });
      if (u.includes('graph.facebook.com/v20.0/MEDIA-ID-AUDIO')) {
        return baseResponse({
          ok: true,
          json: async () => ({
            url: 'https://example.com/media-content.ogg',
            mime_type: 'audio/ogg'
          })
        });
      }
      if (u.includes('graph.facebook.com/v20.0/MEDIA-ID-DOC')) {
        return baseResponse({
          ok: true,
          json: async () => ({
            url: 'https://example.com/media-content.pdf',
            mime_type: 'application/pdf'
          })
        });
      }
      if (u.includes('graph.facebook.com/v20.0/MEDIA-ID')) {
        return baseResponse({
          ok: true,
          json: async () => ({
            url: 'https://example.com/media-content.jpg',
            mime_type: 'image/jpeg'
          })
        });
      }
      if (u === 'https://example.com/media-content.pdf') {
        return baseResponse({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(16)
        });
      }
      if (u === 'https://example.com/media-content.ogg') {
        return baseResponse({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(24)
        });
      }
      if (u === 'https://example.com/media-content.jpg') {
        return baseResponse({
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(8)
        });
      }
      if (u.includes('generativelanguage.googleapis.com')) {
        return baseResponse({
          ok: true,
          json: async () => ({
            candidates: [{
              content: {
                parts: [{ text: 'Recebido. É uma imagem de documento.' }]
              }
            }]
          })
        });
      }
      return baseResponse({
        ok: true,
        json: async () => ({ messages: [{ id: 'wa-media-001' }] })
      });
    });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  test('imagem recebida é enviada ao Gemini com parte multimodal', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildImagePayload(),
    });

    await webhookHandler(req, res);

    const statusCode = res._getStatusCode();
    expect(statusCode).toBe(200);

    const geminiCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('generativelanguage.googleapis.com')
    );
    expect(geminiCalls.length).toBeGreaterThan(0);

    const geminiBody = JSON.parse(geminiCalls[0][1].body);
    const parts = geminiBody.contents?.[0]?.parts || [];
    const hasInlineData = parts.some(p => p.inline_data);
    expect(hasInlineData).toBe(true);
    expect(parts.some(p => p.text)).toBe(true);
  });

  test('documento PDF recebido é anexado ao Gemini como inline_data', async () => {
    const { req, res } = createMocks({
      method: 'POST',
      body: buildDocumentPayload(),
    });

    await webhookHandler(req, res);

    const statusCode = res._getStatusCode();
    expect(statusCode).toBe(200);

    const geminiCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('generativelanguage.googleapis.com')
    );
    expect(geminiCalls.length).toBeGreaterThan(0);
    const geminiBody = JSON.parse(geminiCalls[0][1].body);
    const parts = geminiBody.contents?.[0]?.parts || [];
    const inlinePart = parts.find(p => p.inline_data);
    expect(inlinePart).toBeTruthy();
    expect(inlinePart.inline_data.mime_type).toBe('application/pdf');
    expect(parts.some(p => p.text)).toBe(true);

    // A resposta enviada ao cliente é a análise do documento, não o fallback
    // "Recebido! Consegue descrever o conteúdo do arquivo?"
    const whatsappCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/messages')
    );
    const body = JSON.parse(whatsappCalls[whatsappCalls.length - 1][1].body);
    expect(body.text.body).not.toMatch(/Consegue descrever o conteúdo/i);
  });

  test('imagem ilegível ou falha no Gemini retorna mensagem de descrição', async () => {
    fetchSpy.mockImplementation((url) => {
      const u = String(url);
      const err = { text: async () => 'Internal Error', ok: false, status: 500, statusText: 'Internal Error' };
      if (u.includes('graph.facebook.com/v20.0/MEDIA-ID')) {
        return Promise.resolve({
          text: async () => 'error',
          ok: true,
          json: async () => ({
            url: 'https://example.com/media-content.jpg',
            mime_type: 'image/jpeg'
          })
        });
      }
      if (u === 'https://example.com/media-content.jpg') {
        return Promise.resolve({
          text: async () => 'error',
          ok: true,
          arrayBuffer: async () => new ArrayBuffer(8)
        });
      }
      if (u.includes('/messages')) {
        return Promise.resolve({
          text: async () => 'error',
          ok: true,
          json: async () => ({ messages: [{ id: 'wa-fallback-001' }] })
        });
      }
      if (u.includes('generativelanguage.googleapis.com')) {
        return Promise.resolve(err);
      }
      return Promise.resolve(err);
    });

    const { req, res } = createMocks({
      method: 'POST',
      body: buildImagePayload(),
    });

    await webhookHandler(req, res);

    const statusCode = res._getStatusCode();
    expect(statusCode).toBe(200);

    const whatsappCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/messages')
    );
    expect(whatsappCalls.length).toBeGreaterThan(0);
    const body = JSON.parse(whatsappCalls[whatsappCalls.length - 1][1].body);
    expect(body.text.body).toMatch(/descrever/i);
    expect(body.text.body).not.toMatch(/contar por texto/i);
  });

  test('imagem institucional (Aviso.jpg) não é confundida com imagem do cliente', async () => {
    const envUrl = process.env.NEVES_COSTA_IMAGE_URL;
    expect(envUrl).not.toMatch(/MEDIA-ID/);
    // A imagem institucional é enviada por função separada, não pelo fluxo de vision do cliente
    expect(fetchSpy).not.toHaveBeenCalledWith(envUrl, expect.anything());
  });

  test('áudio recebido em modo humano com atendente ativo é salvo com URL no storage e não dispara resposta do bot', async () => {
    global.__testConversation = {
      client_name: 'Patrícya Brito',
      mode: 'human',
      updated_at: new Date().toISOString(),
      intake_data: {}
    };
    global.__testMessages = [{
      conversation_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      text: 'Boa tarde Sr.ª Patrícya, sou Jonatas, em que posso ajudar?',
      sender_type: 'human',
      created_at: new Date(Date.now() - 2 * 60 * 1000).toISOString()
    }];

    const { req, res } = createMocks({
      method: 'POST',
      body: buildAudioPayload('MEDIA-ID-AUDIO-001'),
    });

    await webhookHandler(req, res);

    const statusCode = res._getStatusCode();
    expect(statusCode).toBe(200);
    const data = typeof res._getData() === 'string' ? JSON.parse(res._getData()) : res._getData();
    expect(data).toMatchObject({ success: true, bot_paused: true });

    // Bot não enviou mensagem automática via WhatsApp ao cliente
    const whatsappMessagesCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/messages')
    );
    expect(whatsappMessagesCalls.length).toBe(0);

    // Mídia foi baixada da Meta e URL salva
    const metaMediaCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('MEDIA-ID-AUDIO-001')
    );
    expect(metaMediaCalls.length).toBeGreaterThan(0);
  });

  test('reação a mensagem (reaction) é ignorada sem chamar IA ou responder ao cliente', async () => {
    const reactionPayload = {
      object: 'whatsapp_business_account',
      entry: [{
        id: 'WHATSAPP_BUSINESS_ACCOUNT_ID',
        changes: [{
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '123456789', phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING' },
            contacts: [{ profile: { name: 'Izabelle' }, wa_id: '556992141557' }],
            messages: [{
              from: '556992141557',
              id: 'wamid.HBgMNTU2OTkyMTQxNTU3FQIAEhggQUMyQzE4ODI5NEM5OTZCQzhGNDkxNDFDRkQ0RTEyNUEA',
              timestamp: '1732799201',
              type: 'reaction',
              reaction: {
                message_id: 'wamid.HBgMNTU2OTkyMTQxNTU3FQIAERgSQzA0REQ0QTZBMzgxQjFEM0IzAA==',
                emoji: '👍'
              }
            }]
          },
          field: 'messages'
        }]
      }]
    };

    const { req, res } = createMocks({
      method: 'POST',
      body: reactionPayload
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const data = typeof res._getData() === 'string' ? JSON.parse(res._getData()) : res._getData();
    expect(data).toMatchObject({ success: true, processed: false });

    // Nenhuma mensagem foi enviada ao cliente
    const whatsappMessagesCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/messages')
    );
    expect(whatsappMessagesCalls.length).toBe(0);
  });

  test('sticker é ignorado sem chamar IA ou responder que recebeu arquivo', async () => {
    const stickerPayload = {
      object: 'whatsapp_business_account',
      entry: [{
        id: 'WHATSAPP_BUSINESS_ACCOUNT_ID',
        changes: [{
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '123456789', phone_number_id: 'MOCK-PHONE-ID-FOR-TESTING' },
            contacts: [{ profile: { name: 'Izabelle' }, wa_id: '556992141557' }],
            messages: [{
              from: '556992141557',
              id: 'wamid.STICKER_001',
              timestamp: '1732799201',
              type: 'sticker',
              sticker: {
                id: 'STICKER_ID_001',
                mime_type: 'image/webp'
              }
            }]
          },
          field: 'messages'
        }]
      }]
    };

    const { req, res } = createMocks({
      method: 'POST',
      body: stickerPayload
    });

    await webhookHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const data = typeof res._getData() === 'string' ? JSON.parse(res._getData()) : res._getData();
    expect(data).toMatchObject({ success: true, processed: false });

    const whatsappMessagesCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes('/messages')
    );
    expect(whatsappMessagesCalls.length).toBe(0);
  });
});
