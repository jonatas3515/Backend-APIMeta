export function resolveDecisionDeadline(analysis) {
  const hearing = analysis?.audiencia;
  if (hearing?.identificada && hearing?.data) {
    return {
      deadlineType: hearing.tipo ? `Audiência de ${hearing.tipo}` : 'Audiência de Instrução e Julgamento',
      deadlineDate: hearing.data
    };
  }

  const judicialDeadline = analysis?.prazo;
  if (judicialDeadline?.identificado && judicialDeadline?.sugestao_data_limite && !judicialDeadline?.para_parte_contraria) {
    return {
      deadlineType: judicialDeadline.tipo || 'Prazo Judicial',
      deadlineDate: judicialDeadline.sugestao_data_limite
    };
  }

  return { deadlineType: null, deadlineDate: null };
}
