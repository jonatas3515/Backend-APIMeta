/**
 * Google Meet (conferenceData) na sincronização com o Google Calendar.
 * - createGoogleEvent/updateGoogleEvent enviam createRequest quando event.meet
 * - update usa PATCH para preservar conferenceData existente
 * - syncInternalEventToGoogle propaga a flag e persiste meet_enabled/meet_link
 * - /api/calendar-integrations/sync-event repassa `meet` do corpo da requisição
 */

import { createMocks } from 'node-mocks-http';

jest.mock('../lib/encryption', () => ({
  encrypt: jest.fn((value) => `enc:${value}`),
  decrypt: jest.fn((value) => `plain-${value}`)
}));

// Este arquivo cobre 3 camadas: o módulo real do Google, o core real de sync
// (com googleCalendar mockado) e o endpoint (com calendarSyncCore mockado).
// jest.requireActual permite usar a implementação real mesmo com jest.mock ativo.
const { createGoogleEvent, updateGoogleEvent } = jest.requireActual('../lib/googleCalendar');

function response(status, payload = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function makeSupabase(integration) {
  const chain = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    update: jest.fn(() => chain),
    single: jest.fn(async () => ({ data: integration, error: null }))
  };
  return { from: jest.fn(() => chain) };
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
  title: 'Consulta com cliente',
  description: '',
  event_date: '2099-01-10',
  event_time: '10:00'
};

describe('googleCalendar - Google Meet (conferenceData)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.GOOGLE_CLIENT_ID = 'gid';
    process.env.GOOGLE_CLIENT_SECRET = 'gsecret';
  });

  test('create com meet envia conferenceDataVersion=1 e createRequest, retorna hangoutLink', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest.fn(async () => response(200, {
      id: 'evt-1',
      htmlLink: 'https://cal/evt-1',
      hangoutLink: 'https://meet.google.com/abc-defg-hij',
      conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }] }
    }));

    const result = await createGoogleEvent({
      supabaseAdmin, userId: 'user-1', event: { ...EVENT, meet: true }
    });

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toContain('conferenceDataVersion=1');
    const body = JSON.parse(options.body);
    expect(body.conferenceData.createRequest.conferenceSolutionKey.type).toBe('hangoutsMeet');
    expect(body.conferenceData.createRequest.requestId).toBeTruthy();
    expect(result.meetLink).toBe('https://meet.google.com/abc-defg-hij');
  });

  test('create sem meet não envia conferenceData', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest.fn(async () => response(200, { id: 'evt-2', htmlLink: 'https://cal/evt-2' }));

    const result = await createGoogleEvent({ supabaseAdmin, userId: 'user-1', event: EVENT });

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).not.toContain('conferenceDataVersion');
    expect(JSON.parse(options.body).conferenceData).toBeUndefined();
    expect(result.meetLink).toBeNull();
  });

  test('create com meet usa entryPoints quando hangoutLink vem ausente', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest.fn(async () => response(200, {
      id: 'evt-3',
      conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/xyz-uvwx-rst' }] }
    }));

    const result = await createGoogleEvent({
      supabaseAdmin, userId: 'user-1', event: { ...EVENT, meet: true }
    });

    expect(result.meetLink).toBe('https://meet.google.com/xyz-uvwx-rst');
    expect(global.fetch).toHaveBeenCalledTimes(1); // sem poll extra
  });

  test('create com meet faz poll quando a sala ainda está pendente', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(response(200, {
        id: 'evt-4',
        conferenceData: { createRequest: { status: { statusCode: 'pending' } } }
      }))
      .mockResolvedValueOnce(response(200, {
        id: 'evt-4',
        hangoutLink: 'https://meet.google.com/pol-led-room'
      }));

    const result = await createGoogleEvent({
      supabaseAdmin, userId: 'user-1', event: { ...EVENT, meet: true }
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[1][0]).toContain('/events/evt-4?conferenceDataVersion=1');
    expect(result.meetLink).toBe('https://meet.google.com/pol-led-room');
  });

  test('update usa PATCH e envia createRequest apenas com meet', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest.fn(async () => response(200, {
      id: 'evt-5',
      hangoutLink: 'https://meet.google.com/upd-room-123'
    }));

    const result = await updateGoogleEvent({
      supabaseAdmin, userId: 'user-1', eventId: 'evt-5', event: { ...EVENT, meet: true }
    });

    const [url, options] = global.fetch.mock.calls[0];
    expect(options.method).toBe('PATCH');
    expect(url).toContain('conferenceDataVersion=1');
    expect(JSON.parse(options.body).conferenceData.createRequest).toBeTruthy();
    expect(result.meetLink).toBe('https://meet.google.com/upd-room-123');
  });

  test('update sem meet usa PATCH sem conferenceData (preserva sala existente)', async () => {
    const supabaseAdmin = makeSupabase(activeIntegration());
    global.fetch = jest.fn(async () => response(200, { id: 'evt-6' }));

    const result = await updateGoogleEvent({
      supabaseAdmin, userId: 'user-1', eventId: 'evt-6', event: EVENT
    });

    const [url, options] = global.fetch.mock.calls[0];
    expect(options.method).toBe('PATCH');
    expect(url).not.toContain('conferenceDataVersion');
    expect(JSON.parse(options.body).conferenceData).toBeUndefined();
    expect(result.meetLink).toBeNull();
  });
});

