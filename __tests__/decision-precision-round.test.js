import fs from 'fs';
import path from 'path';

jest.mock('@/lib/ai', () => ({ askGeminiJson: jest.fn() }));
jest.mock('@/lib/auth', () => ({ withAuth: (fn) => fn, supabaseAdmin: { from: jest.fn() } }));
jest.mock('@/lib/safeLogger', () => ({ safeLog: jest.fn(), safeError: jest.fn() }));
jest.mock('@/lib/logger', () => jest.fn());

import {
  sanitizeDecisionExtraction,
  historyHasNoActiveDeadline,
  isJecFirstDegree,
  applyFinancialRules
} from '../lib/decisionTaskPolicy';
import { trimDecisionText, buildPrompt, MAX_DECISION_TEXT_CHARS } from '../pages/api/cases/ai-extract-decision';

const readSource = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

// Histórico Projudi típico: eventos mais recentes no topo.
const PROJUDI_SEM_PRAZO = [
  '241 Juntada de Alvará (P/ Advgs. de ROGERIO ARAUJO COSTA) 12/12/2026 Sem prazo',
  '240 Certidão de Trânsito em Julgado 11/12/2026',
  '198 Intimação cumprido(a) (P/ Advgs. de ROGERIO ARAUJO COSTA) 20/10/2026',
  '190 Juntada de Petição 18/10/2026 JONATAS DO NASCIMENTO COSTA',
  '180 Intimação (P/ Advgs. de ROGERIO ARAUJO COSTA) 05/10/2026 Prazo: 5 dias',
  '150 Sentença 01/09/2026 condenando em R$ 7.154,68 + R$ 4.000,00'
].join('\n');

const PROJUDI_CUMPRIDO = [
  '200 Certidão de decurso 10/11/2026 Decorrido prazo sem manifestação',
  '190 Intimação cumprido(a) 01/11/2026',
  '180 Intimação (P/ Advgs.) 10/10/2026 Prazo: 5 dias'
].join('\n');

const PROJUDI_PRAZO_ABERTO = [
  '200 Intimação (P/ Advgs. de ROGERIO ARAUJO COSTA) 10/11/2026 Prazo: 15 dias',
  '190 Intimação cumprido(a) 01/11/2026',
  '180 Intimação (P/ Advgs.) 10/10/2026 Prazo: 5 dias'
].join('\n');

const mkParsed = (over = {}) => ({
  dados_processo: { orgao_julgador: null, vara: null, classe: null, polo_representado_sugerido: 'autor', ...(over.dados_processo || {}) },
  tipo_ato: over.tipo_ato || 'Acórdão',
  resultado: over.resultado || 'recurso_negado_provimento',
  fase_sugerida: 'execucao',
  data_ato: '2026-12-01',
  prazo: { identificado: true, tipo: 'Manifestação', destinatario: 'autor', dias: 15, tipo_dias: 'uteis', sugestao_data_limite: '2026-12-22', ...(over.prazo || {}) },
  valores: {
    tem_valores: true,
    valor_dano_material: 7154.68,
    valor_dano_moral: 4000.0,
    valor_condenacao: 11154.68,
    valor_da_causa: 20000.0,
    honorarios_percentual: 20,
    honorarios_base: 'condenacao',
    honorarios_valor_estimado: null,
    justica_gratuita: null,
    justica_gratuita_parte: null,
    ...(over.valores || {})
  },
  tarefas_sugeridas: [],
  tarefas_obsoletas_sugeridas: []
});

describe('trimDecisionText — fim do corte agressivo de 6.000 caracteres', () => {
  test('texto até 45.000 caracteres vai íntegro ao prompt', () => {
    const text = 'CABECALHO\n' + 'X'.repeat(20000) + '\nSENTENCA R$ 11.154,68';
    const trimmed = trimDecisionText(text);
    expect(trimmed).toBe(text);
  });

  test('texto longo preserva início + fim (dispositivo condenatório) com marcador de omissão', () => {
    const head = 'CABECALHO E EVENTOS RECENTES';
    const tail = 'DISPOSITIVO: condeno o reu em R$ 7.154,68 de dano material e R$ 4.000,00 de dano moral = R$ 11.154,68';
    const text = head + '\n' + 'MIolo'.repeat(9000) + '\n' + tail;
    const trimmed = trimDecisionText(text);
    expect(trimmed.length).toBeGreaterThan(MAX_DECISION_TEXT_CHARS - 1000);
    expect(trimmed.startsWith(head)).toBe(true);
    expect(trimmed.endsWith(tail)).toBe(true);
    expect(trimmed).toContain('[... trecho intermediário omitido ...]');
  });

  test('prompt envia o final completo (sem truncar em 6.000)', () => {
    const tail = 'ACORDAO TURMA RECURSAL: nego provimento. Custas e honorarios em 20% — TOTAL R$ 11.154,68';
    const text = 'INICIO\n' + 'evento\n'.repeat(5000) + '\nFIM ' + tail;
    const prompt = buildPrompt(text, '', { officeLabel: 'TESTE', lawyerNames: ['ADVOGADO TESTE'] });
    expect(prompt).toContain(tail);
    expect(prompt).not.toContain('slice(0, 6000)');
  });
});

