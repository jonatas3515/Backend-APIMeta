/**
 * Cliente leve para consulta pública ao DataJud/CNJ.
 * Nunca registra a API key, headers, URL, alias ou respostas completas.
 */

import { createClient } from '@supabase/supabase-js';
import { DATAJUD_BASE_URL, resolveCourtAlias, getCourtName, inferCourtCodeFromCNJ } from './datajudCourts';
import { safeLog, safeError } from './safeLogger';

function normalizeProcessNumber(number) {
  return String(number || '').replace(/\D/g, '');
}

function formatProcessNumber(number) {
  const n = normalizeProcessNumber(number);
  if (n.length !== 20) return n;
  return `${n.slice(0, 7)}-${n.slice(7, 9)}.${n.slice(9, 13)}.${n.slice(13, 14)}.${n.slice(14, 16)}.${n.slice(16, 20)}`;
}

function validateProcessNumber(number) {
  const n = normalizeProcessNumber(number);
  if (n.length !== 20) return { valid: false, error: 'Número CNJ deve conter 20 dígitos.' };

  // Verificação ISO 7064 Mod 97, Base 10 (CNJ)
  // DV nas posições 7 e 8; para validar, desloca o DV para o final do número.
  const base = n.slice(0, 7) + n.slice(9) + n.slice(7, 9);
  let mod = 0;
  for (let i = 0; i < base.length; i++) {
    mod = (mod * 10 + parseInt(base[i], 10)) % 97;
  }
  if (mod !== 1) {
    return { valid: false, error: 'Dígitos verificadores do CNJ não conferem.' };
  }

  return { valid: true, normalized: n, formatted: formatProcessNumber(n) };
}

export function validateAndNormalizeCNJ(number) {
  return validateProcessNumber(number);
}

export function resolveDataJudAlias(tribunalCode) {
  const alias = resolveCourtAlias(tribunalCode);
  if (!alias) {
    return { ok: false, error: 'Tribunal ainda não habilitado para consulta automática via DataJud. Utilize o acompanhamento oficial e solicite a inclusão ao administrador.' };
  }
  return { ok: true, alias };
}

// O CNJ rotaciona a chave pública do DataJud periodicamente (anunciado em
// https://datajud-wiki.cnj.jus.br/api-publica/acesso/). Estratégia: usa a chave
// persistida em _internal_secrets (atualizada na ultima rotação detectada),
// senão a do env. Se a requisição voltar 401/403, re-busca a chave na wiki,
// persiste e tenta de novo — auto-recuperação sem intervenção manual.
const DATAJUD_WIKI_URL = 'https://datajud-wiki.cnj.jus.br/api-publica/acesso/';
let cachedApiKey = null;

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  return url && key ? createClient(url, key) : null;
}

async function resolveDataJudKey() {
  if (cachedApiKey) return cachedApiKey;
  try {
    const supabase = getServiceClient();
    if (supabase) {
      const { data } = await supabase
        .from('_internal_secrets')
        .select('value')
        .eq('name', 'datajud_api_key')
        .maybeSingle();
      if (data?.value) {
        cachedApiKey = data.value;
        return cachedApiKey;
      }
    }
  } catch {}
  return process.env.DATAJUD_API_KEY || null;
}

async function refreshDataJudKey(requestId) {
  try {
    const fetchOpts = typeof AbortSignal?.timeout === 'function'
      ? { signal: AbortSignal.timeout(10000) }
      : {};
    const res = await fetch(DATAJUD_WIKI_URL, fetchOpts);
    const html = await res.text();
    // A wiki é Docusaurus: a chave vem como "Authorization: APIKey <strong>KEY</strong>"
    const match = html.match(/APIKey\s*<strong>\s*([A-Za-z0-9+/=]{20,})\s*<\/strong>/i)
      || html.match(/APIKey\s+([A-Za-z0-9+/=]{20,})/);
    if (!match) return null;
    const newKey = match[1];
    try {
      const supabase = getServiceClient();
      if (supabase) {
        await supabase.from('_internal_secrets')
          .upsert({ name: 'datajud_api_key', value: newKey }, { onConflict: 'name' });
      }
    } catch {}
    cachedApiKey = newKey;
    safeLog('info', 'datajud_key_rotated', { requestId });
    return newKey;
  } catch {
    return null;
  }
}

