/**
 * reCAPTCHA v3 - verificação server-side
 * Secret ausente => verificação ignorada (dev/testes sem chave configurada)
 */

import logger from './logger';

const VERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify';
const VERIFY_TIMEOUT_MS = 5000;

const ALLOWED_HOSTNAMES = new Set(['app.nevesecosta.com.br', 'localhost', '127.0.0.1']);
const ALLOWED_HOSTNAME_SUFFIX = '.vercel.app';

function minScore() {
  const configured = Number(process.env.RECAPTCHA_MIN_SCORE);
  return Number.isFinite(configured) && configured >= 0 && configured <= 1 ? configured : 0.5;
}

function remoteIp(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req?.socket?.remoteAddress || null;
}

function hostnameAllowed(hostname) {
  const host = String(hostname || '').toLowerCase();
  return ALLOWED_HOSTNAMES.has(host) || host.endsWith(ALLOWED_HOSTNAME_SUFFIX);
}

/**
 * @returns {{ ok: boolean, skipped?: boolean, status?: number, error?: string }}
 */
export async function verifyRecaptcha(token, expectedAction, req) {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) return { ok: true, skipped: true };

  if (!token || typeof token !== 'string') {
    logger('warn', 'RECAPTCHA_MISSING_TOKEN', { action: expectedAction, httpStatus: 400 });
    return { ok: false, status: 400, error: 'Verificação de segurança obrigatória. Recarregue a página e tente novamente.' };
  }

  try {
    const params = new URLSearchParams({ secret, response: token });
    const ip = remoteIp(req);
    if (ip) params.set('remoteip', ip);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
    let data;
    try {
      const response = await fetch(VERIFY_URL, { method: 'POST', body: params, signal: controller.signal });
      data = await response.json();
    } finally {
      clearTimeout(timeout);
    }

    if (!data || data.success !== true) {
      logger('warn', 'RECAPTCHA_VERIFY_FAILED', {
        action: expectedAction,
        httpStatus: 403,
        errorCode: Array.isArray(data?.['error-codes']) ? data['error-codes'].join(',') : 'unknown'
      });
      return { ok: false, status: 403, error: 'Falha na verificação de segurança. Tente novamente.' };
    }

    if (data.action !== expectedAction || !hostnameAllowed(data.hostname) || Number(data.score) < minScore()) {
      logger('warn', 'RECAPTCHA_REJECTED', { action: expectedAction, httpStatus: 403 });
      return { ok: false, status: 403, error: 'Falha na verificação de segurança. Tente novamente.' };
    }

    return { ok: true };
  } catch (error) {
    // Google indisponível: não bloquear cadastros legítimos
    logger('error', 'RECAPTCHA_VERIFY_ERROR', { action: expectedAction });
    return { ok: true, skipped: true };
  }
}
