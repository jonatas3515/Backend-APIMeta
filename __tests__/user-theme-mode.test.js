/**
 * Testes - theme_mode por usuário (Etapa Tema 1)
 * Cobre o helper lib/themeMode e a API /api/user-preferences
 * (validação estrita 'dark' | 'light').
 */

import { normalizeThemeMode, applyThemeMode } from '../lib/themeMode';

function supabaseBuilder() {
  const chain = {
    from: jest.fn(() => chain),
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    update: jest.fn((payload) => {
      global.__supabaseUpdate = payload;
      return chain;
    }),
    single: jest.fn(() => chain),
    then: (onFulfilled) => {
      const next = global.__supabaseQueue ? global.__supabaseQueue.shift() : { data: null, error: null };
      return onFulfilled ? onFulfilled(next) : Promise.resolve(next);
    }
  };
  return chain;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => supabaseBuilder())
}));

jest.mock('../lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = req.__testUser || { role: 'advogado', id: 'user-1' };
    return fn(req, res);
  }
}));

const handler = require('../pages/api/user-preferences').default;
const { createMocks } = require('node-mocks-http');

describe('normalizeThemeMode', () => {
  test('aceita dark e light', () => {
    expect(normalizeThemeMode('dark')).toBe('dark');
    expect(normalizeThemeMode('light')).toBe('light');
  });

  test('fallback para light em valores inválidos', () => {
    expect(normalizeThemeMode('blue')).toBe('light');
    expect(normalizeThemeMode('')).toBe('light');
    expect(normalizeThemeMode(null)).toBe('light');
    expect(normalizeThemeMode(undefined)).toBe('light');
  });
});

describe('applyThemeMode', () => {
  test('aplica data-theme no documentElement', () => {
    applyThemeMode('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    applyThemeMode('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('PATCH /api/user-preferences - theme_mode', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.__supabaseQueue = [];
    global.__supabaseUpdate = undefined;
  });

  test('rejeita theme_mode inválido com 400', async () => {
    const { req, res } = createMocks({
      method: 'PATCH',
      body: { theme_mode: 'pink' }
    });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(400);
    expect(global.__supabaseUpdate).toBeUndefined();
  });

  test('rejeita theme_mode como número com 400', async () => {
    const { req, res } = createMocks({
      method: 'PATCH',
      body: { theme_mode: 1 }
    });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('rejeita PATCH sem nenhuma preferência com 400', async () => {
    const { req, res } = createMocks({
      method: 'PATCH',
      body: {}
    });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('aceita theme_mode=light e persiste', async () => {
    global.__supabaseQueue = [{ data: { preferred_legal_area: null, theme_mode: 'light' }, error: null }];
    const { req, res } = createMocks({
      method: 'PATCH',
      body: { theme_mode: 'light' }
    });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(global.__supabaseUpdate).toEqual({ theme_mode: 'light' });
    expect(JSON.parse(res._getData()).theme_mode).toBe('light');
  });

  test('PATCH de preferred_legal_area não altera theme_mode', async () => {
    global.__supabaseQueue = [{ data: { preferred_legal_area: 'civil', theme_mode: 'dark' }, error: null }];
    const { req, res } = createMocks({
      method: 'PATCH',
      body: { preferred_legal_area: 'civil' }
    });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(global.__supabaseUpdate).toEqual({ preferred_legal_area: 'civil' });
  });

  test('GET retorna theme_mode do usuário', async () => {
    global.__supabaseQueue = [{ data: { preferred_legal_area: 'civil', theme_mode: 'light' }, error: null }];
    const { req, res } = createMocks({ method: 'GET' });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(200);
    const body = JSON.parse(res._getData());
    expect(body.theme_mode).toBe('light');
    expect(body.preferred_legal_area).toBe('civil');
  });
});
