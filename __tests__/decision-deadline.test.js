import { resolveDecisionDeadline } from '../lib/decisionDeadline';

describe('resolveDecisionDeadline', () => {
  test('nunca inventa prazo de 15 dias apenas porque a fase sugerida é execução', () => {
    const result = resolveDecisionDeadline({
      fase_sugerida: 'execucao',
      audiencia: { identificada: false, data: null },
      prazo: { identificado: false, sugestao_data_limite: null }
    });

    expect(result).toEqual({ deadlineType: null, deadlineDate: null });
  });

  test('não preenche prazo quando audiência identificada não tem data real', () => {
    const result = resolveDecisionDeadline({
      fase_sugerida: 'instrucao',
      audiencia: { identificada: true, tipo: 'Instrução e Julgamento', data: null },
      prazo: { identificado: false, sugestao_data_limite: null }
    });

    expect(result).toEqual({ deadlineType: null, deadlineDate: null });
  });

  test('usa audiência futura real quando identificada com data', () => {
    const result = resolveDecisionDeadline({
      fase_sugerida: 'instrucao',
      audiencia: { identificada: true, tipo: 'Instrução e Julgamento', data: '2026-11-20' },
      prazo: { identificado: false, sugestao_data_limite: null }
    });

    expect(result).toEqual({
      deadlineType: 'Audiência de Instrução e Julgamento',
      deadlineDate: '2026-11-20'
    });
  });

  test('usa prazo real identificado somente quando houver data limite sugerida', () => {
    const result = resolveDecisionDeadline({
      fase_sugerida: 'execucao',
      audiencia: { identificada: false, data: null },
      prazo: {
        identificado: true,
        tipo: 'Intimação para manifestação',
        sugestao_data_limite: '2026-12-01'
      }
    });

    expect(result).toEqual({
      deadlineType: 'Intimação para manifestação',
      deadlineDate: '2026-12-01'
    });
  });

  test('ignora prazo identificado sem data limite objetiva', () => {
    const result = resolveDecisionDeadline({
      fase_sugerida: 'execucao',
      audiencia: { identificada: false, data: null },
      prazo: { identificado: true, tipo: 'Intimação', sugestao_data_limite: null }
    });

    expect(result).toEqual({ deadlineType: null, deadlineDate: null });
  });
});
