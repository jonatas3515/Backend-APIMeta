// Política determinística do extrator de decisões/despachos:
// titularidade de prazo (parte contrária), pré-seleção de tarefas no modal,
// anti-duplicidade contra tarefas abertas e normalização de sugestões de obsoletas.
import { computeDeadline } from './legalDeadlineCalendar';
import { daysUntilDateOnly } from './dateOnly';

const PASSIVE_TASK_RE = /^(aguardar|acompanhar\s+(intima[cç][aã]o|cita[cç][aã]o|publica[cç][aã]o|aprecia[cç][aã]o|andamento|despacho|juntada|prazo\s+da\s+parte)|monitorar\s+andamento|verificar\s+andamento)/i;

// Pré-marcar no modal apenas tarefas vinculadas a prazo do escritório ou audiência futura.
// Tarefas orientativas ("Contatar...", "Orientar...", "Avaliar cabimento...") ficam desmarcadas.
const PRESELECT_TASK_RE = /audi[êe]ncia|^\s*(apresentar|protocolar|interpor|recorrer|impugnar|contestar|manifestar|requerer|cumprir|instruir)\b|\b(prazo|data limite)\b/i;

export function normalizeTaskTitle(title) {
  return String(title || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isDuplicateOpenTask(title, openTasks = []) {
  const norm = normalizeTaskTitle(title);
  if (!norm) return false;
  return (openTasks || []).some((t) => {
    const other = normalizeTaskTitle(t && t.title ? t.title : t);
    if (!other) return false;
    return norm === other
      || (norm.length >= 18 && other.includes(norm))
      || (other.length >= 18 && norm.includes(other));
  });
}

export function shouldPreselectSuggestedTask(title) {
  return PRESELECT_TASK_RE.test(String(title || ''));
}

// ---------------------------------------------------------------------------
// Regras jurídicas financeiras determinísticas
// ---------------------------------------------------------------------------

const JEC_ORGAO_RE = /juizado|jec|pequenas\s+causas/;
const SECOND_DEGREE_RE = /turma\s+recursal|c[âa]mara|colegiado|tribunal|recurso\s+inominado|recurso\s+ex[íi]meme/;

// Extrai a linha "- Vara/Órgão Julgador: ..." do caseContext (metadados do caso
// já cadastrado) — a IA pode não repetir a vara na decisão, mas o caso sabe.
function contextCourtLines(caseContext) {
  return String(caseContext || '')
    .split('\n')
    .filter((line) => /^\s*-\s*(Vara\/Órgão Julgador|Vara|Órgão Julgador)\s*:/i.test(line))
    .map((line) => line.toLowerCase());
}

// Detecta Juizado Especial (Lei 9.099/95) em 1º grau a partir dos metadados.
// Turma Recursal / Câmara / Tribunal = 2º grau -> sucumbência é permitida.
export function isJecFirstDegree(parsed, caseContext = '') {
  const dp = (parsed && parsed.dados_processo) || {};
  const orgaos = [dp.orgao_julgador, dp.vara, dp.classe, parsed?.tipo_ato]
    .map((s) => String(s || '').toLowerCase())
    .concat(contextCourtLines(caseContext));
  const isJec = orgaos.some((s) => JEC_ORGAO_RE.test(s));
  if (!isJec) return false;
  const secondDegree = orgaos.some((s) => SECOND_DEGREE_RE.test(s))
    || String(parsed?.tipo_ato || '').toLowerCase().includes('acórdão')
    || String(parsed?.tipo_ato || '').toLowerCase().includes('acordao');
  return !secondDegree;
}

// Extinção/arquivamento SEM resolução do mérito (art. 485 CPC / art. 51 Lei
// 9.099/95): sem êxito neste processo — honorários contratuais não devem ser
// presumidos aqui (em regra requeridos nos autos do processo de origem).
const EXTINCTION_RE = /extin[ct][oa]|arquivad|baixa\s+definitiva|resolu[çc][aã]o\s+por\s+inadequa[çc][aã]o/;
const NO_MERIT_RE = /sem\s+(resolu[çc][aã]o|julgamento|aprecia[çc][aã]o|an[áa]lise|conhecimento)\s+(d[eo]\s+)?m[ée]rito|sem\s+m[ée]rito|inadequa[çc][aã]o\s+da\s+via|art\.?\s*485|art\.?\s*51\b/i;

export function isExtinctionWithoutMerit(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  if (parsed.extincao_sem_merito === true) return true;
  const haystack = [parsed.tipo_ato, parsed.resultado, parsed.resumo, parsed.dados_processo?.classe]
    .map((s) => String(s || ''))
    .join('\n')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  if (!EXTINCTION_RE.test(haystack)) return false;
  const noMerit = NO_MERIT_RE.test(haystack);
  return noMerit;
}

// Polo devedor de honorários sucumbenciais conforme o resultado:
// procedência/recurso provido/acordo -> réu paga; improcedência/recurso negado -> autor paga.
export function resolveSuccumbencyDebtorPole(parsed) {
  const r = String(parsed?.resultado || '').toLowerCase();
  if (/improced|negad|n[aã]o\s+provid/.test(r)) return 'autor';
  if (/proced|provid|acordo|homolog/.test(r)) return 'reu';
  return null;
}

// Justiça Gratuita (Art. 98, §3º CPC): sucumbência contra beneficiária tem
// exigibilidade suspensa — não é crédito líquido a receber.
export function isSuccumbencySuspendedByJG(parsed) {
  const v = (parsed && parsed.valores) || {};
  if (v.justica_gratuita !== true) return false;
  const hasFees = (Number(v.honorarios_percentual) > 0) || (Number(v.honorarios_valor_estimado) > 0);
  if (!hasFees) return false;
  const parte = String(v.justica_gratuita_parte || '').toLowerCase();
  if (parte === 'ambos') return true;
  const debtor = resolveSuccumbencyDebtorPole(parsed);
  return !!debtor && parte === debtor;
}

// Art. 55 da Lei 9.099/95: em 1º grau nos Juizados não há condenação em
// honorários sucumbenciais (salvo litigância de má-fé, que a IA só extrai se
// expressamente fixada — nesse caso sinalizamos, mas não confiamos cegamente).
export function applyFinancialRules(parsed, caseContext = '') {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const v = parsed.valores;
  if (!v || typeof v !== 'object') return parsed;

  // Extinção sem resolução do mérito: sinaliza para o modal (contratual não
  // se presume neste processo — em regra requerido nos autos de origem).
  if (isExtinctionWithoutMerit(parsed)) {
    parsed.extincao_sem_merito = true;
    const note = 'Processo extinto sem resolução do mérito — honorários contratuais não se presumem devidos neste processo (avaliar requerimento nos autos do processo de origem).';
    if (!String(v.observacao_correcao_juros || '').includes('extinto sem resolução')) {
      v.extincao_sem_merito_observacao = note;
    }
  }

  // 1) Valor da causa NUNCA é valor de condenação.
  const cond = Number(v.valor_condenacao);
  const causa = Number(v.valor_da_causa);
  if (Number.isFinite(cond) && Number.isFinite(causa) && causa > 0 && cond === causa) {
    const condemnatory = /proced|provid|acordo|homolog|condena/i.test(String(parsed.resultado || ''))
      || /senten|ac[óo]rd|conden/i.test(String(parsed.tipo_ato || ''));
    if (!condemnatory) {
      v.valor_condenacao = null;
      v.valor_condenacao_suspeito = 'igual_valor_da_causa';
    }
  }

  const condFinal = Number(v.valor_condenacao);
  const hasCondenacao = Number.isFinite(condFinal) && condFinal > 0;

  // 2) JEC 1º grau: sem sucumbência (Art. 55 Lei 9.099/95).
  if (isJecFirstDegree(parsed, caseContext)) {
    const hadFees = Number(v.honorarios_percentual) > 0 || Number(v.honorarios_valor_estimado) > 0;
    if (hadFees) {
      v.sucumbencia_bloqueada_jec = true;
      v.sucumbencia_observacao = 'Sem honorários sucumbenciais em 1º grau no Juizado Especial (Art. 55, Lei 9.099/95) — sucumbência só existe em 2º grau / Turma Recursal ou litigância de má-fé expressamente declarada.';
      v.honorarios_percentual = null;
      v.honorarios_base = null;
      v.honorarios_valor_estimado = null;
    }
  }

  // 3) Justiça Gratuita: sucumbência suspensa não é líquida a receber.
  if (isSuccumbencySuspendedByJG(parsed)) {
    v.exigibilidade_suspensa_jg = true;
    v.sucumbencia_observacao = 'Exigibilidade suspensa — Justiça Gratuita (Art. 98, §3º CPC)';
  }

  // Recalcula a estimativa se há base + percentual válidos.
  const pct = Number(v.honorarios_percentual);
  if (hasCondenacao && Number.isFinite(pct) && pct > 0 && !v.sucumbencia_bloqueada_jec) {
    v.honorarios_valor_estimado = Number(((condFinal * pct) / 100).toFixed(2));
  }

  // 4) Execução/cumprimento: crédito sujeito a juros e correção monetária.
  if (String(parsed.fase_sugerida || '').toLowerCase() === 'execucao' && hasCondenacao) {
    const note = 'Valor sujeito a juros e correção monetária até o efetivo pagamento.';
    if (!String(v.observacao_correcao_juros || '').includes('juros e correção monetária')) {
      v.observacao_correcao_juros = (v.observacao_correcao_juros ? `${v.observacao_correcao_juros} ` : '') + note;
    }
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// Guard determinístico contra prazos fantasmas em histórico de eventos
// (Projudi/PJe: eventos mais recentes no topo = menor posição no texto).
// ---------------------------------------------------------------------------

const HISTORY_TOP_CHARS = 3000;
const NO_DEADLINE_TOP_RE = /sem\s+prazo|transitad[oa]\s+em\s+julgado|baixa\s+definitiva/;
const PRAZO_DAYS_RE = /prazo\s*:\s*\d+\s*dias/g;
const FULFILLED_RE = /intima[cç][aã]o\s+cumprid|cumprido\s*\(a\)|decorrido\s+prazo/g;

function normalizeHistory(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

// Retorna true quando o histórico prova que NÃO há prazo ativo:
//  a) movimentação mais recente (topo) indica explicitamente "Sem prazo" /
//     transitado em julgado / baixa definitiva; ou
//  b) todo "Prazo: N dias" do histórico está ABAIXO (mais antigo) de um evento
//     de cumprimento ("Intimação cumprido(a)", "Decorrido prazo") — sem nova
//     intimação com prazo acima dele.
// Em caso de ambiguidade retorna false (conservador: não toca no prazo).
export function historyHasNoActiveDeadline(text) {
  const norm = normalizeHistory(text);
  if (!norm) return false;

  if (NO_DEADLINE_TOP_RE.test(norm.slice(0, HISTORY_TOP_CHARS))) return true;

  const prazoPositions = [];
  let m;
  PRAZO_DAYS_RE.lastIndex = 0;
  while ((m = PRAZO_DAYS_RE.exec(norm)) !== null) prazoPositions.push(m.index);
  if (!prazoPositions.length) return false;

  const fulfilledPositions = [];
  FULFILLED_RE.lastIndex = 0;
  while ((m = FULFILLED_RE.exec(norm)) !== null) fulfilledPositions.push(m.index);
  if (!fulfilledPositions.length) return false;

  // Evento mais recente = índice menor. Se nenhum "Prazo: N dias" está ACIMA
  // do cumprimento mais recente, todos os prazos já foram cumpridos/decorridos.
  const earliestFulfill = Math.min(...fulfilledPositions);
  return !prazoPositions.some((p) => p < earliestFulfill);
}

// Oferta de limpeza de prazo anterior no modal: caso já possui deadline_date
// e a análise atual não trouxe prazo ativo para o escritório (sem prazo na
// movimentação mais recente OU prazo exclusivo da parte contrária).
export function canOfferClearDeadline({ deadlineDate, prazo }) {
  return Boolean(deadlineDate) && (prazo?.identificado === false || prazo?.para_parte_contraria === true);
}

// Pré-marcação do checkbox "Limpar prazo anterior": somente quando o guard
// determinístico provou ausência de prazo ativo, ou quando o prazo anterior
// já venceu e a única movimentação nova era da parte contrária. Nos demais
// casos o checkbox aparece desmarcado (decisão sempre humana).
export function shouldSuggestClearDeadline({ deadlineDate, prazo }) {
  if (!canOfferClearDeadline({ deadlineDate, prazo })) return false;
  if (prazo?.historico_sem_prazo_ativo === true) return true;
  const expired = (daysUntilDateOnly(deadlineDate) ?? 0) < 0;
  return prazo?.para_parte_contraria === true && expired;
}

// Prazo corre exclusivamente para a parte contrária?
export function isDeadlineForOpposingParty(destinatario, officePole) {
  const d = String(destinatario || '').trim().toLowerCase();
  const p = String(officePole || '').trim().toLowerCase();
  if (!d || d === 'ambos' || (p !== 'autor' && p !== 'reu')) return false;
  return d !== p;
}

export function resolveOfficePole(parsed, caseContext) {
  const p = String(parsed?.dados_processo?.polo_representado_sugerido || '').trim().toLowerCase();
  if (p === 'autor' || p === 'reu') return p;
  const m = String(caseContext || '').match(/Polo Representado pelo Escrit[óo]rio:[^\n]*\('(autor|reu)'\)/i);
  return m ? m[1].toLowerCase() : null;
}

// Pós-processamento determinístico da resposta da IA.
export function sanitizeDecisionExtraction(parsed, { caseContext = '', openTasks = [], text = '' } = {}) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const tasks = Array.isArray(openTasks) ? openTasks.slice(0, 50) : [];

  const pole = resolveOfficePole(parsed, caseContext);
  if (parsed.prazo && isDeadlineForOpposingParty(parsed.prazo.destinatario, pole)) {
    parsed.prazo.para_parte_contraria = true;
  }

  // Guard contra prazos fantasmas: histórico indica explicitamente "Sem prazo"
  // na movimentação mais recente ou todos os prazos já foram cumpridos.
  // A flag é marcada mesmo quando a IA já retornou identificado=false — ela
  // sinaliza ao modal que a ausência de prazo é comprovada pelo histórico.
  if (parsed.prazo && text && historyHasNoActiveDeadline(text)) {
    if (parsed.prazo.identificado) {
      parsed.prazo.identificado = false;
      parsed.prazo.dias = null;
      parsed.prazo.sugestao_data_limite = null;
    }
    parsed.prazo.historico_sem_prazo_ativo = true;
  }

  // Data limite determinística (recesso forense 20/12-20/01 + feriados
  // nacionais): sobrescreve a aritmética da IA quando há dias + tipo_dias.
  if (parsed.prazo && parsed.prazo.identificado !== false) {
    const dias = Number(parsed.prazo.dias);
    if (Number.isFinite(dias) && dias > 0) {
      const startDate = parsed.data_ato || new Date().toISOString().slice(0, 10);
      const computed = computeDeadline(startDate, dias, parsed.prazo.tipo_dias);
      if (computed) {
        parsed.prazo.sugestao_data_limite = computed;
        parsed.prazo.calculo_calendario_forense = true;
      }
    }
  }

  parsed.tarefas_sugeridas = (Array.isArray(parsed.tarefas_sugeridas) ? parsed.tarefas_sugeridas : [])
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t) => t.length > 0 && !PASSIVE_TASK_RE.test(t) && !isDuplicateOpenTask(t, tasks));

  // Regras financeiras jurídicas determinísticas (JEC 1º grau, JG, causa vs condenação).
  applyFinancialRules(parsed, caseContext);

  // Extinção sem mérito: sugere a providência prática correta (honorários
  // contratuais do escritório são requeridos nos autos do processo de origem).
  if (parsed.extincao_sem_merito === true) {
    const originFeeTask = 'Avaliar o requerimento dos honorários contratuais nos autos do processo de origem (extinção sem resolução do mérito).';
    const alreadySuggested = (parsed.tarefas_sugeridas || []).some((t) => isDuplicateOpenTask(t, [originFeeTask]));
    if (!alreadySuggested && !isDuplicateOpenTask(originFeeTask, tasks)) {
      parsed.tarefas_sugeridas = [...(parsed.tarefas_sugeridas || []), originFeeTask];
    }
  }

  const obsoleteRaw = Array.isArray(parsed.tarefas_obsoletas_sugeridas) ? parsed.tarefas_obsoletas_sugeridas : [];
  parsed.tarefas_obsoletas_sugeridas = obsoleteRaw
    .map((s) => {
      const sTitle = typeof s === 'string' ? s : ((s && s.title) || '');
      const match = tasks.find((t) => t && t.id && isDuplicateOpenTask(sTitle, [t]));
      return match ? { id: match.id, title: match.title } : null;
    })
    .filter(Boolean);

  return parsed;
}
