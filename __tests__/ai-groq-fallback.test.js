// Fallback Groq: só é chamado quando os dois modelos Gemini falham
// E somente se GROQ_API_KEY estiver configurada (free tier, opcional).

const { askGemini, askGeminiJson } = require('../lib/ai');

const GEMINI_RE = /generativelanguage\.googleapis\.com/;
const GROQ_RE = /api\.groq\.com/;

const gemini503 = { ok: false, status: 503, statusText: 'Service Unavailable', text: async () => '' };

function geminiDown(url) {
  if (GEMINI_RE.test(url)) return Promise.resolve(gemini503);
  return Promise.reject(new Error('unexpected url ' + url));
}

function groqOk(text) {
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content: text } }] })
  };
}

beforeEach(() => {
  jest.restoreAllMocks();
  delete process.env.GROQ_API_KEY;
});

describe('askGemini — fallback Groq', () => {
  test('sem GROQ_API_KEY: erro original do Gemini propaga (comportamento atual)', async () => {
    global.fetch = jest.fn(geminiDown);
    await expect(askGemini('Olá', '', null)).rejects.toThrow('Gemini');
    expect(global.fetch).not.toHaveBeenCalledWith(GROQ_API_URL_MATCH, expect.anything());
  });

  test('com GROQ_API_KEY: Gemini falha 2x → Groq responde', async () => {
    process.env.GROQ_API_KEY = 'gsk_test';
    global.fetch = jest.fn((url) => {
      if (GEMINI_RE.test(url)) return Promise.resolve(gemini503);
      if (GROQ_RE.test(url)) return Promise.resolve(groqOk('resposta do groq'));
      return Promise.reject(new Error('unexpected'));
    });
    const text = await askGemini('Olá, preciso de advogado', '', null);
    expect(typeof text).toBe('string');
    expect(text.length).toBeGreaterThan(0);
    const groqCalls = global.fetch.mock.calls.filter(([url]) => GROQ_RE.test(url));
    expect(groqCalls.length).toBe(1);
    const body = JSON.parse(groqCalls[0][1].body);
    expect(body.model).toBe('llama-3.3-70b-versatile');
    expect(body.messages[0].role).toBe('system');
  });

  test('Groq também falha → erro original do Gemini propaga', async () => {
    process.env.GROQ_API_KEY = 'gsk_test';
    global.fetch = jest.fn((url) => {
      if (GEMINI_RE.test(url)) return Promise.resolve(gemini503);
      if (GROQ_RE.test(url)) return Promise.resolve({ ok: false, status: 429 });
      return Promise.reject(new Error('unexpected'));
    });
    await expect(askGemini('Olá', '', null)).rejects.toThrow('Gemini');
  });
});

describe('askGeminiJson — fallback Groq', () => {
  test('Gemini primário+fallback falham → Groq devolve texto', async () => {
    process.env.GROQ_API_KEY = 'gsk_test';
    global.fetch = jest.fn((url) => {
      if (GEMINI_RE.test(url)) return Promise.resolve(gemini503);
      if (GROQ_RE.test(url)) return Promise.resolve(groqOk('{"ok":true}'));
      return Promise.reject(new Error('unexpected'));
    });
    const text = await askGeminiJson('retorne json');
    expect(text).toBe('{"ok":true}');
  });

  test('sem GROQ_API_KEY: erro de indisponibilidade propaga', async () => {
    global.fetch = jest.fn(geminiDown);
    await expect(askGeminiJson('x')).rejects.toThrow('indisponível');
  });
});

const GROQ_API_URL_MATCH = 'https://api.groq.com/openai/v1/chat/completions';
