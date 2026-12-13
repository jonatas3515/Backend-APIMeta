import { createClient } from '@supabase/supabase-js';
import { supabaseServer } from '../../../lib/supabaseServer';
import { safeLog, safeError } from '../../../lib/safeLogger';

// Fluxo seguro de "Esqueci minha senha":
// - Rate limit por IP e por e-mail (best-effort por instância serverless);
// - Só dispara e-mail oficial do Supabase para usuário cadastrado e ATIVO;
// - Resposta 200 genérica em todos os cenários (anti-enumeração);
// - Auditoria sanitizada: nunca registra e-mail completo, token ou link.

const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX = 10;
const EMAIL_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_MAX = 3;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ipBuckets = new Map();
const emailBuckets = new Map();

function clientIp(req) {
  return (req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim()
    || req?.socket?.remoteAddress
    || 'unknown';
}

function hitBucket(map, key, windowMs, max) {
  const now = Date.now();
  const bucket = map.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > bucket.resetAt) {
    bucket.count = 0;
    bucket.resetAt = now + windowMs;
  }
  bucket.count += 1;
  map.set(key, bucket);
  return bucket.count > max;
}

// Limpa buckets antigos para não crescer sem limite na instância.
function prune(map, windowMs) {
  if (map.size <= 2000) return;
  const now = Date.now();
  for (const [key, bucket] of map.entries()) {
    if (now > bucket.resetAt + windowMs) map.delete(key);
  }
}

function resolveRedirectTo(req) {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || '').trim();
  if (configured) return `${configured.replace(/\/+$/, '')}/auth/reset-password`;
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (host) return `${proto}://${host}/auth/reset-password`;
  return 'https://app.nevesecosta.com.br/auth/reset-password';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido' });
  }

  const GENERIC_OK = { ok: true, message: 'Se este e-mail estiver cadastrado e ativo, você receberá um link para redefinir sua senha.' };

  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 320);
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Informe um e-mail válido.' });
  }

  if (!supabaseServer) {
    return res.status(200).json(GENERIC_OK);
  }

  const ip = clientIp(req);
  prune(ipBuckets, IP_WINDOW_MS);
  prune(emailBuckets, EMAIL_WINDOW_MS);

  if (hitBucket(ipBuckets, ip, IP_WINDOW_MS, IP_MAX)) {
    safeLog('warn', 'forgot_password_rate_limited', { route: '/api/auth/forgot-password', scope: 'ip' });
    return res.status(200).json(GENERIC_OK);
  }
  if (hitBucket(emailBuckets, email, EMAIL_WINDOW_MS, EMAIL_MAX)) {
    safeLog('warn', 'forgot_password_rate_limited', { route: '/api/auth/forgot-password', scope: 'email' });
    return res.status(200).json(GENERIC_OK);
  }

  try {
    // Gate: e-mail precisa pertencer a um usuário cadastrado e ATIVO.
    const { data: userRow } = await supabaseServer
      .from('users')
      .select('id, is_active')
      .eq('email', email)
      .eq('is_active', true)
      .maybeSingle();

    if (!userRow) {
      safeLog('info', 'forgot_password_skipped', { route: '/api/auth/forgot-password', outcome: 'not_active_or_unknown' });
      return res.status(200).json(GENERIC_OK);
    }

    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!supabaseUrl || !anonKey) {
      safeError('forgot_password_anon_client_missing', new Error('missing anon env'), { route: '/api/auth/forgot-password' });
      return res.status(200).json(GENERIC_OK);
    }

    const anonClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
    const { error } = await anonClient.auth.resetPasswordForEmail(email, {
      redirectTo: resolveRedirectTo(req)
    });

    if (error) {
      safeError('forgot_password_send_failed', error, { route: '/api/auth/forgot-password' });
    } else {
      safeLog('info', 'forgot_password_sent', { route: '/api/auth/forgot-password', outcome: 'sent', userId: userRow.id });
    }

    return res.status(200).json(GENERIC_OK);
  } catch (error) {
    safeError('forgot_password_error', error, { route: '/api/auth/forgot-password' });
    return res.status(200).json(GENERIC_OK);
  }
}
