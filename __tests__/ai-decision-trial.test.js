import fs from 'fs';
import path from 'path';

const mockAskGemini = jest.fn();
const mockFrom = jest.fn();

jest.mock('@/lib/ai', () => ({ askGeminiJson: (...a) => mockAskGemini(...a) }));
jest.mock('@/lib/auth', () => ({ withAuth: (fn) => fn, supabaseAdmin: { from: (...a) => mockFrom(...a) } }));
jest.mock('@/lib/safeLogger', () => ({ safeLog: jest.fn(), safeError: jest.fn() }));
jest.mock('@/lib/logger', () => jest.fn());

import handler, { AI_DECISION_TRIAL_LIMIT } from '../pages/api/cases/ai-extract-decision';
import { formatFeatureLabel } from '../lib/featureLabels';
import { PLANS } from '../lib/plans';

const readSource = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const MATRIZ = '00000000-0000-0000-0000-000000000001';
const VALID_ANALYSIS = JSON.stringify({
  tipo_ato: 'Sentença',
  resultado: 'procedente',
  fase_sugerida: 'execucao',
  prazo: { identificado: false },
  valores: { tem_valores: false },
  dados_processo: {},
  tarefas_sugeridas: []
});

// Supabase mock mínimo: offices com contador ai_decision_trial_used.
// .update() com .eq('ai_decision_trial_used', X) simula o update condicional atômico.
function wireOffices(officesById) {
  mockFrom.mockImplementation((table) => {
    const state = { op: 'select', updates: null, filters: [] };
    const api = {
      select: () => api,
      update: (vals) => { state.op = 'update'; state.updates = vals; return api; },
      eq: (col, val) => { state.filters.push([col, val]); return api; },
      maybeSingle: async () => {
        if (table !== 'offices') return { data: null };
        const id = state.filters.find((f) => f[0] === 'id')?.[1];
        const row = officesById[id];
        if (!row) return { data: null };
        if (state.op === 'update') {
          const cond = state.filters.find((f) => f[0] === 'ai_decision_trial_used');
          if (cond && row.ai_decision_trial_used !== cond[1]) return { data: null };
          Object.assign(row, state.updates);
        }
        return { data: { ai_decision_trial_used: row.ai_decision_trial_used } };
      }
    };
    return api;
  });
}

const mkReq = (user) => ({ method: 'POST', user, body: { text: 'DESPACHO: determine o que for de direito.' } });
const mkRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};
const mkUser = (office) => ({ id: 'u1', role: 'advogado', office_id: office.id, office });

describe('Degustação do Agente IA — 3 análises grátis por escritório', () => {
  beforeEach(() => {
    mockAskGemini.mockReset().mockResolvedValue(VALID_ANALYSIS);
    mockFrom.mockReset();
  });

  test.each([[0, 1], [1, 2], [2, 3]])(
    'Básico com %i usos: análise permitida e contador vai a %i',
    async (used, expected) => {
      const office = { id: 'off-basic', plan: 'basico', status: 'active', ai_decision_trial_used: used };
      wireOffices({ 'off-basic': office });
      const res = mkRes();
      await handler(mkReq(mkUser(office)), res);
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.trial).toEqual({
        active: true,
        used: expected,
        remaining: AI_DECISION_TRIAL_LIMIT - expected,
        limit: AI_DECISION_TRIAL_LIMIT
      });
      expect(office.ai_decision_trial_used).toBe(expected);
    }
  );

  test('Básico com 3 usos: 403 trialExhausted e Gemini nunca é chamada', async () => {
    const office = { id: 'off-basic', plan: 'basico', status: 'active', ai_decision_trial_used: 3 };
    wireOffices({ 'off-basic': office });
    const res = mkRes();
    await handler(mkReq(mkUser(office)), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.trialExhausted).toBe(true);
    expect(res.body.trialLimit).toBe(3);
    expect(res.body.trialUsed).toBe(3);
    expect(res.body.upgradeRequired).toBe(true);
    expect(mockAskGemini).not.toHaveBeenCalled();
  });

  test('Profissional sem ai_extract_decision também usa a degustação', async () => {
    const office = { id: 'off-pro', plan: 'profissional', status: 'active', ai_decision_trial_used: 0 };
    wireOffices({ 'off-pro': office });
    const res = mkRes();
    await handler(mkReq(mkUser(office)), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.trial.active).toBe(true);
    expect(res.body.trial.remaining).toBe(2);
  });

  test('Enterprise: ilimitado, não consome cota', async () => {
    const office = { id: 'off-ent', plan: 'enterprise', status: 'active', ai_decision_trial_used: 0 };
    wireOffices({ 'off-ent': office });
    const res = mkRes();
    await handler(mkReq(mkUser(office)), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.trial).toEqual({ active: false });
    expect(office.ai_decision_trial_used).toBe(0);
  });

  test('Matriz Neves & Costa: ilimitada mesmo com plano basico no cadastro', async () => {
    const office = { id: MATRIZ, plan: 'basico', status: 'active', ai_decision_trial_used: 99 };
    wireOffices({ [MATRIZ]: office });
    const res = mkRes();
    await handler(mkReq(mkUser(office)), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.trial).toEqual({ active: false });
    expect(office.ai_decision_trial_used).toBe(99); // não incrementado
  });

  test('Master admin: ilimitado', async () => {
    const office = { id: 'off-basic', plan: 'basico', status: 'active', ai_decision_trial_used: 3 };
    wireOffices({ 'off-basic': office });
    const res = mkRes();
    await handler(mkReq({ ...mkUser(office), is_master: true }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.trial).toEqual({ active: false });
  });
});

