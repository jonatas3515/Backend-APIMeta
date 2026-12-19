import {
  applyFinancialRules,
  isExtinctionWithoutMerit,
  isJecFirstDegree,
  isSuccumbencySuspendedByJG,
  sanitizeDecisionExtraction
} from '../lib/decisionTaskPolicy';

const baseParsed = (over = {}) => {
  const { dados_processo, valores, ...rest } = over;
  return {
    dados_processo: { orgao_julgador: null, vara: null, classe: null, ...(dados_processo || {}) },
    tipo_ato: 'Sentença',
    resultado: 'procedencia',
    fase_sugerida: 'sentenca',
    data_ato: '2026-11-20',
    prazo: { identificado: false },
    valores: {
      tem_valores: true,
      valor_condenacao: 13500.0,
      honorarios_percentual: 20,
      honorarios_base: 'condenacao',
      honorarios_valor_estimado: 2700.0,
      justica_gratuita: null,
      justica_gratuita_parte: null,
      ...(valores || {})
    },
    tarefas_sugeridas: [],
    tarefas_obsoletas_sugeridas: [],
    ...rest
  };
};

describe('Lei 9.099/95 — Art. 55 (JEC 1º grau sem sucumbência)', () => {
  test('detecta JEC 1º grau por vara/classe', () => {
    expect(isJecFirstDegree(baseParsed({ dados_processo: { vara: 'Vara do Sistema dos Juizados' } }))).toBe(true);
    expect(isJecFirstDegree(baseParsed({ dados_processo: { classe: 'Procedimento do Juizado Especial Cível' } }))).toBe(true);
    expect(isJecFirstDegree(baseParsed({ dados_processo: { orgao_julgador: 'Juizado Especial Cível' } }))).toBe(true);
  });

  test('NÃO é 1º grau quando Turma Recursal / Acórdão', () => {
    expect(isJecFirstDegree(baseParsed({ dados_processo: { orgao_julgador: '1ª Turma Recursal do Sistema dos Juizados' } }))).toBe(false);
    expect(isJecFirstDegree(baseParsed({ tipo_ato: 'Acórdão', dados_processo: { classe: 'Recurso Inominado — Juizado' } }))).toBe(false);
  });

  test('sentença/extinção de 1º grau no JEC -> sucumbência zerada + observação', () => {
    const p = baseParsed({
      dados_processo: { vara: 'Vara do Sistema dos Juizados', classe: 'Procedimento do Juizado Especial Cível' },
      resultado: 'improcedencia'
    });
    const out = applyFinancialRules(p);
    expect(out.valores.honorarios_percentual).toBeNull();
    expect(out.valores.honorarios_valor_estimado).toBeNull();
    expect(out.valores.honorarios_base).toBeNull();
    expect(out.valores.sucumbencia_bloqueada_jec).toBe(true);
    expect(out.valores.sucumbencia_observacao).toMatch(/Art\. 55.*9\.099/);
    // A condenação em si (danos) é mantida — só a sucumbência é vedada
    expect(out.valores.valor_condenacao).toBe(13500.0);
  });

  test('JEC sem honorários extraídos -> sem flag, sem ruído', () => {
    const p = baseParsed({
      dados_processo: { vara: 'Vara do Sistema dos Juizados' },
      valores: { honorarios_percentual: null, honorarios_valor_estimado: null }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.sucumbencia_bloqueada_jec).toBeUndefined();
  });

  test('acórdão de Turma Recursal fixando 20% -> sucumbência preservada e calculada', () => {
    const p = baseParsed({
      tipo_ato: 'Acórdão',
      resultado: 'recurso_negado_provimento',
      fase_sugerida: 'execucao',
      dados_processo: { orgao_julgador: '1ª Turma Recursal do Sistema dos Juizados', classe: 'Recurso Inominado' }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.sucumbencia_bloqueada_jec).toBeUndefined();
    expect(out.valores.honorarios_percentual).toBe(20);
    expect(out.valores.honorarios_valor_estimado).toBe(2700.0);
    expect(out.valores.observacao_correcao_juros).toMatch(/juros e correção monetária/);
  });

  test('tribunal comum 1º grau (não-JEC) -> sucumbência mantida', () => {
    const p = baseParsed({ dados_processo: { vara: '1ª Vara Cível', orgao_julgador: '1ª Vara Cível' } });
    const out = applyFinancialRules(p);
    expect(out.valores.honorarios_percentual).toBe(20);
  });
});

describe('Justiça Gratuita — Art. 98 §3º CPC', () => {
  test('JG do devedor (réu condenado) -> exigibilidade suspensa', () => {
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      resultado: 'procedencia',
      valores: { justica_gratuita: true, justica_gratuita_parte: 'reu' }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.exigibilidade_suspensa_jg).toBe(true);
    expect(out.valores.sucumbencia_observacao).toMatch(/Exigibilidade suspensa.*98, §3º/);
    expect(isSuccumbencySuspendedByJG(p)).toBe(true);
  });

  test('JG da parte credora (autor vencedor) NÃO suspende a sucumbência do réu', () => {
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      resultado: 'procedencia',
      valores: { justica_gratuita: true, justica_gratuita_parte: 'autor' }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.exigibilidade_suspensa_jg).toBeUndefined();
  });

  test('JG ambos -> suspensa', () => {
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      valores: { justica_gratuita: true, justica_gratuita_parte: 'ambos' }
    });
    expect(applyFinancialRules(p).valores.exigibilidade_suspensa_jg).toBe(true);
  });

  test('sem honorários -> nada a suspender', () => {
    const p = baseParsed({
      valores: { justica_gratuita: true, justica_gratuita_parte: 'reu', honorarios_percentual: null, honorarios_valor_estimado: null }
    });
    expect(applyFinancialRules(p).valores.exigibilidade_suspensa_jg).toBeUndefined();
  });
});

