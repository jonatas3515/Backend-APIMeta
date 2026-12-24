import { createGoogleEvent, updateGoogleEvent, deleteGoogleEvent } from '../lib/googleCalendar';

jest.mock('../lib/encryption', () => ({
  encrypt: jest.fn((value) => `enc:${value}`),
  decrypt: jest.fn((value) => value === 'enc-refresh' ? 'plain-refresh' : 'plain-access')
}));

function response(status, payload = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  };
}

function makeSupabase(integration) {
  const updates = [];
  const chain = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    update: jest.fn((payload) => {
      updates.push(payload);
      return chain;
    }),
    single: jest.fn(async () => ({ data: integration, error: null }))
  };

  return {
    updates,
    from: jest.fn(() => chain)
  };
}

function activeIntegration() {
  return {
    id: 'int-1',
    user_id: 'user-1',
    provider: 'google',
    is_active: true,
    expires_at: '2999-01-01T00:00:00.000Z',
    access_token_encrypted: 'enc-access',
    refresh_token_encrypted: 'enc-refresh'
  };
}

const EVENT = {
  title: 'Prazo judicial',
  description: '',
  event_date: '2099-01-10',
  event_time: null
};

describe('googleCalendar - resiliência de autenticação e erros transitórios', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.GOOGLE_CLIENT_ID = 'gid';
    process.env.GOOGLE_CLIENT_SECRET = 'gsecret';
  });

  test('403 rateLimitExceeded não desativa integração e grava motivo real sanitizado', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest.fn(async () => response(403, {
      error: {
        code: 403,
        message: 'Quota exceeded for quota metric access_token=plain-access refresh_token=plain-refresh {"client_secret":"plain-secret"}',
        errors: [{ reason: 'rateLimitExceeded', message: 'Quota exceeded for quota metric access_token=plain-access refresh_token=plain-refresh {"client_secret":"plain-secret"}' }]
      }
    }));

    await expect(createGoogleEvent({ supabaseAdmin, userId: 'user-1', event: EVENT }))
      .rejects.toMatchObject({ code: 'GOOGLE_RATE_LIMITED', transient: true });

    expect(supabaseAdmin.updates.some((u) => u.is_active === false)).toBe(false);
    const syncErrorUpdate = supabaseAdmin.updates.find((u) => u.last_sync_error);
    expect(syncErrorUpdate).toBeTruthy();
    expect(syncErrorUpdate.last_sync_error).toContain('rateLimitExceeded');
    expect(syncErrorUpdate.last_sync_error).toContain('Quota exceeded');
    expect(syncErrorUpdate.last_sync_error).not.toContain('plain-refresh');
    expect(syncErrorUpdate.last_sync_error).not.toContain('plain-access');
    expect(syncErrorUpdate.last_sync_error).not.toContain('plain-secret');
  });

  test('nenhum 403 desativa integração nas operações de criar, atualizar ou excluir', async () => {
    const operations = [
      (client) => createGoogleEvent({ supabaseAdmin: client, userId: 'user-1', event: EVENT }),
      (client) => updateGoogleEvent({ supabaseAdmin: client, userId: 'user-1', eventId: 'evt-1', event: EVENT }),
      (client) => deleteGoogleEvent({ supabaseAdmin: client, userId: 'user-1', eventId: 'evt-1' })
    ];

    for (const operation of operations) {
      const supabaseAdmin = makeSupabase(activeIntegration());
      global.fetch = jest.fn(async () => response(403, {
        error: {
          code: 403,
          message: 'The request cannot be completed because you have exceeded your rate limit.',
          errors: [{ reason: 'userRateLimitExceeded', message: 'User rate limit exceeded' }]
        }
      }));

      await expect(operation(supabaseAdmin)).rejects.toMatchObject({ code: 'GOOGLE_RATE_LIMITED', transient: true });
      expect(supabaseAdmin.updates.some((u) => u.is_active === false)).toBe(false);
      expect(supabaseAdmin.updates.some((u) => u.last_sync_error?.includes('userRateLimitExceeded'))).toBe(true);
    }
  });

  test('401 renova o access token uma vez e repete a criação com sucesso', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    const calendarCalls = [];

    global.fetch = jest.fn(async (url, options = {}) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return response(200, { access_token: 'new-access', expires_in: 3600 });
      }

      calendarCalls.push({ url, options });
      if (calendarCalls.length === 1) {
        return response(401, {
          error: { code: 401, message: 'Invalid Credentials' }
        });
      }
      return response(200, { id: 'g-event-1', htmlLink: 'https://calendar.test/e1' });
    });

    const result = await createGoogleEvent({ supabaseAdmin, userId: 'user-1', event: EVENT });

    expect(result).toEqual({ id: 'g-event-1', htmlLink: 'https://calendar.test/e1', meetLink: null });
    expect(calendarCalls).toHaveLength(2);
    expect(calendarCalls[0].options.headers.Authorization).toBe('Bearer plain-access');
    expect(calendarCalls[1].options.headers.Authorization).toBe('Bearer new-access');
    expect(supabaseAdmin.updates.some((u) => u.access_token_encrypted === 'enc:new-access')).toBe(true);
    expect(supabaseAdmin.updates.some((u) => u.is_active === false)).toBe(false);
  });

  test('falha transitória ao renovar token não desativa integração e registra motivo real', async () => {
    const integration = {
      ...activeIntegration(),
      expires_at: '2020-01-01T00:00:00.000Z'
    };
    const supabaseAdmin = makeSupabase(integration);

    global.fetch = jest.fn(async () => response(500, {
      error: 'backendError',
      error_description: 'Backend failure while refreshing token'
    }));

    await expect(createGoogleEvent({ supabaseAdmin, userId: 'user-1', event: EVENT }))
      .rejects.toThrow('Backend failure while refreshing token');

    expect(supabaseAdmin.updates.some((u) => u.is_active === false)).toBe(false);
    const syncErrorUpdate = supabaseAdmin.updates.find((u) => u.last_sync_error);
    expect(syncErrorUpdate?.last_sync_error).toContain('Backend failure while refreshing token');
  });

  test('401 persistente após refresh desativa com a razão real do Google, não texto genérico', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());

    global.fetch = jest.fn(async (url) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return response(200, { access_token: 'new-access', expires_in: 3600 });
      }
      return response(401, {
        error: { code: 401, message: 'Invalid Credentials' }
      });
    });

    await expect(createGoogleEvent({ supabaseAdmin, userId: 'user-1', event: EVENT }))
      .rejects.toMatchObject({ code: 'GOOGLE_AUTH_REQUIRED', reconnect: true });

    const invalidUpdate = supabaseAdmin.updates.find((u) => u.is_active === false);
    expect(invalidUpdate).toBeTruthy();
    expect(invalidUpdate.last_sync_error).toContain('Invalid Credentials');
    expect(invalidUpdate.last_sync_error).not.toBe('Token inválido ou revogado');
  });
});