describe('historyHasNoActiveDeadline — fim dos prazos fantasmas', () => {
  test('topo com "Sem prazo" (Juntada de Alvará) + prazo antigo cumprido -> sem prazo ativo', () => {
    expect(historyHasNoActiveDeadline(PROJUDI_SEM_PRAZO)).toBe(true);
  });

  test('"Intimação cumprido(a)" acima de "Prazo: N dias" -> prazo já cumprido', () => {
    expect(historyHasNoActiveDeadline(PROJUDI_CUMPRIDO)).toBe(true);
  });

  test('nova intimação com prazo acima do cumprimento -> prazo ativo preservado', () => {
    expect(historyHasNoActiveDeadline(PROJUDI_PRAZO_ABERTO)).toBe(false);
  });

  test('texto ambíguo sem marcadores de prazo -> conservador (não toca)', () => {
    expect(historyHasNoActiveDeadline('Despacho de mero expediente. Cumpra-se.')).toBe(false);
    expect(historyHasNoActiveDeadline('')).toBe(false);
  });
});

describe('sanitizeDecisionExtraction — guard de prazo via texto bruto', () => {
  test('IA extraiu prazo mas histórico mostra "Sem prazo" -> identificado=false', () => {
    const out = sanitizeDecisionExtraction(mkParsed(), { text: PROJUDI_SEM_PRAZO });
    expect(out.prazo.identificado).toBe(false);
    expect(out.prazo.dias).toBeNull();
    expect(out.prazo.sugestao_data_limite).toBeNull();
    expect(out.prazo.historico_sem_prazo_ativo).toBe(true);
  });

  test('IA já retornou identificado=false + histórico sem prazo -> flag marcada (pré-seleciona limpeza)', () => {
    const p = mkParsed({ prazo: { identificado: false } });
    const out = sanitizeDecisionExtraction(p, { text: PROJUDI_SEM_PRAZO });
    expect(out.prazo.identificado).toBe(false);
    expect(out.prazo.historico_sem_prazo_ativo).toBe(true);
  });

  test('sem texto informado, prazo extraído é preservado', () => {
    const out = sanitizeDecisionExtraction(mkParsed(), {});
    expect(out.prazo.identificado).toBe(true);
  });

  test('histórico com prazo realmente aberto preserva a extração', () => {
    const out = sanitizeDecisionExtraction(mkParsed(), { text: PROJUDI_PRAZO_ABERTO });
    expect(out.prazo.identificado).toBe(true);
    expect(out.prazo.historico_sem_prazo_ativo).toBeUndefined();
  });
});

describe('Sucumbência — JEC 1º grau vs Turma Recursal', () => {
  test('classe "Recurso Inominado" + vara de Juizado = 2º grau (não JEC 1º grau)', () => {
    expect(isJecFirstDegree(mkParsed({
      dados_processo: { vara: 'Vara do Sistema dos Juizados - Itamaraju', classe: 'Recurso Inominado' }
    }))).toBe(false);
  });

  test('Turma Recursal com "honorários em 20% da condenação" -> preserva e calcula sobre a condenação', () => {
    const p = mkParsed({
      dados_processo: { orgao_julgador: '1ª Turma Recursal do Sistema dos Juizados - Jequié', vara: 'Vara do Sistema dos Juizados - Itamaraju', classe: 'Recurso Inominado' }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.sucumbencia_bloqueada_jec).toBeUndefined();
    expect(out.valores.honorarios_percentual).toBe(20);
    expect(out.valores.honorarios_valor_estimado).toBe(2230.94); // 20% de 11.154,68
  });

  test('sentença de 1º grau JEC com sucumbência extraída indevidamente -> zerada', () => {
    const p = mkParsed({
      tipo_ato: 'Sentença',
      dados_processo: { vara: 'Vara do Sistema dos Juizados', classe: 'Procedimento do Juizado Especial Cível' }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.honorarios_percentual).toBeNull();
    expect(out.valores.sucumbencia_bloqueada_jec).toBe(true);
  });
});

describe('Contratos de fonte — regras do prompt e transparência no modal', () => {
  test('prompt reforça soma das verbas + sucumbência de Turma Recursal e regra anti-prazo-fantasma', () => {
    const src = readSource('pages/api/cases/ai-extract-decision.js');
    expect(src).toContain('TURMA RECURSAL MANTENDO SENTENÇA');
    expect(src).toContain('PRAZOS EM HISTÓRICO DE EVENTOS');
    expect(src).not.toContain('decisionText.slice(0, 6000)');
  });

  test('modal exibe origem da base de cálculo no fallback do Valor da Causa', () => {
    const src = readSource('components/CaseDecisionExtractorModal.js');
    expect(src).toContain('informe o valor da condenação/execução acima para recalcular');
    expect(src).toContain('sobre o Valor da Condenação');
    expect(src).toContain('sobre o Valor da Causa');
    // recalc imediato: sucumbência e total usam editableCondenacao reativo
    expect(src).toContain('awarded_value: condNum');
    expect(src).toContain('Number(editableCondenacao) * (Number(editableHonorariosPercentual)');
  });
});