describe('Valor da Causa vs Valor da Condenação', () => {
  test('condenação corrigida (13.500) difere da causa (24.309,36) -> mantém a real', () => {
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      valores: { valor_da_causa: 24309.36, valor_condenacao: 13500.0 }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.valor_condenacao).toBe(13500.0);
    expect(out.valores.valor_da_causa).toBe(24309.36);
  });

  test('só valor da causa citado e IA copiou -> valor_condenacao anulado', () => {
    const p = baseParsed({
      tipo_ato: 'Petição / Manifestação',
      resultado: 'peticao_juntada',
      fase_sugerida: 'conciliacao',
      dados_processo: { vara: '1ª Vara Cível' },
      valores: { valor_da_causa: 24309.36, valor_condenacao: 24309.36 }
    });
    const out = applyFinancialRules(p);
    expect(out.valores.valor_condenacao).toBeNull();
    expect(out.valores.valor_condenacao_suspeito).toBe('igual_valor_da_causa');
  });

  test('condenação real igual à causa em sentença procedente -> NÃO anula (fixada)', () => {
    const p = baseParsed({
      tipo_ato: 'Sentença',
      resultado: 'procedencia',
      dados_processo: { vara: '1ª Vara Cível' },
      valores: { valor_da_causa: 13500.0, valor_condenacao: 13500.0 }
    });
    expect(applyFinancialRules(p).valores.valor_condenacao).toBe(13500.0);
  });
});

describe('Execução — nota de juros/correção', () => {
  test('fase execucao + condenação -> nota de juros/correção garantida', () => {
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      fase_sugerida: 'execucao',
      valores: { observacao_correcao_juros: null }
    });
    expect(applyFinancialRules(p).valores.observacao_correcao_juros).toMatch(/juros e correção monetária até o efetivo pagamento/);
  });
});

describe('Integração em sanitizeDecisionExtraction', () => {
  test('pipeline completo aplica as regras financeiras', () => {
    const p = baseParsed({
      dados_processo: { vara: 'Vara do Sistema dos Juizados', polo_representado_sugerido: 'autor' },
      resultado: 'improcedencia'
    });
    const out = sanitizeDecisionExtraction(p, { caseContext: '', openTasks: [] });
    expect(out.valores.honorarios_percentual).toBeNull();
    expect(out.valores.sucumbencia_bloqueada_jec).toBe(true);
  });
});