export async function queryDataJud({ processNumber, tribunalCode, timeoutMs = 25000, requestId = 'datajud' }) {
  const validation = validateProcessNumber(processNumber);
  if (!validation.valid) {
    safeLog('warn', 'datajud_invalid_cnj', {
      requestId,
      reason: 'cnj_validation_failed',
      hasProcessNumber: !!processNumber,
    });
    return { status: 'invalid', error: validation.error };
  }

  // Sem tribunal informado (ou invalido), deriva do proprio numero CNJ
  const effectiveCourt = tribunalCode || inferCourtCodeFromCNJ(validation.normalized);
  const aliasRes = resolveDataJudAlias(effectiveCourt);
  if (!aliasRes.ok) {
    safeLog('warn', 'datajud_invalid_court', {
      requestId,
      tribunalCode,
    });
    return { status: 'invalid', error: aliasRes.error };
  }

  const apiKey = await resolveDataJudKey();
  if (!apiKey) {
    safeLog('error', 'datajud_key_missing', {
      requestId,
      tribunalCode,
    });
    return { status: 'error', error: 'Chave DataJud não configurada no servidor.' };
  }

  const url = `${DATAJUD_BASE_URL}/${aliasRes.alias}/_search`;
  const body = {
    query: {
      match: {
        numeroProcesso: validation.normalized
      }
    }
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  const doFetch = (key) => fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `APIKey ${key}`
    },
    body: JSON.stringify(body),
    signal: controller.signal
  });

  try {
    let response = await doFetch(apiKey);

    // Chave rotacionada pelo CNJ: re-busca a vigente na wiki oficial e retenta 1x
    if (response.status === 401 || response.status === 403) {
      const newKey = await refreshDataJudKey(requestId);
      if (newKey && newKey !== apiKey) {
        response = await doFetch(newKey);
      }
    }

    clearTimeout(timeout);

    if (response.status === 429) {
      safeLog('warn', 'datajud_rate_limited', {
        requestId,
        tribunalCode,
        status: response.status,
      });
      return { status: 'rate_limited', error: 'Limite de requisições atingido. Tente mais tarde.' };
    }
    if (response.status >= 500) {
      safeLog('warn', 'datajud_server_error', {
        requestId,
        tribunalCode,
        status: response.status,
      });
      return { status: 'error', error: 'Consulta temporariamente indisponível. Tente novamente mais tarde.' };
    }
    if (response.status === 401 || response.status === 403) {
      safeLog('warn', 'datajud_auth_error', {
        requestId,
        tribunalCode,
        status: response.status,
      });
      return { status: 'error', error: 'Autenticação com DataJud falhou. Verifique a API key.' };
    }

    const data = await response.json().catch(() => null);
    if (!data || !response.ok) {
      return { status: 'error', error: 'Resposta inválida do DataJud.' };
    }

    const hits = data?.hits?.hits || [];
    if (hits.length === 0) {
      safeLog('info', 'datajud_not_found', {
        requestId,
        tribunalCode,
      });
      return { status: 'not_found', error: 'Processo não localizado na fonte consultada. Confira número e tribunal.' };
    }

    const proc = hits[0]._source || {};
    const hasRestricted = proc.sigilo === 'Sigiloso' || proc.sigilo === 'Restrito';
    if (hasRestricted) {
      safeLog('info', 'datajud_restricted', {
        requestId,
        tribunalCode,
      });
      return { status: 'restricted', error: 'Dados não disponíveis pela fonte pública. Acompanhe pelo sistema oficial apropriado.' };
    }

    const rawMovements = (proc.movimentos || []).map((m, idx) => ({
      external_id: String(m.identificadorMovimento || m.sequencia || idx),
      date: m.dataHora,
      text: String(m.nome || m.descricao || '').trim()
    }));

    rawMovements.sort((a, b) => new Date(b.date) - new Date(a.date));

    const movements = rawMovements.slice(0, 30);
    const lastMovement = movements[0] || null;

    return {
      status: 'success',
      source: 'datajud',
      tribunalCode,
      processNumber: validation.normalized,
      processNumberFormatted: validation.formatted,
      court: {
        name: proc.tribunal || courtNameFromCode(effectiveCourt),
        code: effectiveCourt,
        unit: proc.orgaoJulgador?.nome || proc.unidadeJudiciaria || null,
        instance: proc.instancia || null
      },
      caseClass: proc.classe?.nome || null,
      mainSubject: proc.assuntos?.map((a) => a.nome).join('; ') || null,
      distributionDate: proc.dataAjuizamento || null,
      lastMovement,
      movements,
      publicUrl: null
    };
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === 'AbortError') {
      safeLog('warn', 'datajud_timeout', {
        requestId,
        tribunalCode,
        timeoutMs,
      });
      return { status: 'error', error: 'Timeout na consulta ao DataJud.' };
    }
    safeError('datajud_unexpected_error', err, {
      requestId,
      tribunalCode,
      timeoutMs,
    });
    return { status: 'error', error: 'Erro inesperado na consulta. Tente novamente mais tarde.' };
  }
}

function courtNameFromCode(code) {
  return getCourtName(code);
}