// ============================================================================
// calendarSyncCore — propagação da flag e persistência na vinculação
// ============================================================================

const mockCreateGoogleEvent = jest.fn(async () => ({ id: 'ext-1', htmlLink: 'https://cal/e', meetLink: null }));
const mockUpdateGoogleEvent = jest.fn(async () => ({ id: 'ext-1', htmlLink: 'https://cal/e', meetLink: null }));
const mockDeleteGoogleEvent = jest.fn(async () => ({ success: true }));

jest.mock('../lib/googleCalendar', () => ({
  createGoogleEvent: (...args) => mockCreateGoogleEvent(...args),
  updateGoogleEvent: (...args) => mockUpdateGoogleEvent(...args),
  deleteGoogleEvent: (...args) => mockDeleteGoogleEvent(...args),
  getValidAccessToken: jest.fn(),
  markIntegrationInvalid: jest.fn()
}));

function chainFor({ singleValue = { data: null, error: null } } = {}) {
  const c = {};
  ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'update', 'upsert', 'delete', 'insert']
    .forEach((m) => { c[m] = jest.fn(() => c); });
  c.single = jest.fn(() => Promise.resolve(singleValue));
  c.maybeSingle = jest.fn(() => Promise.resolve(singleValue));
  return c;
}

// Core real de sincronização; seu import interno de googleCalendar resolve o mock acima.
const { syncInternalEventToGoogle } = jest.requireActual('../lib/calendarSyncCore');

