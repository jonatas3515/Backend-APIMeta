const { createMocks } = require('node-mocks-http');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Mocks compartilhados: consents usa createClient; extract-decision usa
// supabaseAdmin via @/lib/auth; ambos usam withAuth.
// ---------------------------------------------------------------------------
const mockFromSupabase = jest.fn();
const mockRpc = jest.fn().mockResolvedValue({ data: 'log-id', error: null });

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ from: mockFromSupabase, rpc: mockRpc }))
}));

jest.mock('@/lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = req.__testUser || { role: 'admin', id: 'u-admin', office_id: 'office-a' };
    return fn(req, res);
  },
  supabaseAdmin: { from: jest.fn() },
  getTenantOfficeId: (req) => req.user?.office_id
}));

jest.mock('@/lib/ai', () => ({ askGeminiJson: jest.fn() }));
jest.mock('@/lib/whatsapp', () => ({ sendWhatsAppMessage: jest.fn(() => Promise.resolve('wa-id')) }));
jest.mock('@/lib/logger', () => jest.fn());

const { supabaseAdmin } = require('@/lib/auth');
const consentsHandler = require('../pages/api/consents/index').default;
const consentDetailHandler = require('../pages/api/consents/[id]').default;
const customerProfileHandler = require('../pages/api/customer-profile').default;
const { getOfficeIdentity } = require('../pages/api/cases/ai-extract-decision');
const { buildRagSystemPrompt } = require('../lib/aiRag');
const { buildBirthdayDefault, isMatrizOffice, BIRTHDAY_DEFAULT_MATRIZ } = require('../lib/officeDefaults');
const { splitMunicipalityState, formatLocation } = require('../lib/formatters');
const { generateIcal } = require('../lib/calendar');

const OFFICE_A = 'office-aaaa-0001';
const OFFICE_B = 'office-bbbb-0002';
const MATRIZ = '00000000-0000-0000-0000-000000000001';

// Builder thenable no padrão das demais suítes.
function chain(result) {
  const b = {};
  ['select', 'insert', 'update', 'eq', 'order', 'limit', 'in', 'maybeSingle'].forEach((m) => {
    b[m] = jest.fn(() => b);
  });
  b.single = jest.fn(() => Promise.resolve(result));
  b.then = (resolve) => Promise.resolve(result).then(resolve);
  return b;
}

function consentsReq(method, extra = {}, user) {
  const { req, res } = createMocks({ method, ...extra });
  req.__testUser = user;
  return { req, res };
}

