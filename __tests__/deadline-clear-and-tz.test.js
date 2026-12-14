import React from 'react';
import { describe, it, expect, beforeEach } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import fs from 'fs';
import path from 'path';

import {
  canOfferClearDeadline,
  shouldSuggestClearDeadline
} from '../lib/decisionTaskPolicy';
import { formatDateOnlyBR, daysUntilDateOnly } from '../lib/dateOnly';

// --- mocks para render real do modal ---
const apiJsonCalls = [];
jest.mock('../lib/apiClient', () => ({
  apiJson: jest.fn((url, opts) => {
    apiJsonCalls.push({ url, opts });
    if (url === '/api/cases/ai-extract-decision') {
      return Promise.resolve({ analysis: globalThis.__TEST_ANALYSIS__ });
    }
    return Promise.resolve({ data: { id: 'row-1' }, ok: true });
  })
}));

const makeChain = () => new Proxy(function () {}, {
  get: (t, p) => {
    if (p === 'then') return undefined;
    if (p === 'data') return [];
    if (p === 'error') return null;
    return makeChain();
  },
  apply: () => makeChain()
});
jest.mock('../lib/supabaseClient', () => ({
  supabase: { from: () => makeChain(), rpc: () => makeChain() }
}));

jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({
    profile: { id: 'u1', office_id: 'o1', role: 'admin', office: { id: 'o1', name: 'Esc Teste', plan: 'enterprise', status: 'active' } },
    isMaster: () => true
  })
}));

import { apiJson } from '../lib/apiClient';
import CaseDecisionExtractorModal from '../components/CaseDecisionExtractorModal';

const readSource = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const CASE_WITH_DEADLINE = {
  id: 'case-1',
  title: 'Recurso Inominado — Maria Ferreira',
  client_role: 'autor',
  deadline_date: '2026-12-10',
  deadline_type: 'Prazo Judicial',
  status: 'em_andamento',
  conversation_id: null,
  office_id: 'o1'
};

const ANALYSIS_NO_PRAZO = {
  dados_processo: { numero_processo: '0009876-54.2025.8.05.0120', polo_representado_sugerido: 'autor' },
  tipo_ato: 'Certidão',
  resumo: 'Juntada de alvará. Sem prazo.',
  resultado: 'mero_expediente',
  fase_sugerida: 'execucao',
  data_ato: '2026-12-12',
  audiencia: { identificada: false },
  prazo: { identificado: false, historico_sem_prazo_ativo: true },
  valores: { tem_valores: false },
  tarefas_sugeridas: [],
  tarefas_obsoletas_sugeridas: []
};

const ANALYSIS_PRAZO_PARTE_CONTRARIA = {
  ...ANALYSIS_NO_PRAZO,
  prazo: { identificado: true, para_parte_contraria: true, destinatario: 'reu', dias: 15, tipo_dias: 'uteis' }
};

const LONG_TEXT = 'Intimação / movimentação recente do Projudi — Juntada de Alvará — Sem prazo. '.repeat(6);

describe('canOfferClearDeadline / shouldSuggestClearDeadline', () => {
  it('oferece limpeza quando caso tem deadline e prazo.identificado === false', () => {
    expect(canOfferClearDeadline({ deadlineDate: '2026-12-10', prazo: { identificado: false } })).toBe(true);
  });

  it('oferece limpeza quando prazo é exclusivo da parte contrária', () => {
    expect(canOfferClearDeadline({ deadlineDate: '2026-12-10', prazo: { identificado: true, para_parte_contraria: true } })).toBe(true);
  });

  it('não oferece quando há prazo ativo para o escritório', () => {
    expect(canOfferClearDeadline({ deadlineDate: '2026-12-10', prazo: { identificado: true } })).toBe(false);
  });

  it('não oferece quando caso não tem deadline anterior', () => {
    expect(canOfferClearDeadline({ deadlineDate: null, prazo: { identificado: false } })).toBe(false);
  });

  it('pré-marca quando historico_sem_prazo_ativo === true', () => {
    expect(shouldSuggestClearDeadline({
      deadlineDate: '2027-01-15',
      prazo: { identificado: false, historico_sem_prazo_ativo: true }
    })).toBe(true);
  });

  it('pré-marca quando parte contrária + prazo anterior já vencido', () => {
    expect(shouldSuggestClearDeadline({
      deadlineDate: '2020-01-01',
      prazo: { identificado: true, para_parte_contraria: true }
    })).toBe(true);
  });

  it('NÃO pré-marca em "Sem prazo" genérico sem flag e sem vencimento', () => {
    expect(shouldSuggestClearDeadline({
      deadlineDate: '2099-12-31',
      prazo: { identificado: false }
    })).toBe(false);
  });
});

