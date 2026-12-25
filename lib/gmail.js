// ============================================================================
// Serviço Gmail — envio de e-mails em nome do usuário conectado (gmail.send)
// ============================================================================
// Responsabilidades:
// 1. Montar mensagem MIME RFC 2822 (texto) e enviar via Gmail API
// 2. Reutilizar getValidAccessToken da integração Google (refresh automático)
// 3. Garantir que o escopo gmail.send foi concedido antes de tentar enviar
// 4. Nunca logar tokens ou corpo completo das mensagens
// ============================================================================

import { getValidAccessToken } from './googleCalendar';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const GMAIL_MESSAGES_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const REQUEST_TIMEOUT_MS = 10000;

function gmailScopeError() {
  const err = new Error('Escopo de envio de e-mail não concedido');
  err.code = 'GMAIL_SCOPE_REQUIRED';
  return err;
}

export function hasGmailScope(integration) {
  const scopes = String(integration?.granted_scopes || '');
  // registros antigos sem escopo gravado: deixa a API do Google decidir
  if (!scopes.trim()) return true;
  return scopes.split(/\s+/).includes(GMAIL_SEND_SCOPE);
}

function encodeBase64Url(value) {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// RFC 2047 — cabeçalhos não-ASCII precisam de encoded-word
function encodeHeaderValue(value) {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

export function buildMimeMessage({ to, subject, text }) {
  const lines = [
    `To: ${to}`,
    `Subject: ${encodeHeaderValue(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    text
  ];
  return encodeBase64Url(lines.join('\r\n'));
}

export async function sendGmailMessage(accessToken, rawMessage) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(GMAIL_MESSAGES_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ raw: rawMessage }),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const reason = data?.error?.errors?.[0]?.reason || '';
      if (response.status === 403 && (reason === 'insufficientPermissions' || /insufficient/i.test(data?.error?.message || ''))) {
        throw gmailScopeError();
      }
      const err = new Error(data?.error?.message || `Gmail API HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Envia e-mail em nome do usuário conectado ao Google.
 * Lança GMAIL_SCOPE_REQUIRED se o escopo gmail.send não foi concedido
 * (usuário precisa reconectar a conta Google).
 */
export async function sendUserGmail(supabaseAdmin, userId, { to, subject, text }) {
  const { accessToken, integration } = await getValidAccessToken(supabaseAdmin, userId, 'google');
  if (!hasGmailScope(integration)) {
    throw gmailScopeError();
  }
  const raw = buildMimeMessage({ to, subject, text });
  const result = await sendGmailMessage(accessToken, raw);
  return { messageId: result.id || null };
}