describe('Copy de posicionamento dos planos', () => {
  test('Básico: subtítulo anti-planilha + highlight de degustação IA', () => {
    expect(PLANS.basico.description).toBe('Para sair das planilhas e nunca mais perder prazos');
    expect(PLANS.basico.highlights).toContain('3 análises grátis com IA');
  });
  test('Profissional e Enterprise: novos posicionamentos', () => {
    expect(PLANS.profissional.description).toBe('Para escalar o atendimento e o financeiro');
    expect(PLANS.enterprise.description).toBe('Automação total com IA Jurídica ilimitada');
  });
  test('featureLabels: ai_decision_trial formatado', () => {
    expect(formatFeatureLabel('ai_decision_trial')).toBe('3 análises grátis com IA');
  });
});

describe('Modal do extrator — fonte', () => {
  const src = readSource('components/CaseDecisionExtractorModal.js');
  test('nunca renderiza "Caso: undefined" — fallback para CNJ/cliente', () => {
    expect(src).toContain("targetCase.title && String(targetCase.title).trim()");
    expect(src).toContain('processo identificado');
    expect(src).not.toMatch(/Caso: \$\{targetCase\.title\}/);
  });
  test('aviso de degustação com saldo restante', () => {
    expect(src).toContain('Degustação gratuita:');
    expect(src).toContain('análises restantes');
    expect(src).toContain('ai-trial-notice');
  });
  test('card de bloqueio sem classes dark-only ilegíveis (bg-slate-900/text-slate-*)', () => {
    expect(src).not.toMatch(/bg-slate-900 border-2 border-amber/);
    expect(src).not.toContain('text-slate-300');
    expect(src).not.toContain('text-slate-400');
  });
});

describe('Correções visuais — fonte', () => {
  test('ChatWindow: avisos usam nc-notice-amber/red e margem anti-lupa', () => {
    const src = readSource('components/ChatWindow.js');
    expect(src).toContain('nc-notice-amber');
    expect(src).toContain('nc-notice-red');
    expect(src).toContain('nc-notice-action');
    expect(src).not.toContain('text-amber-200');
    expect(src).not.toContain('text-amber-100');
  });
  test('globals.css define nc-notice-amber com contraste claro', () => {
    const css = readSource('styles/globals.css');
    expect(css).toContain('.nc-notice-amber');
    expect(css).toContain('#FFFBEB');
    expect(css).toContain('#92400E');
  });
  test('Monitoramento: Analisar com IA em nc-btn-accent (sem roxo) e badge flex-wrap', () => {
    const src = readSource('components/CaseProcessMonitoring.js');
    expect(src).not.toMatch(/bg-purple-950/);
    expect(src).toMatch(/nc-btn-accent/);
    expect(src).toContain('flex-wrap');
  });
  test('Migration 110 existe com rollback', () => {
    const mig = readSource('supabase/migrations/110_office_ai_decision_trial.sql');
    const rb = readSource('supabase/migrations/110_office_ai_decision_trial.rollback.sql');
    expect(mig).toContain('ai_decision_trial_used INTEGER NOT NULL DEFAULT 0');
    expect(mig).toContain('Para sair das planilhas e nunca mais perder prazos');
    expect(rb).toContain('DROP COLUMN IF EXISTS ai_decision_trial_used');
  });
});