describe('Fuso horário — deadline_date sem deslocamento de dia (UTC-3)', () => {
  it('formatDateOnlyBR(2026-12-14) === 14/12/2026 (nunca 13/12)', () => {
    expect(formatDateOnlyBR('2026-12-14')).toBe('14/12/2026');
    // Regressão do bug: new Date('YYYY-MM-DD') interpreta UTC -> -1 dia em UTC-3
    expect(new Date('2026-12-14').toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })).toBe('13/12/2026');
  });

  it('daysUntilDateOnly usa dia civil brasileiro (sem TZ do navegador)', () => {
    expect(daysUntilDateOnly('2026-12-14', '2026-12-14')).toBe(0);
    expect(daysUntilDateOnly('2026-12-14', '2026-12-13')).toBe(1);
  });

  it('CaseDetailPanel e CaseSidebar usam dateOnly (não new Date + toLocaleDateString)', () => {
    for (const f of ['components/CaseDetailPanel.js', 'components/CaseSidebar.js']) {
      const src = readSource(f);
      expect(src).toContain('formatDateOnlyBR');
      expect(src).toContain('daysUntilDateOnly');
      expect(src).not.toMatch(/new Date\(value\)\.toLocaleDateString|new Date\(date\)\.toLocaleDateString/);
    }
  });

  it('CasesPanel já usa os mesmos helpers (lista == detalhe)', () => {
    const src = readSource('components/CasesPanel.js');
    expect(src).toContain('formatDateOnlyBR');
    expect(src).toContain('daysUntilDateOnly');
  });
});

describe('Modal — checkbox "Limpar prazo anterior" + PATCH com null', () => {
  beforeEach(() => {
    apiJsonCalls.length = 0;
    jest.clearAllMocks();
    globalThis.__TEST_ANALYSIS__ = ANALYSIS_NO_PRAZO;
  });

  const analyzeAndWait = async (analysis) => {
    globalThis.__TEST_ANALYSIS__ = analysis;
    render(<CaseDecisionExtractorModal caseItem={CASE_WITH_DEADLINE} allCases={[]} onClose={() => {}} onRefresh={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/Projudi ou PJe/i), { target: { value: LONG_TEXT } });
    fireEvent.click(screen.getByRole('button', { name: /Analisar com Intelig/i }));
    const textEl = await screen.findByText(/Limpar prazo anterior do caso/, {}, { timeout: 10000 });
    return textEl.closest('label');
  };

  const labelCheckbox = (label) => label.querySelector('input[type="checkbox"]');

  const lastPatchBody = () => {
    const patch = [...apiJsonCalls].reverse().find((c) => /\/api\/cases/.test(c.url) && c.opts?.method === 'PATCH');
    return patch ? JSON.parse(patch.opts.body) : null;
  };

  it('exibe checkbox pré-marcado (historico_sem_prazo_ativo) e envia deadline null no PATCH', async () => {
    const label = await analyzeAndWait(ANALYSIS_NO_PRAZO);
    expect(label.textContent).toContain('10/12/2026');
    expect(label.textContent).toContain('Prazo Judicial');
    const checkbox = labelCheckbox(label);
    expect(checkbox.checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Aplicar ao Caso/i }));
    await waitFor(() => expect(lastPatchBody()).not.toBeNull(), { timeout: 10000 });
    const body = lastPatchBody();
    expect(body.deadline_date).toBeNull();
    expect(body.deadline_type).toBeNull();
  });

  it('desmarcado -> prazo anterior preservado (sem deadline no PATCH)', async () => {
    const label = await analyzeAndWait(ANALYSIS_NO_PRAZO);
    fireEvent.click(labelCheckbox(label)); // desmarca

    fireEvent.click(screen.getByRole('button', { name: /Aplicar ao Caso/i }));
    await waitFor(() => expect(lastPatchBody()).not.toBeNull(), { timeout: 10000 });
    const body = lastPatchBody();
    expect(Object.prototype.hasOwnProperty.call(body, 'deadline_date')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(body, 'deadline_type')).toBe(false);
  });

  it('sem flag e prazo futuro -> checkbox aparece DESMARCADO', async () => {
    const label = await analyzeAndWait({ ...ANALYSIS_NO_PRAZO, prazo: { identificado: false } });
    expect(labelCheckbox(label).checked).toBe(false);
  });
});
