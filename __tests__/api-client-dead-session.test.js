/**
 * apiClient — sessão morta no servidor (401 persistente)
 * Quando o retry pós-401 também falha, a sessão local deve ser encerrada
 * (signOut) para a UI voltar ao login em vez de travar carregando.
 */

const mockSignOut = jest.fn().mockResolvedValue({ error: null });
const mockGetSession = jest.fn().mockResolvedValue({
  data: { session: { access_token: 'jwt-stale', expires_at: Math.floor(Date.now() / 1000) + 3600 } },
  error: null
});

jest.mock('../lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
      signOut: () => mockSignOut(),
      refreshSession: jest.fn().mockResolvedValue({ data: { session: null }, error: null })
    }
  }
}));

// lib/api é mockado globalmente no jest.setup — aqui testamos a implementação real
jest.unmock('../lib/api');

import { apiCall, apiJson } from '../lib/apiClient';
import { __resetDeadSessionGuard } from '../lib/api';

function makeResponse(status, body = {}) {
  const text = JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(text)
  };
}

const response401 = () => Promise.resolve(makeResponse(401, { error: 'Sessão não encontrada' }));

beforeEach(() => {
  mockSignOut.mockClear();
  mockGetSession.mockClear();
  __resetDeadSessionGuard();
  global.fetch = jest.fn();
});

describe('apiClient — sessão morta', () => {
  test('401 seguido de 401 encerra a sessão local', async () => {
    global.fetch.mockImplementation(response401);
    await expect(apiJson('/api/admin/metrics')).rejects.toMatchObject({ status: 401 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  test('rajada de 401s (Promise.all) encerra a sessão uma única vez', async () => {
    global.fetch.mockImplementation(response401);
    const calls = Array.from({ length: 6 }, (_, i) => apiJson(`/api/x${i}`).catch((e) => e));
    await Promise.all(calls);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  test('401 recuperado no retry NÃO encerra a sessão', async () => {
    global.fetch
      .mockImplementationOnce(response401)
      .mockImplementationOnce(() => Promise.resolve(makeResponse(200, { ok: true })));
    const data = await apiJson('/api/ok');
    expect(data).toEqual({ ok: true });
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  test('respostas não-401 não encerram a sessão', async () => {
    global.fetch.mockImplementation(() =>
      Promise.resolve(makeResponse(403, { error: 'Proibido' }))
    );
    await expect(apiJson('/api/x')).rejects.toMatchObject({ status: 403 });
    expect(mockSignOut).not.toHaveBeenCalled();
  });
});