describe('JEC via caseContext (vara do caso cadastrado)', () => {
  test('IA sem vara na decisão + caso é Juizado -> sucumbência bloqueada', () => {
    const p = baseParsed({
      dados_processo: { vara: null, orgao_julgador: null, classe: 'Cumprimento de Sentença' }
    });
    const ctx = 'PROCESSO JÁ CADASTRADO NO SISTEMA DO ESCRITÓRIO:\n- Vara/Órgão Julgador: Vara do Sistema dos Juizados - ITAMARAJU\n- Fase Atual: execucao';
    const out = applyFinancialRules(p, ctx);
    expect(out.valores.sucumbencia_bloqueada_jec).toBe(true);
    expect(out.valores.honorarios_percentual).toBeNull();
  });

  test('caso de Turma Recursal no contexto -> 2º grau, sucumbência mantida', () => {
    const p = baseParsed({
      dados_processo: { vara: null, orgao_julgador: null, classe: 'Recurso Inominado' }
    });
    const ctx = '- Vara/Órgão Julgador: Sexta Turma Recursal do Sistema dos Juizados Especiais';
    const out = applyFinancialRules(p, ctx);
    expect(out.valores.sucumbencia_bloqueada_jec).toBeUndefined();
    expect(out.valores.honorarios_percentual).toBe(20);
  });

  test('contexto sem linha de vara não dispara falso positivo', () => {
    const p = baseParsed({ dados_processo: { vara: '1ª Vara Cível' } });
    const out = applyFinancialRules(p, '- Título do Caso: Execução — Fulano\n- Fase Atual: execucao');
    expect(out.valores.honorarios_percentual).toBe(20);
  });
});

describe('Extinção sem resolução do mérito', () => {
  test('detecta por resumo/tipo (inadequação da via / art. 485 / sem mérito)', () => {
    const casos = [
      baseParsed({ resumo: 'Extinto o processo, sem resolução do mérito, por inadequação da via processual eleita.' }),
      baseParsed({ resumo: 'Julgo extinto o processo com fundamento no art. 485, IV, do CPC.' }),
      baseParsed({ resultado: 'improcedencia', resumo: 'Arquivado sem julgamento de mérito.' }),
      baseParsed({ extincao_sem_merito: true })
    ];
    for (const p of casos) expect(isExtinctionWithoutMerit(p)).toBe(true);
    // sentença de mérito normal NÃO é extinção
    expect(isExtinctionWithoutMerit(baseParsed({ resumo: 'Julgo procedente o pedido.' }))).toBe(false);
    expect(isExtinctionWithoutMerit(baseParsed({ resumo: 'Julgo improcedente o pedido com resolução de mérito.' }))).toBe(false);
  });

  test('extinção sem mérito em JEC: sucumbência bloqueada + flag + tarefa de origem', () => {
    const p = baseParsed({
      dados_processo: { vara: 'Vara do Sistema dos Juizados', classe: 'Cumprimento de Sentença' },
      resumo: 'Extinto o cumprimento de sentença, sem resolução do mérito, por inadequação da via — execução deve ser promovida nos autos originários.'
    });
    const out = sanitizeDecisionExtraction(p, { caseContext: '', openTasks: [] });
    expect(out.extincao_sem_merito).toBe(true);
    expect(out.valores.sucumbencia_bloqueada_jec).toBe(true);
    expect(out.valores.extincao_sem_merito_observacao).toMatch(/processo de origem/i);
    expect(out.tarefas_sugeridas.some((t) => /honor[áa]rios contratuais.*processo de origem/i.test(t))).toBe(true);
  });

  test('extinção sem mérito fora do JEC: flag + tarefa, sem inventar sucumbência', () => {
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      resumo: 'Extinto o processo, sem resolução do mérito (art. 485, CPC).',
      valores: { honorarios_percentual: null, honorarios_valor_estimado: null, honorarios_base: null }
    });
    const out = sanitizeDecisionExtraction(p, { caseContext: '', openTasks: [] });
    expect(out.extincao_sem_merito).toBe(true);
    expect(out.valores.honorarios_percentual).toBeNull();
    expect(out.tarefas_sugeridas.some((t) => /processo de origem/i.test(t))).toBe(true);
  });

  test('não duplica tarefa se já existe aberta ou já sugerida', () => {
    const existente = 'Avaliar o requerimento dos honorários contratuais nos autos do processo de origem (extinção sem resolução do mérito).';
    const p = baseParsed({
      dados_processo: { vara: '1ª Vara Cível' },
      resumo: 'Extinto sem resolução do mérito.'
    });
    const out = sanitizeDecisionExtraction(p, { caseContext: '', openTasks: [{ id: 't1', title: existente }] });
    expect(out.tarefas_sugeridas.filter((t) => /processo de origem/i.test(t)).length).toBe(0);
  });
});
