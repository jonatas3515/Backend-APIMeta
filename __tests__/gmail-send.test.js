/**
 * Envio de e-mails via Gmail API (gmail.send):
 * - lib/gmail: hasGmailScope, buildMimeMessage, sendUserGmail
 * - POST /api/gmail/send: validações, isolamento por escritório, destinatário
 *   sempre server-side, escopo ausente -> 412, sucesso -> log em office_sent_emails
 * - /api/cron/email-client-reminders: opt-in por escritório, dedup, remetente
 *   com gmail.send
 */

import { createMocks } from 'node-mocks-http';

const mockGetValidAccessToken = jest.fn();
jest.mock('../lib/googleCalendar', () => ({
  getValidAccessToken: (...a) => mockGetValidAccessToken(...a)
}));

const mockFrom = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ from: (...a) => mockFrom(...a) }))
}));

const mockUser = { id: 'user-1', office_id: 'office-1', role: 'advogado' };
jest.mock('@/lib/auth', () => ({
  withAuth: (handler) => async (req, res) => {
    req.user = mockUser;
    return handler(req, res);
  },
  supabaseAdmin: { from: (...a) => mockFrom(...a) }
}));

jest.mock('@/lib/safeLogger', () => ({ safeLog: jest.fn(), safeError: jest.fn() }));

const { buildMimeMessage, hasGmailScope, sendUserGmail } = jest.requireActual('../lib/gmail');
const sendHandler = require('../pages/api/gmail/send').default;
const cronHandler = require('../pages/api/cron/email-client-reminders').default;

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

