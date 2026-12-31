/**
 * Cliente da API pública do DJEN (Diário de Justiça Eletrônico Nacional).
 * Endpoint de consulta é público (sem autenticação). Respeitar rate limit
 * (x-ratelimit-*) — em 429, aguardar ~1 min antes de retomar.
 * Docs: https://comunicaapi.pje.jus.br/swagger/index.html
 */

import { safeLog, safeError } from './safeLogger.js';

const DJEN_BASE = 'https://comunicaapi.pje.jus.br/api/v1';

function digits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * Converte a configuração do escritório em uma lista de OABs para consulta.
 * Aceita vários números separados por vírgula/ponto-e-vírgula/espaço
 * ("69148,58799") e UFs no mesmo formato; uma UF única vale para todas.
 * Retorna [{ numero, uf }].
 */
export function parseOabList(oabNumbers, oabUfs) {
  const numbers = String(oabNumbers || '')
    .split(/[,;\s]+/)
    .map(digits)
    .filter((n) => n.length >= 3 && n.length <= 8);
  const ufs = String(oabUfs || '')
    .split(/[,;\s]+/)
    .map((u) => u.trim().toUpperCase())
    .filter((u) => /^[A-Z]{2}$/.test(u));
  return numbers.map((numero, i) => ({
    numero,
    uf: ufs[i] || ufs[0] || null
  }));
}

/**
 * Busca comunicações publicadas no DJEN.
 * Pelo menos um filtro é exigido pela API (oab, processo, tribunal, texto, nome ou paginação de 5).
 */
export async function fetchComunicacoes({
  numeroOab,
  ufOab,
  numeroProcesso,
  siglaTribunal,
  nomeParte,
  nomeAdvogado,
  texto,
  dataInicio,
  dataFim,
  meio,
  pagina = 1,
  itensPorPagina = 100,
  timeoutMs = 25000
} = {}) {
  const params = new URLSearchParams();
  if (numeroOab) params.set('numeroOab', digits(numeroOab));
  if (ufOab) params.set('ufOab', String(ufOab).toUpperCase());
  if (numeroProcesso) params.set('numeroProcesso', digits(numeroProcesso));
  if (siglaTribunal) params.set('siglaTribunal', String(siglaTribunal).toUpperCase());
  if (nomeParte) params.set('nomeParte', nomeParte);
  if (nomeAdvogado) params.set('nomeAdvogado', nomeAdvogado);
  if (texto) params.set('texto', texto);
  if (dataInicio) params.set('dataDisponibilizacaoInicio', dataInicio);
  if (dataFim) params.set('dataDisponibilizacaoFim', dataFim);
  if (meio) params.set('meio', meio);
  params.set('pagina', String(pagina));
  params.set('itensPorPagina', String(itensPorPagina));

  const url = `${DJEN_BASE}/comunicacao?${params.toString()}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (response.status === 429) {
      safeLog('warn', 'djen_rate_limited', {});
      return { status: 'rate_limited', error: 'Limite de requisições do DJEN atingido. Tente mais tarde.' };
    }
    if (response.status === 422) {
      return { status: 'invalid', error: 'Consulta DJEN inválida (filtros insuficientes).' };
    }
    if (!response.ok) {
      return { status: 'error', error: `DJEN indisponível (HTTP ${response.status}).` };
    }

    const data = await response.json().catch(() => null);
    const items = (data?.items || []).map(normalizeItem).filter(Boolean);
    return {
      status: 'success',
      count: data?.count ?? items.length,
      items,
      rateLimitRemaining: Number(response.headers?.get?.('x-ratelimit-remaining') || NaN)
    };
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === 'AbortError') {
      return { status: 'error', error: 'Timeout na consulta ao DJEN.' };
    }
    safeError('djen_unexpected_error', err, {});
    return { status: 'error', error: 'Erro inesperado na consulta ao DJEN.' };
  }
}

function normalizeItem(raw) {
  if (!raw || raw.id == null) return null;
  return {
    comunicacao_id: Number(raw.id),
    numero_comunicacao: raw.numeroComunicacao ?? null,
    data_disponibilizacao: raw.data_disponibilizacao || raw.datadisponibilizacao || null,
    sigla_tribunal: raw.siglaTribunal || null,
    tipo_comunicacao: raw.tipoComunicacao || null,
    nome_orgao: raw.nomeOrgao || null,
    numero_processo: raw.numeroprocessocommascara || raw.numero_processo || null,
    numero_processo_normalized: digits(raw.numero_processo || raw.numeroprocessocommascara),
    nome_classe: raw.nomeClasse || null,
    meio: raw.meio || null,
    texto: raw.texto || null,
    link: raw.link || null,
    hash: raw.hash || null,
    destinatarios: Array.isArray(raw.destinatarios) ? raw.destinatarios : [],
    advogados: (Array.isArray(raw.destinatarioadvogados) ? raw.destinatarioadvogados : [])
      .map((d) => d?.advogado)
      .filter(Boolean)
      .map((a) => ({ nome: a.nome, numero_oab: a.numero_oab, uf_oab: a.uf_oab }))
  };
}
