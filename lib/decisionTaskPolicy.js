// Política determinística do extrator de decisões/despachos:
// titularidade de prazo (parte contrária), pré-seleção de tarefas no modal,
// anti-duplicidade contra tarefas abertas e normalização de sugestões de obsoletas.
import { computeDeadline } from './legalDeadlineCalendar';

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
export function sanitizeDecisionExtraction(parsed, { caseContext = '', openTasks = [] } = {}) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const tasks = Array.isArray(openTasks) ? openTasks.slice(0, 50) : [];

  const pole = resolveOfficePole(parsed, caseContext);
  if (parsed.prazo && isDeadlineForOpposingParty(parsed.prazo.destinatario, pole)) {
    parsed.prazo.para_parte_contraria = true;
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