describe('calendarSyncCore - propagação da flag Meet', () => {
  let upserts;
  let supabaseAdmin;

  const internalEvent = {
    id: 'evt-int-1',
    event_date: '2099-01-10',
    event_time: '10:00',
    event_type: 'reuniao',
    description: 'Consulta com cliente'
  };

  function setup(existingSync) {
    upserts = [];
    const caseEventsChain = chainFor({ singleValue: { data: internalEvent, error: null } });
    const syncChain = chainFor({ singleValue: { data: existingSync, error: existingSync ? null : { code: 'PGRST116' } } });
    syncChain.upsert = jest.fn((payload) => { upserts.push(payload); return syncChain; });

    supabaseAdmin = {
      from: jest.fn((table) => (table === 'calendar_synced_events' ? syncChain : caseEventsChain))
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateGoogleEvent.mockResolvedValue({ id: 'ext-1', htmlLink: 'https://cal/e', meetLink: null });
    mockUpdateGoogleEvent.mockResolvedValue({ id: 'ext-1', htmlLink: 'https://cal/e', meetLink: null });
  });

  test('meet:true gera sala e persiste meet_enabled + meet_link na vinculação', async () => {
    setup(null);
    mockCreateGoogleEvent.mockResolvedValue({
      id: 'ext-meet', htmlLink: 'https://cal/e', meetLink: 'https://meet.google.com/aaa-bbbb-ccc'
    });

    const result = await syncInternalEventToGoogle({
      supabaseAdmin, userId: 'user-1', eventId: 'evt-int-1', internalTable: 'case_events', meet: true
    });

    expect(mockCreateGoogleEvent).toHaveBeenCalledTimes(1);
    expect(mockCreateGoogleEvent.mock.calls[0][0].event.meet).toBe(true);
    expect(result.meet_link).toBe('https://meet.google.com/aaa-bbbb-ccc');
    expect(upserts[0]).toMatchObject({ meet_enabled: true, meet_link: 'https://meet.google.com/aaa-bbbb-ccc' });
  });

  test('meet undefined preserva meet_enabled da vinculação existente', async () => {
    setup({ external_event_id: 'ext-1', meet_enabled: true, meet_link: 'https://meet.google.com/old-link-1' });
    mockUpdateGoogleEvent.mockResolvedValue({ id: 'ext-1', htmlLink: 'https://cal/e', meetLink: null });

    const result = await syncInternalEventToGoogle({
      supabaseAdmin, userId: 'user-1', eventId: 'evt-int-1', internalTable: 'case_events'
    });

    expect(mockUpdateGoogleEvent).toHaveBeenCalledTimes(1);
    expect(mockUpdateGoogleEvent.mock.calls[0][0].event.meet).toBe(true);
    // resposta sem meetLink novo → mantém o link já conhecido
    expect(result.meet_link).toBe('https://meet.google.com/old-link-1');
    expect(upserts[0]).toMatchObject({ meet_enabled: true, meet_link: 'https://meet.google.com/old-link-1' });
  });

  test('meet:false explícito não solicita sala e marca meet_enabled=false', async () => {
    setup({ external_event_id: 'ext-1', meet_enabled: true, meet_link: 'https://meet.google.com/old-link-1' });

    await syncInternalEventToGoogle({
      supabaseAdmin, userId: 'user-1', eventId: 'evt-int-1', internalTable: 'case_events', meet: false
    });

    expect(mockUpdateGoogleEvent.mock.calls[0][0].event.meet).toBe(false);
    // link permanece na vinculação (a sala continua existindo no Google)
    expect(upserts[0]).toMatchObject({ meet_enabled: false, meet_link: 'https://meet.google.com/old-link-1' });
  });
});

// ============================================================================
// /api/calendar-integrations/sync-event — repasse do campo `meet`
// ============================================================================

const mockSyncInternal = jest.fn(async () => ({ action: 'create', external_event_id: 'e1', meet_link: 'https://meet.google.com/api-room-9' }));
const mockDeleteSynced = jest.fn(async () => true);

jest.mock('../lib/calendarSyncCore', () => ({
  buildEventTitle: jest.fn(() => 'Titulo'),
  buildEventDescription: jest.fn(() => 'Desc'),
  syncInternalEventToGoogle: (...args) => mockSyncInternal(...args),
  deleteSyncedGoogleEvent: (...args) => mockDeleteSynced(...args)
}));

jest.mock('../lib/auth', () => ({
  withAuth: (handler) => async (req, res) => {
    req.user = { id: 'user-1', role: 'admin', office_id: 'office-1' };
    return handler(req, res);
  }
}));

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ from: jest.fn() }))
}));

describe('sync-event - repasse da flag meet', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.resetModules();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.GOOGLE_CLIENT_ID = 'gid';
    process.env.GOOGLE_CLIENT_SECRET = 'gsecret';
    process.env.GOOGLE_REDIRECT_URI = 'https://app/cb';
  });

  const getHandler = () => {
    let handler;
    jest.isolateModules(() => {
      handler = require('../pages/api/calendar-integrations/sync-event').default;
    });
    return handler;
  };

  test('body com meet:true repassa para a sincronização e retorna meet_link', async () => {
    const handler = getHandler();
    const { req, res } = createMocks({
      method: 'POST',
      body: { event_id: 'evt-1', internal_table: 'case_events', provider: 'google', meet: true }
    });

    await handler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(mockSyncInternal.mock.calls[0][0].meet).toBe(true);
    expect(res._getJSONData().meet_link).toBe('https://meet.google.com/api-room-9');
  });

  test('body sem meet envia undefined (preservação da vinculação)', async () => {
    const handler = getHandler();
    const { req, res } = createMocks({
      method: 'POST',
      body: { event_id: 'evt-1', internal_table: 'case_events', provider: 'google' }
    });

    await handler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(mockSyncInternal.mock.calls[0][0].meet).toBeUndefined();
  });
});
