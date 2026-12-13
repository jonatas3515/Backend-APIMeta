/**
 * Cenário Dalcineia: cliente no POLO PASSIVO (Réu/Executada), SISBAJUD
 * desbloqueado/valor irrisório, intimação exclusiva do Exequente e tarefas
 * antigas abertas — deve resultar em:
 *  - zero prazo lançado no caso (para_parte_contraria)
 *  - zero tarefa duplicada
 *  - tarefa orientativa desmarcada por padrão
 *  - sugestão de conclusão de obsoleta apenas sinalizada (nunca automática)
 */

import fs from 'fs';
import path from 'path';
import {
  sanitizeDecisionExtraction,
  shouldPreselectSuggestedTask,
  isDeadlineForOpposingParty,
  isDuplicateOpenTask,
  resolveOfficePole,
} from '../lib/decisionTaskPolicy';
import { resolveDecisionDeadline } from '../lib/decisionDeadline';

const readSource = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const DALCINEIA_CONTEXT = [
  'PROCESSO JÁ CADASTRADO NO SISTEMA DO ESCRITÓRIO:',
  '- Título do Caso: Cumprimento de Sentença — DALCINEIA SANTOS DA HORA',
  "- Polo Representado pelo Escritório: RÉU / EXECUTADO (Defesa) ('reu')",
  '- Nome do Cliente do Escritório: DALCINEIA SANTOS DA HORA',
].join('\n');

const DALCINEIA_OPEN_TASKS = [
  { id: 'task-1', title: 'Avaliar cabimento de impugnação ao cumprimento de sentença por impenhorabilidade ou excesso de execução' },
  { id: 'task-2', title: 'Contatar e orientar a cliente executada sobre a ordem de bloqueio judicial (SISBAJUD)' },
];

// Resposta típica da IA para o despacho de desbloqueio/intimação ao exequente
const makeDalcineiaAnalysis = () => ({
  dados_processo: {
    numero_processo: '0001234-56.2026.8.05.0120',
    autor: 'BANCO EXEQUENTE S.A.',
    reu: 'DALCINEIA SANTOS DA HORA',
    cliente_provavel: 'DALCINEIA SANTOS DA HORA',
    polo_representado_sugerido: 'reu',
  },
  tipo_ato: 'Despacho',
  resumo: 'Desbloqueio de valores (SISBAJUD) por valor irrisório; intima-se o exequente para manifestação.',
  resultado: 'mero_expediente',
  fase_sugerida: 'execucao',
  audiencia: { identificada: false, tipo: null, data: null, hora: null, modalidade: null },
  prazo: {
    identificado: true,
    tipo: 'Manifestação do exequente sobre desbloqueio',
    destinatario: 'autor',
    dias: 15,
    tipo_dias: 'corridos',
    sugestao_data_limite: '2026-12-30',
  },
  tarefas_sugeridas: [
    'Contatar e orientar a cliente executada sobre a ordem de bloqueio judicial (SISBAJUD)', // duplicada
    'Avaliar necessidade de impugnação ao cumprimento de sentença', // orientativa
  ],
  tarefas_obsoletas_sugeridas: [
    'Avaliar cabimento de impugnação ao cumprimento de sentença por impenhorabilidade ou excesso de execução',
  ],
});

describe('Cenário Dalcineia — polo passivo + SISBAJUD desbloqueado', () => {
  test('prazo exclusivo do exequente é marcado como parte contrária e não vira prazo do caso', () => {
    const analysis = sanitizeDecisionExtraction(makeDalcineiaAnalysis(), {
      caseContext: DALCINEIA_CONTEXT,
      openTasks: DALCINEIA_OPEN_TASKS,
    });

    expect(analysis.prazo.para_parte_contraria).toBe(true);
    // resolveDecisionDeadline nunca converte prazo da parte contrária em deadline do caso
    const resolved = resolveDecisionDeadline(analysis);
    expect(resolved.deadlineType).toBeNull();
    expect(resolved.deadlineDate).toBeNull();
  });

  test('tarefa duplicada de tarefa aberta existente é removida', () => {
    const analysis = sanitizeDecisionExtraction(makeDalcineiaAnalysis(), {
      caseContext: DALCINEIA_CONTEXT,
      openTasks: DALCINEIA_OPEN_TASKS,
    });

    const titles = analysis.tarefas_sugeridas;
    expect(titles).not.toContain('Contatar e orientar a cliente executada sobre a ordem de bloqueio judicial (SISBAJUD)');
    // sobra apenas a orientativa (avaliar impugnação — título diferente da aberta)
    expect(titles).toEqual(['Avaliar necessidade de impugnação ao cumprimento de sentença']);
  });

  test('tarefa orientativa vem desmarcada por padrão (pré-seleção só para prazo/audiência)', () => {
    expect(shouldPreselectSuggestedTask('Contatar e orientar a cliente executada sobre a ordem de bloqueio judicial (SISBAJUD)')).toBe(false);
    expect(shouldPreselectSuggestedTask('Avaliar cabimento de impugnação ao cumprimento de sentença por impenhorabilidade')).toBe(false);
    // vinculadas a prazo/audiência seguem pré-marcadas
    expect(shouldPreselectSuggestedTask('Participar da audiência de conciliação designada para 20/01/2027')).toBe(true);
    expect(shouldPreselectSuggestedTask('Apresentar Impugnação ao cumprimento de sentença no prazo legal')).toBe(true);
    expect(shouldPreselectSuggestedTask('Protocolar Recurso Inominado')).toBe(true);
  });

  test('tarefa obsoleta é sugerida ligada à tarefa aberta real (id + título exato)', () => {
    const analysis = sanitizeDecisionExtraction(makeDalcineiaAnalysis(), {
      caseContext: DALCINEIA_CONTEXT,
      openTasks: DALCINEIA_OPEN_TASKS,
    });

    expect(analysis.tarefas_obsoletas_sugeridas).toEqual([
      { id: 'task-1', title: DALCINEIA_OPEN_TASKS[0].title },
    ]);
  });

  test('sem tarefas abertas no contexto, obsoletas não casam com nada', () => {
    const analysis = sanitizeDecisionExtraction(makeDalcineiaAnalysis(), {
      caseContext: DALCINEIA_CONTEXT,
      openTasks: [],
    });
    expect(analysis.tarefas_obsoletas_sugeridas).toEqual([]);
  });
});