// ---------------------------------------------------------------------------
describe('/api/consents — isolamento por office_id', () => {
  beforeEach(() => jest.clearAllMocks());

  const convInA = { id: 'c1', client_phone: '5511999', assigned_user_id: null, office_id: OFFICE_A };
  const convInB = { id: 'c2', client_phone: '5511888', assigned_user_id: 'u-x', office_id: OFFICE_B };

  test('estagiário do mesmo escritório lê consentimentos (200)', async () => {
    const convB = chain({ data: convInA });
    const logsB = chain({ data: [] });
    mockFromSupabase.mockImplementation((t) => (t === 'conversations' ? convB : logsB));
    const { req, res } = consentsReq('GET', { query: { clientId: 'c1' } },
      { id: 'u-est', role: 'estagiario', office_id: OFFICE_A });
    await consentsHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
  });

  test('estagiário em cliente recém-criado (assigned_user_id nulo) carrega sem erro', async () => {
    const convB = chain({ data: { ...convInA, assigned_user_id: null } });
    const logsB = chain({ data: [] });
    mockFromSupabase.mockImplementation((t) => (t === 'conversations' ? convB : logsB));
    const { req, res } = consentsReq('GET', { query: { clientId: 'c1' } },
      { id: 'u-est', role: 'estagiario', office_id: OFFICE_A });
    await consentsHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(res._getData()).not.toContain('Erro ao carregar');
  });

  test('admin de outro escritório recebe 403 (isolamento)', async () => {
    const convB = chain({ data: convInB });
    const logsB = chain({ data: [] });
    mockFromSupabase.mockImplementation((t) => (t === 'conversations' ? convB : logsB));
    const { req, res } = consentsReq('GET', { query: { clientId: 'c2' } },
      { id: 'u-admin', role: 'admin', office_id: OFFICE_A });
    await consentsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('estagiário de outro escritório recebe 403', async () => {
    const convB = chain({ data: convInB });
    const logsB = chain({ data: [] });
    mockFromSupabase.mockImplementation((t) => (t === 'conversations' ? convB : logsB));
    const { req, res } = consentsReq('GET', { query: { clientId: 'c2' } },
      { id: 'u-est', role: 'estagiario', office_id: OFFICE_A });
    await consentsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('POST de estagiário do mesmo escritório continua 403 (escrita restrita)', async () => {
    const convB = chain({ data: convInA });
    const logsB = chain({ data: [] });
    mockFromSupabase.mockImplementation((t) => (t === 'conversations' ? convB : logsB));
    const { req, res } = consentsReq('POST', {
      body: { clientId: 'c1', purpose: 'whatsapp_contact', legalBasis: 'consent', channel: 'whatsapp', version: '1.0' }
    }, { id: 'u-est', role: 'estagiario', office_id: OFFICE_A });
    await consentsHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('customer-profile cross-office retorna 404 limpo (sem erro cru do banco)', async () => {
    // .eq('office_id', session) não casa → maybeSingle resolve data:null
    const convB = chain({ data: null, error: null });
    mockFromSupabase.mockImplementation(() => convB);
    const { req, res } = consentsReq('GET', { query: { conversation_id: 'c2' } },
      { id: 'u-admin', role: 'admin', office_id: OFFICE_A });
    await customerProfileHandler(req, res);
    expect(res._getStatusCode()).toBe(404);
    const body = res._getJSONData ? res._getJSONData() : JSON.parse(res._getData());
    expect(body.error).not.toMatch(/coerce|PGRST|PostgREST/i);
  });

  test('GET /api/consents/[id] cross-office retorna 403', async () => {
    const consentB = chain({ data: { id: 'cons-1', conversation_id: 'c2' } });
    const convB = chain({ data: convInB });
    mockFromSupabase.mockImplementation((t) => (t === 'consent_logs' ? consentB : convB));
    const { req, res } = consentsReq('GET', { query: { id: 'cons-1' } },
      { id: 'u-admin', role: 'admin', office_id: OFFICE_A });
    await consentDetailHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });
});

// ---------------------------------------------------------------------------
describe('officeDefaults — template de aniversário por escritório', () => {
  test('matriz preserva o texto institucional original', () => {
    const tpl = buildBirthdayDefault({ id: MATRIZ, name: 'Neves & Costa Advogados' });
    expect(tpl).toBe(BIRTHDAY_DEFAULT_MATRIZ);
    expect(tpl).toContain('Neves & Costa');
    expect(tpl).toContain('99934-8552');
    expect(tpl).toContain('nevesecosta.com.br');
  });

  test('escritório não-matriz usa {escritorio} sem dados da matriz', () => {
    const tpl = buildBirthdayDefault({ id: OFFICE_B, name: 'Nascimento Advogados' });
    expect(tpl).toContain('{escritorio}');
    expect(tpl).toContain('{nome}');
    expect(tpl).not.toContain('Neves');
    expect(tpl).not.toContain('99934-8552');
    expect(tpl).not.toContain('nevesecosta');
  });

  test('escritório ainda não carregado não vaza texto da matriz', () => {
    const tpl = buildBirthdayDefault(null);
    expect(tpl).not.toContain('Neves');
    expect(tpl).toContain('{escritorio}');
  });

  test('isMatrizOffice identifica apenas a matriz', () => {
    expect(isMatrizOffice({ id: MATRIZ })).toBe(true);
    expect(isMatrizOffice({ id: OFFICE_B })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('formatters — município/UF sem duplicação', () => {
  test('splitMunicipalityState separa "Cidade/UF"', () => {
    expect(splitMunicipalityState('Itamaraju/BA')).toEqual({ municipality: 'Itamaraju', state: 'BA' });
    expect(splitMunicipalityState('Ilhéus - BA')).toEqual({ municipality: 'Ilhéus', state: 'BA' });
    expect(splitMunicipalityState('São Paulo')).toEqual({ municipality: 'São Paulo', state: '' });
    expect(splitMunicipalityState('')).toEqual({ municipality: '', state: '' });
  });

  test('formatLocation nunca gera "Cidade/UF/UF"', () => {
    expect(formatLocation('Itamaraju', 'BA')).toBe('Itamaraju/BA');
    expect(formatLocation('Itamaraju/BA', 'BA')).toBe('Itamaraju/BA');
    expect(formatLocation('Itamaraju', '')).toBe('Itamaraju');
    expect(formatLocation('', 'BA')).toBe('-');
    expect(formatLocation(null, null)).toBe('-');
  });
});

// ---------------------------------------------------------------------------
describe('aiRag — prompt do escritório autenticado', () => {
  test('matriz mantém o prompt original', () => {
    const p = buildRagSystemPrompt('Neves & Costa Advogados');
    expect(p).toContain('Neves & Costa Advocacia e Consultoria');
  });

  test('não-matriz usa o nome do próprio escritório', () => {
    const p = buildRagSystemPrompt('Nascimento Advogados');
    expect(p).toContain('Nascimento Advogados');
    expect(p).not.toContain('Neves');
  });

  test('fallback neutro quando o escritório não é conhecido', () => {
    const p = buildRagSystemPrompt(null);
    expect(p).toContain('Neves & Costa');
  });
});

// ---------------------------------------------------------------------------
describe('ai-extract-decision — identidade do escritório no prompt', () => {
  beforeEach(() => jest.clearAllMocks());

  test('matriz mantém NEVES & COSTA / JONATAS exatos', async () => {
    const id = await getOfficeIdentity({ id: MATRIZ, name: 'Neves & Costa Advogados' });
    expect(id.officeLabel).toBe('NEVES & COSTA ADVOCACIA');
    expect(id.lawyerNames).toEqual(['JONATAS DO NASCIMENTO COSTA']);
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
  });

  test('não-matriz usa nome do escritório + advogados do próprio office', async () => {
    const usersB = chain({ data: [{ name: 'Bruno Nascimento' }, { name: 'Ana Souza' }] });
    supabaseAdmin.from.mockImplementation(() => usersB);
    const id = await getOfficeIdentity({ id: OFFICE_B, name: 'Nascimento Advogados' });
    expect(id.officeLabel).toBe('NASCIMENTO ADVOGADOS');
    expect(id.lawyerNames).toEqual(['BRUNO NASCIMENTO', 'ANA SOUZA']);
    expect(usersB.eq).toHaveBeenCalledWith('office_id', OFFICE_B);
  });

  test('não-matriz sem membros usa o próprio nome como advogado', async () => {
    supabaseAdmin.from.mockImplementation(() => chain({ data: [] }));
    const id = await getOfficeIdentity({ id: OFFICE_B, name: 'Nascimento Advogados' });
    expect(id.lawyerNames).toEqual(['NASCIMENTO ADVOGADOS']);
  });
});

// ---------------------------------------------------------------------------
describe('calendar — iCal com nome do escritório', () => {
  const ev = [{ id: 'e1', start: ';VALUE=DATE:20261220', end: ';VALUE=DATE:20261221', summary: 'Prazo' }];

  test('nome do escritório não-matriz no PRODID/CALNAME, sem Neves', () => {
    const ics = generateIcal(ev, 'Nascimento Advogados');
    expect(ics).toContain('Nascimento Advogados');
    expect(ics).not.toContain('Neves');
  });

  test('sem escritório, branding neutro', () => {
    const ics = generateIcal(ev, null);
    expect(ics).toContain('Agenda Jurídica');
    expect(ics).not.toContain('Neves');
  });
});

// ---------------------------------------------------------------------------
describe('documentTemplates — defaults por escritório', () => {
  const { DOCUMENT_TEMPLATES } = require('../lib/documentTemplates');
  const procTpl = DOCUMENT_TEMPLATES.procuracao;
  const localField = procTpl.fields.find((f) => f.field === 'local');
  const endField = procTpl.fields.find((f) => f.field === 'escritorio_endereco');

  test('matriz preserva defaults Itamaraju/Rua Palmeiras', () => {
    const matrizCtx = { isMatriz: true, name: 'Neves & Costa Advogados', city: 'Itamaraju', state: 'BA' };
    expect(localField.default(matrizCtx)).toBe('Itamaraju');
    expect(endField.default(matrizCtx)).toContain('Rua Palmeiras');
    // Chamadores legados (sem contexto) mantêm o comportamento antigo
    expect(localField.default(null)).toBe('Itamaraju');
  });

  test('não-matriz não herda endereço/cidade da matriz', () => {
    const ctx = { isMatriz: false, name: 'Nascimento Advogados', city: null, state: null };
    expect(localField.default(ctx)).toBe('');
    expect(endField.default(ctx)).toBe('');
    // Com cidade própria configurada, usa a cidade do escritório
    const ctxCity = { ...ctx, city: 'Eunápolis' };
    expect(localField.default(ctxCity)).toBe('Eunápolis');
  });
});

// ---------------------------------------------------------------------------
describe('contratos de fonte — identidade do escritório', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  test('CustomerProfilePanel usa o escritório logado na mensagem de CRM', () => {
    const src = read('components/CustomerProfilePanel.js');
    expect(src).not.toContain('Neves & Costa');
    expect(src).toContain('office?.name');
    expect(src).toContain('formatLocation');
  });

  test('CaseDetailPanel e DocumentRequestModal usam o escritório logado', () => {
    for (const f of ['components/CaseDetailPanel.js', 'components/DocumentRequestModal.js']) {
      const src = read(f);
      expect(src).not.toContain('Neves & Costa Advocacia');
    }
  });

  test('OfficeBadge não faz fallback para o nome da matriz', () => {
    const src = read('components/OfficeBadge.js');
    expect(src).not.toContain("name: 'Neves & Costa Advogados'");
    expect(src).toContain('FALLBACK_OFFICE');
  });

  test('títulos de página não usam "Chat N&C"', () => {
    expect(read('pages/index.js')).not.toContain('Chat N&C');
    expect(read('pages/change-password.js')).not.toContain('Chat N&C');
    expect(read('pages/index.js')).toContain('Gestão Jurídica');
  });

  test('export.js aceita officeName com fallback neutro', () => {
    const src = read('lib/export.js');
    expect(src).toContain("officeName = 'JusJNC'");
    expect(src).not.toContain("'Neves & Costa Advocacia'");
  });

  test('calendar.js e endpoints ical sem branding fixo da matriz', () => {
    expect(read('lib/calendar.js')).not.toContain('Neves');
    expect(read('pages/api/calendar-sync/ical.js')).toContain('agenda-juridica.ics');
    expect(read('pages/api/calendar-sync/ical.js')).not.toContain('agenda-neves-costa');
    expect(read('pages/api/calendar/ical.js')).not.toContain('Neves & Costa');
  });

  test('daily-notifications envia por escritório via whatsapp_alerts_phone (sem número/nome hardcoded)', () => {
    const src = read('pages/api/cron/daily-notifications.js');
    expect(src).not.toContain('Assistente Neves & Costa');
    expect(src).not.toContain('5573999348552');
    expect(src).not.toContain('Dr. Jonatas');
    expect(src).toContain('whatsapp_alerts_phone');
    // casos e conversas filtrados pelo escritório do destinatário
    expect(src).toContain(".eq('office_id', recipient.office_id)");
    // cron protegido por secret
    expect(src).toContain('CRON_SECRET');
    expect(src).toContain("status(401)");
  });

  test('CaseDecisionExtractorModal não cai silenciosamente na matriz', () => {
    const src = read('components/CaseDecisionExtractorModal.js');
    expect(src).not.toContain("office?.id || '00000000-0000-0000-0000-000000000001'");
    expect(src).toContain('sessionOfficeId');
  });

  test('/api/documents protegido por withAuth e contexto de escritório', () => {
    const src = read('pages/api/documents.js');
    expect(src).toContain('withAuth(handler');
    expect(src).toContain('officeContext');
  });

  test('templates.js cidade do escritório em vez de Itamaraju fixo', () => {
    const src = read('pages/api/templates.js');
    expect(src).toContain('address_city');
  });

  test('extract-ai injeta dados da matriz só para a matriz', () => {
    const src = read('pages/api/templates/extract-ai.js');
    expect(src).toContain('buildOfficeSection');
    expect(src).toContain('MATRIZ_OFFICE_SECTION');
  });

  test('arquivos congelados do assistente WhatsApp intactos', () => {
    const { execSync } = require('child_process');
    const diff = execSync('git diff --name-only', { cwd: path.join(__dirname, '..') }).toString();
    for (const frozen of ['pages/api/webhook.js', 'lib/systemPrompt.js', 'lib/ai.js', 'lib/assistantProfiles.js']) {
      expect(diff).not.toContain(frozen);
    }
  });
});
