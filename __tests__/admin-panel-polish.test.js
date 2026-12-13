const fs = require('fs');
const path = require('path');
const { createMocks } = require('node-mocks-http');

jest.mock('@/lib/auth', () => ({
  withAuth: (handler) => handler,
  supabaseAdmin: { from: jest.fn() }
}));

jest.mock('@/lib/logger', () => jest.fn());

const { supabaseAdmin } = require('@/lib/auth');
const officesHandler = require('@/pages/api/admin/offices').default;

const readSrc = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// ---------- Contratos de fonte (UI) ----------
describe('AdminMasterPanel — planos dinâmicos e Liberar Teste Grátis', () => {
  const src = readSrc('components/AdminMasterPanel.js');

  test('select Plano Inicial é dinâmico (sem preços chumbados)', () => {
    expect(src).toContain('data-testid="office-plan-select"');
    expect(src).not.toContain('Básico (R$ 49/mês)');
    expect(src).not.toContain('Profissional (R$ 99/mês)');
    expect(src).not.toContain('Enterprise (R$ 199/mês)');
    expect(src).toContain('brl(p.preco_mensal)');
  });

  test('modal Liberar Teste Grátis tem plano + duração + motivo', () => {
    expect(src).toContain('Liberar Teste Grátis');
    expect(src).toContain('data-testid="trial-plan-select"');
    expect(src).toContain('data-testid="trial-days-input"');
    expect(src).toContain('data-testid="trial-motivo-input"');
    expect(src).toContain("[7, 15, 30, 60]");
    expect(src).not.toContain('+30 Dias Trial');
    expect(src).not.toContain('🎁');
  });

  test('grant_trial envia days + plan + motivo', () => {
    expect(src).toMatch(/'grant_trial'[\s\S]{0,300}days: modalPeriodoGratis\.dias[\s\S]{0,120}plan: modalPeriodoGratis\.plano[\s\S]{0,120}motivo: modalPeriodoGratis\.motivo/);
  });

  test('zero emojis 3D no painel admin', () => {
    const re = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
    expect(re.test(src)).toBe(false);
  });

  test('banner Resumo usa superfície mapeada (sem gradiente cinza)', () => {
    expect(src).not.toContain('via-gray-850');
    expect(src).not.toContain('from-gray-900');
    expect(src).toContain('bg-gray-900/90');
  });
});

// ---------- Comportamento do endpoint ----------
function chain(result) {
  const b = {};
  ['select', 'insert', 'update', 'eq', 'order', 'limit'].forEach((m) => { b[m] = jest.fn(() => b); });
  b.single = jest.fn(() => Promise.resolve(result));
  b.maybeSingle = jest.fn(() => Promise.resolve(result));
  b.then = (resolve) => Promise.resolve(result).then(resolve);
  return b;
}

describe('PATCH /api/admin/offices — grant_trial', () => {
  beforeEach(() => jest.clearAllMocks());

  function reqRes(body) {
    const { req, res } = createMocks({ method: 'PATCH', body });
    req.user = { id: 'master-1', is_master: true };
    return { req, res };
  }

  function mockTables({ officeFind, subExisting = null } = {}) {
    const officesFind = chain({ data: officeFind });
    const officesUpdate = chain({ data: { id: 'off-1' } });
    const subsSelect = chain({ data: subExisting });
    const subsWrite = chain({ data: { id: 'sub-1' } });
    const audit = chain({ data: null });
    const calls = { officesFind, officesUpdate, subsSelect, subsWrite, audit };
    let officeCalls = 0;
    let subCalls = 0;
    supabaseAdmin.from.mockImplementation((table) => {
      if (table === 'offices') { officeCalls += 1; return officeCalls === 1 ? officesFind : officesUpdate; }
      if (table === 'subscriptions') { subCalls += 1; return subCalls === 1 ? subsSelect : subsWrite; }
      if (table === 'audit_logs') return audit;
      return chain({ data: null });
    });
    return calls;
  }

  test('concede trial com plano escolhido, trial_ends_at futuro e auditoria', async () => {
    const calls = mockTables({ officeFind: { trial_ends_at: null, name: 'Esc X', plan: 'basico' } });
    const { req, res } = reqRes({ office_id: 'off-1', action: 'grant_trial', days: 15, plan: 'enterprise', motivo: 'parceria' });
    await officesHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const upd = calls.officesUpdate.update.mock.calls[0][0];
    expect(upd.plan).toBe('enterprise');
    expect(upd.status).toBe('trial');
    expect(new Date(upd.trial_ends_at).getTime()).toBeGreaterThan(Date.now() + 14 * 86400000);
    expect(calls.audit.insert).toHaveBeenCalled();
    const auditPayload = calls.audit.insert.mock.calls[0][0];
    expect(auditPayload.action).toBe('grant_trial');
    expect(auditPayload.details).toMatchObject({ days: 15, plan: 'enterprise', motivo: 'parceria' });
    // upsert: sem assinatura existente → insert com office_id
    expect(calls.subsWrite.insert).toHaveBeenCalled();
    expect(calls.subsWrite.insert.mock.calls[0][0]).toMatchObject({ office_id: 'off-1', status: 'trialing', plan: 'enterprise' });
  });

  test('bloqueia ação no escritório matriz', async () => {
    mockTables({ officeFind: { trial_ends_at: null, name: 'Neves & Costa Advocacia', plan: 'enterprise' } });
    const { req, res } = reqRes({ office_id: 'off-x', action: 'grant_trial', days: 30 });
    await officesHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('rejeita plano inválido', async () => {
    mockTables({ officeFind: { trial_ends_at: null, name: 'Esc X', plan: 'basico' } });
    const { req, res } = reqRes({ office_id: 'off-1', action: 'grant_trial', days: 30, plan: 'ouro' });
    await officesHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('clampa duração entre 1 e 365 dias', async () => {
    const calls = mockTables({ officeFind: { trial_ends_at: null, name: 'Esc X', plan: 'basico' } });
    const { req, res } = reqRes({ office_id: 'off-1', action: 'grant_trial', days: 9999 });
    await officesHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    const upd = calls.officesUpdate.update.mock.calls[0][0];
    expect(new Date(upd.trial_ends_at).getTime()).toBeLessThan(Date.now() + 366 * 86400000);
  });
});