describe('Titularidade do prazo — isDeadlineForOpposingParty', () => {
  test.each([
    ['autor', 'reu', true],   // exequente intimado, escritório no réu
    ['reu', 'autor', true],   // réu intimado, escritório no autor
    ['ambos', 'reu', false],  // ambas as partes -> prazo do escritório também
    ['ambos', 'autor', false],
    ['reu', 'reu', false],    // prazo do nosso polo
    ['autor', 'autor', false],
    [null, 'reu', false],
    ['autor', null, false],   // polo desconhecido -> não bloqueia
  ])('destinatario=%s polo=%s → %s', (dest, pole, expected) => {
    expect(isDeadlineForOpposingParty(dest, pole)).toBe(expected);
  });

  test('polo pode ser inferido do caseContext quando a IA não retorna', () => {
    expect(resolveOfficePole({}, DALCINEIA_CONTEXT)).toBe('reu');
    expect(resolveOfficePole({ dados_processo: {} }, "Polo Representado pelo Escritório: AUTOR ('autor')")).toBe('autor');
    expect(resolveOfficePole({ dados_processo: { polo_representado_sugerido: 'autor' } }, DALCINEIA_CONTEXT)).toBe('autor');
  });
});

describe('Anti-duplicidade — isDuplicateOpenTask', () => {
  const open = [{ id: 't1', title: 'Contatar e orientar a cliente executada sobre SISBAJUD' }];
  test('título idêntico é duplicado', () => {
    expect(isDuplicateOpenTask('Contatar e orientar a cliente executada sobre SISBAJUD', open)).toBe(true);
  });
  test('título contido/contendo é duplicado', () => {
    expect(isDuplicateOpenTask('Contatar e orientar a cliente executada sobre SISBAJUD imediatamente', open)).toBe(true);
  });
  test('título distinto não é duplicado', () => {
    expect(isDuplicateOpenTask('Apresentar contrarrazões ao recurso', open)).toBe(false);
  });
  test('acentos e caixa são ignorados', () => {
    expect(isDuplicateOpenTask('contatar e orientar a cliente executada sobre sisbajud', open)).toBe(true);
  });
});

describe('Audiência identificada continua resolvendo deadline mesmo com prazo da parte contrária', () => {
  test('audiência futura tem prioridade e não é bloqueada', () => {
    const analysis = {
      audiencia: { identificada: true, tipo: 'Instrução e Julgamento', data: '2027-01-20', hora: '14:00' },
      prazo: { identificado: true, destinatario: 'autor', sugestao_data_limite: '2026-12-30', para_parte_contraria: true },
    };
    const resolved = resolveDecisionDeadline(analysis);
    expect(resolved.deadlineType).toBe('Audiência de Instrução e Julgamento');
    expect(resolved.deadlineDate).toBe('2027-01-20');
  });
});

describe('Wiring — API e modal', () => {
  test('API expõe destinatario + obsoletas no schema e usa sanitizeDecisionExtraction', () => {
    const src = readSource('pages/api/cases/ai-extract-decision.js');
    expect(src).toContain('"destinatario"');
    expect(src).toContain('tarefas_obsoletas_sugeridas');
    expect(src).toContain('sanitizeDecisionExtraction');
    expect(src).toContain('openTasks');
    // regra SISBAJUD negativo/cancelado/desbloqueado
    expect(src).toMatch(/NEGATIVA,?\s*CANCELADA ou DESBLOQUEADA/i);
    expect(src).toMatch(/TITULARIDADE DO PRAZO/);
  });

  test('modal desmarca applyDeadline em prazo da parte contrária e pré-seleciona só prazo/audiência', () => {
    const src = readSource('components/CaseDecisionExtractorModal.js');
    expect(src).toContain('shouldPreselectSuggestedTask');
    expect(src).toContain('para_parte_contraria');
    expect(src).toContain('setApplyDeadline(!ana?.prazo?.para_parte_contraria)');
    expect(src).toContain('Prazo correndo para a parte contrária');
    expect(src).toContain('openTasks');
    expect(src).toContain('tarefas_obsoletas_sugeridas');
    expect(src).toContain('possível obsoleta');
  });
});