function response(status, payload = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

// ---------------------------------------------------------------------------
// lib/gmail
// ---------------------------------------------------------------------------
describe('lib/gmail — buildMimeMessage + hasGmailScope', () => {
  test('monta MIME RFC 2822 em base64url com subject/text', () => {
    const raw = buildMimeMessage({ to: 'c@c.com', subject: 'Oi', text: 'corpo' });
    const decoded = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    expect(decoded).toContain('To: c@c.com');
    expect(decoded).toContain('Subject: Oi');
    expect(decoded).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(decoded).toContain('corpo');
    expect(raw).not.toMatch(/[+/=]/);
  });

  test('subject não-ASCII usa encoded-word UTF-8', () => {
    const raw = buildMimeMessage({ to: 'c@c.com', subject: 'Lembrete de prazo — ação', text: 'x' });
    const decoded = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    expect(decoded).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
  });

  test('hasGmailScope reconhece escopo concedido e rejeita ausente', () => {
    expect(hasGmailScope({ granted_scopes: `a ${GMAIL_SCOPE} b` })).toBe(true);
    expect(hasGmailScope({ granted_scopes: 'https://www.googleapis.com/auth/calendar.events' })).toBe(false);
  });

  test('hasGmailScope com escopo desconhecido (null) delega à API do Google', () => {
    expect(hasGmailScope({})).toBe(true);
    expect(hasGmailScope(null)).toBe(true);
    expect(hasGmailScope({ granted_scopes: null })).toBe(true);
  });
});

describe('lib/gmail — sendUserGmail', () => {
  beforeEach(() => jest.clearAllMocks());

  test('sem gmail.send concedido -> GMAIL_SCOPE_REQUIRED, sem fetch', async () => {
    mockGetValidAccessToken.mockResolvedValue({
      accessToken: 'tok', integration: { granted_scopes: 'calendar.events' }
    });
    global.fetch = jest.fn();
    await expect(sendUserGmail({}, 'u1', { to: 'a@b.c', subject: 's', text: 't' }))
      .rejects.toMatchObject({ code: 'GMAIL_SCOPE_REQUIRED' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('com escopo: POST em users/me/messages/send com raw MIME', async () => {
    mockGetValidAccessToken.mockResolvedValue({
      accessToken: 'tok', integration: { granted_scopes: `x ${GMAIL_SCOPE}` }
    });
    global.fetch = jest.fn(async () => response(200, { id: 'gmail-msg-1' }));

    const { messageId } = await sendUserGmail({}, 'u1', { to: 'a@b.c', subject: 's', text: 't' });

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(options.body).raw).toBeTruthy();
    expect(messageId).toBe('gmail-msg-1');
  });

  test('escopo null (registro antigo) delega ao Google: 403 insufficientPermissions -> GMAIL_SCOPE_REQUIRED', async () => {
    mockGetValidAccessToken.mockResolvedValue({
      accessToken: 'tok', integration: { granted_scopes: null }
    });
    global.fetch = jest.fn(async () => response(403, {
      error: { message: 'Insufficient Permission', errors: [{ reason: 'insufficientPermissions' }] }
    }));
    await expect(sendUserGmail({}, 'u1', { to: 'a@b.c', subject: 's', text: 't' }))
      .rejects.toMatchObject({ code: 'GMAIL_SCOPE_REQUIRED' });
    expect(global.fetch).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// POST /api/gmail/send
// ---------------------------------------------------------------------------

// Monta cadeia supabase por tabela: { conversations, cases, office_sent_emails }
function wireSupabase({ client = null, caseRow = null, insertError = null } = {}) {
  const inserts = [];
  mockFrom.mockImplementation((table) => {
    const state = { filters: [] };
    const api = {
      select: () => api,
      eq: (col, val) => { state.filters.push([col, val]); return api; },
      insert: (rows) => { inserts.push({ table, rows }); return Promise.resolve({ error: insertError }); },
      single: async () => {
        if (table === 'conversations') return { data: client, error: client ? null : { code: 'PGRST116' } };
        if (table === 'cases') return { data: caseRow, error: null };
        return { data: null, error: null };
      },
      maybeSingle: async () => ({ data: null, error: null })
    };
    return api;
  });
  return inserts;
}

const CLIENT = {
  id: 'conv-1',
  client_name: 'Maria Silva',
  email: 'maria@cliente.com',
  office_id: 'office-1'
};

describe('POST /api/gmail/send', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'cron-secret';
  });

  const post = (body) => {
    const { req, res } = createMocks({ method: 'POST', body });
    return { req, res };
  };

  test('rejeita sem conversation_id', async () => {
    wireSupabase({ client: CLIENT });
    const { req, res } = post({ subject: 'a', message: 'b' });
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('cliente de outro escritório não é encontrado (isolamento por tenant)', async () => {
    wireSupabase({ client: null });
    const { req, res } = post({ conversation_id: 'conv-outro', subject: 'a', message: 'b' });
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
  });

  test('cliente sem e-mail cadastrado -> 400', async () => {
    wireSupabase({ client: { ...CLIENT, email: null } });
    const { req, res } = post({ conversation_id: 'conv-1', subject: 'a', message: 'b' });
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
    expect(JSON.parse(res._getData()).error).toMatch(/e-mail válido/i);
  });

  test('sem escopo gmail -> 412 com instrução de reconexão', async () => {
    wireSupabase({ client: CLIENT });
    mockGetValidAccessToken.mockResolvedValue({
      accessToken: 't', integration: { granted_scopes: 'calendar.events' }
    });
    const { req, res } = post({ conversation_id: 'conv-1', subject: 'a', message: 'b' });
    await sendHandler(req, res);
    expect(res._getStatusCode()).toBe(412);
    expect(JSON.parse(res._getData()).code).toBe('GMAIL_SCOPE_REQUIRED');
  });

  test('sucesso: envia para e-mail do cadastro e loga em office_sent_emails', async () => {
    const inserts = wireSupabase({ client: CLIENT, caseRow: { id: 'case-1' } });
    mockGetValidAccessToken.mockResolvedValue({
      accessToken: 't', integration: { granted_scopes: GMAIL_SCOPE }
    });
    global.fetch = jest.fn(async () => response(200, { id: 'msg-9' }));

    const { req, res } = post({
      conversation_id: 'conv-1', case_id: 'case-1',
      subject: 'Atualização do processo', message: 'Olá Maria, segue atualização...'
    });
    await sendHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData()).to).toBe('maria@cliente.com');
    const sentLog = inserts.find(i => i.table === 'office_sent_emails');
    expect(sentLog).toBeTruthy();
    expect(sentLog.rows).toMatchObject({
      office_id: 'office-1', user_id: 'user-1', to_email: 'maria@cliente.com',
      trigger_type: 'manual', status: 'sent', gmail_message_id: 'msg-9'
    });
  });
});

// ---------------------------------------------------------------------------
// /api/cron/email-client-reminders
// ---------------------------------------------------------------------------

// Estado configurável do "banco" para o cron
function wireCronDb({ settings = [], cases = [], clients = [], integrations = {}, sentKeys = [] } = {}) {
  const inserts = [];
  mockFrom.mockImplementation((table) => {
    const state = { filters: [], op: 'select' };
    const api = {
      select: () => api,
      insert: (rows) => { inserts.push({ table, rows }); return Promise.resolve({ error: null }); },
      eq: (col, val) => { state.filters.push([col, val]); return api; },
      in: (col, vals) => { state.filters.push(['in', col, vals]); return api; },
      neq: () => api,
      limit: () => api,
      single: async () => ({ data: null, error: null }),
      maybeSingle: async () => {
        if (table === 'user_calendar_integrations') {
          const uid = state.filters.find(f => f[0] === 'user_id')?.[1];
          return { data: integrations[uid] || null, error: null };
        }
        return { data: null, error: null };
      }
    };
    // Supabase: select com filtros é resolvido no await da cadeia (thenable)
    api.then = (resolve) => {
      let data = [];
      if (table === 'office_assistant_settings') {
        data = settings.filter(s =>
          state.filters.every(f => f[0] !== 'feature_email_deadline_reminder' || s[f[0]] === f[1]));
      } else if (table === 'cases') {
        data = cases.filter(c => {
          const inFilter = state.filters.find(f => f[0] === 'in' && f[1] === 'office_id');
          if (inFilter && !inFilter[2].includes(c.office_id)) return false;
          const dl = state.filters.find(f => f[0] === 'deadline_date');
          if (dl && c.deadline_date !== dl[1]) return false;
          return true;
        });
      } else if (table === 'conversations') {
        const inFilter = state.filters.find(f => f[0] === 'in' && f[1] === 'id');
        data = clients.filter(c => !inFilter || inFilter[2].includes(c.id));
      } else if (table === 'office_sent_emails') {
        const key = state.filters.find(f => f[0] === 'dedup_key')?.[1];
        data = (sentKeys.includes(key) || sentKeys.includes('__any__')) ? [{ id: 'x' }] : [];
      }
      resolve({ data, error: null });
    };
    return api;
  });
  return inserts;
}

const FUTURE_CASE = {
  id: 'case-1',
  title: 'Audiência de conciliação',
  deadline_type: 'Audiência',
  court_division: null,
  judicial_district: null,
  office_id: 'office-1',
  conversation_id: 'conv-1',
  assigned_user_id: 'lawyer-1',
  status: 'acao_protocolada'
};

// deadline_date é comparado com "amanhã" do cron — injeta dinamicamente
function tomorrowCase(over = {}) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const m = {}; parts.forEach(p => { m[p.type] = p.value; });
  const tomorrow = new Date(Date.UTC(+m.year, +m.month - 1, +m.day, 12) + 86400000);
  return { ...FUTURE_CASE, deadline_date: tomorrow.toISOString().slice(0, 10), ...over };
}

function cronReq() {
  const { req, res } = createMocks({
    method: 'GET',
    headers: { authorization: 'Bearer cron-secret' }
  });
  return { req, res };
}

describe('/api/cron/email-client-reminders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'cron-secret';
  });

  test('rejeita sem CRON_SECRET', async () => {
    const { req, res } = createMocks({ method: 'GET' });
    await cronHandler(req, res);
    expect(res._getStatusCode()).toBe(401);
  });

  test('nenhum escritório habilitado -> retorna sem enviar', async () => {
    wireCronDb({ settings: [] });
    global.fetch = jest.fn();
    const { req, res } = cronReq();
    await cronHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData()).sent).toBe(0);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('cliente sem e-mail -> skipped, sem envio', async () => {
    wireCronDb({
      settings: [{ office_id: 'office-1', office_display_name: 'NC', feature_email_deadline_reminder: true }],
      cases: [tomorrowCase()],
      clients: [{ id: 'conv-1', client_name: 'Maria', email: null }]
    });
    global.fetch = jest.fn();
    const { req, res } = cronReq();
    await cronHandler(req, res);
    const body = JSON.parse(res._getData());
    expect(body.sent).toBe(0);
    expect(body.skipped).toBe(1);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('responsável sem gmail.send -> skipped remetente_sem_gmail', async () => {
    const inserts = wireCronDb({
      settings: [{ office_id: 'office-1', office_display_name: 'NC', feature_email_deadline_reminder: true }],
      cases: [tomorrowCase()],
      clients: [{ id: 'conv-1', client_name: 'Maria', email: 'm@c.com' }],
      integrations: { 'lawyer-1': { granted_scopes: 'calendar.events', is_active: true } }
    });
    global.fetch = jest.fn();
    const { req, res } = cronReq();
    await cronHandler(req, res);
    const body = JSON.parse(res._getData());
    expect(body.sent).toBe(0);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(inserts.some(i => i.rows.error_message === 'remetente_sem_gmail')).toBe(true);
  });

  test('dedup: já enviado -> não reenvia', async () => {
    wireCronDb({
      settings: [{ office_id: 'office-1', office_display_name: 'NC', feature_email_deadline_reminder: true }],
      cases: [tomorrowCase()],
      clients: [{ id: 'conv-1', client_name: 'Maria', email: 'm@c.com' }],
      integrations: { 'lawyer-1': { granted_scopes: GMAIL_SCOPE, is_active: true } },
      sentKeys: ['__any__'] // qualquer chave conta como já enviado
    });
    global.fetch = jest.fn();
    const { req, res } = cronReq();
    await cronHandler(req, res);
    const body = JSON.parse(res._getData());
    expect(body.sent).toBe(0);
    expect(body.details[0].status).toBe('dedup');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('caminho feliz: envia e-mail e grava log sent', async () => {
    const inserts = wireCronDb({
      settings: [{ office_id: 'office-1', office_display_name: 'NC', feature_email_deadline_reminder: true }],
      cases: [tomorrowCase()],
      clients: [{ id: 'conv-1', client_name: 'Maria', email: 'maria@c.com' }],
      integrations: { 'lawyer-1': { granted_scopes: GMAIL_SCOPE, is_active: true } }
    });
    mockGetValidAccessToken.mockResolvedValue({
      accessToken: 't', integration: { granted_scopes: GMAIL_SCOPE }
    });
    global.fetch = jest.fn(async () => response(200, { id: 'g-1' }));

    const { req, res } = cronReq();
    await cronHandler(req, res);
    const body = JSON.parse(res._getData());
    expect(body.sent).toBe(1);
    expect(global.fetch).toHaveBeenCalled();
    const sent = inserts.find(i => i.rows.status === 'sent');
    expect(sent).toBeTruthy();
    expect(sent.rows.to_email).toBe('maria@c.com');
    expect(sent.rows.trigger_type).toBe('deadline_reminder');
    expect(sent.rows.dedup_key).toMatch(/^deadline:case-1:/);
  });
});
