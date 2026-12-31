// ============================================================================
// Serviço Google Calendar - Fase 2
// ============================================================================
// Responsabilidades:
// 1. Obter/renovar access_token válido
// 2. Criar/atualizar/excluir eventos no Google Calendar
// 3. Nunca logar tokens, codes ou segredos
// ============================================================================

import { randomUUID } from 'crypto';
import { decrypt, encrypt } from './encryption';
import { addDaysDateOnly, normalizeDateOnly } from './dateOnly';

const GOOGLE_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

function withConferenceVersion(url, meet) {
  return meet ? `${url}?conferenceDataVersion=1` : url;
}

function buildConferenceRequest() {
  return {
    createRequest: {
      requestId: randomUUID(),
      conferenceSolutionKey: { type: 'hangoutsMeet' }
    }
  };
}

function extractMeetLink(data) {
  if (!data) return null;
  if (data.hangoutLink) return data.hangoutLink;
  const videoEntry = data.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === 'video');
  return videoEntry?.uri || null;
}

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;

const BUFFER_MINUTES = 5;

const GOOGLE_AUTH_ERRORS = ['invalid_grant', 'invalid_token', 'unauthorized_client', 'unauthorized', 'access_denied'];
const GOOGLE_RATE_LIMIT_REASONS = ['ratelimitexceeded', 'userratelimitexceeded', 'quotaexceeded', 'dailylimitexceeded'];

function googleAuthError(message) {
  const err = new Error(message);
  err.code = 'GOOGLE_AUTH_REQUIRED';
  err.reconnect = true;
  return err;
}

function sanitizeGoogleErrorText(value, maxLength = 500) {
  return String(value || '')
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b((?:access_token|refresh_token|client_secret|code)["']?\s*[:=]\s*["']?)[^&\s,"'}]+/gi, '$1[redacted]')
    .replace(/ya29\.[^\s,;"']+/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function extractGoogleError(data, status, fallbackMessage) {
  const googleError = data?.error;
  const firstReason = Array.isArray(googleError?.errors) ? googleError.errors[0] : null;
  const reason = firstReason?.reason || googleError?.status || (typeof googleError === 'string' ? googleError : null) || null;
  const rawMessage = googleError?.message || firstReason?.message || data?.error_description ||
    (typeof googleError === 'string' ? googleError : null) || fallbackMessage;

  return {
    code: Number(googleError?.code || status),
    reason,
    message: sanitizeGoogleErrorText(rawMessage, 500)
  };
}

function formatGoogleSyncError(info) {
  if (!info?.message) return 'Erro não informado pelo Google';
  if (info.reason && !info.message.toLowerCase().includes(String(info.reason).toLowerCase())) {
    return sanitizeGoogleErrorText(`${info.reason}: ${info.message}`, 500);
  }
  return sanitizeGoogleErrorText(info.message, 500);
}

function isGoogleRateLimitError(info) {
  const text = `${info?.reason || ''} ${info?.message || ''}`.toLowerCase().replace(/[^a-z]/g, '');
  return GOOGLE_RATE_LIMIT_REASONS.some((reason) => text.includes(reason)) ||
    text.includes('ratelimit') ||
    text.includes('quotaexceeded');
}

async function parseGoogleJson(response) {
  if (response.status === 204) return {};
  return response.json().catch(() => ({}));
}

async function refreshGoogleToken(refreshToken) {
  const params = new URLSearchParams();
  params.append('client_id', GOOGLE_CLIENT_ID);
  params.append('client_secret', GOOGLE_CLIENT_SECRET);
  params.append('refresh_token', refreshToken);
  params.append('grant_type', 'refresh_token');

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params
  });

  const data = await response.json();

  if (!response.ok) {
    const info = extractGoogleError(data, response.status, 'Erro ao renovar token do Google');
    const syncError = formatGoogleSyncError(info);
    if (GOOGLE_AUTH_ERRORS.includes(data.error)) {
      const err = googleAuthError('Conexão com o Google Calendar expirou ou foi revogada. Conecte novamente.');
      err.syncError = syncError;
      throw err;
    }
    throw new Error(syncError);
  }

  return {
    access_token: data.access_token,
    expires_in: data.expires_in
  };
}

async function refreshIntegrationAccessToken(supabaseAdmin, integration) {
  if (!integration.refresh_token_encrypted) {
    throw googleAuthError('Refresh token não disponível');
  }

  try {
    const refreshToken = decrypt(integration.refresh_token_encrypted);
    const { access_token, expires_in } = await refreshGoogleToken(refreshToken);

    const newExpiresAt = new Date(Date.now() + expires_in * 1000).toISOString();
    const encryptedAccess = encrypt(access_token);

    const { error: updateError } = await supabaseAdmin
      .from('user_calendar_integrations')
      .update({
        access_token_encrypted: encryptedAccess,
        expires_at: newExpiresAt,
        updated_at: new Date().toISOString()
      })
      .eq('id', integration.id);

    if (updateError) {
      console.error('[GOOGLE-CALENDAR] Erro ao salvar token renovado:', updateError);
    }

    return access_token;
  } catch (error) {
    if (error?.code === 'GOOGLE_AUTH_REQUIRED') {
      await markIntegrationInvalid(
        supabaseAdmin,
        integration.id,
        error.syncError || error.message
      );
    } else {
      await recordIntegrationSyncError(supabaseAdmin, integration.id, error.message);
    }
    throw error;
  }
}

export async function getValidAccessToken(supabaseAdmin, userId, provider = 'google') {
  const { data: integration, error } = await supabaseAdmin
    .from('user_calendar_integrations')
    .select('*')
    .eq('user_id', userId)
    .eq('provider', provider)
    .single();

  if (error || !integration) {
    throw googleAuthError('Integração não encontrada');
  }

  if (!integration.is_active) {
    throw googleAuthError('Integração desativada');
  }

  const expiresAt = new Date(integration.expires_at);
  const now = new Date();
  const bufferDate = new Date(now.getTime() + BUFFER_MINUTES * 60 * 1000);

  let accessToken;

  if (expiresAt <= bufferDate) {
    accessToken = await refreshIntegrationAccessToken(supabaseAdmin, integration);
  } else {
    if (!integration.access_token_encrypted) {
      throw googleAuthError('Access token não disponível');
    }
    accessToken = decrypt(integration.access_token_encrypted);
  }

  return { accessToken, integration };
}

export async function markIntegrationInvalid(supabaseAdmin, integrationId, errorMessage) {
  await supabaseAdmin
    .from('user_calendar_integrations')
    .update({
      is_active: false,
      last_sync_error: sanitizeGoogleErrorText(errorMessage, 500),
      last_sync_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
    .eq('id', integrationId);
}

async function recordIntegrationSyncError(supabaseAdmin, integrationId, errorMessage) {
  try {
    await supabaseAdmin
      .from('user_calendar_integrations')
      .update({
        last_sync_error: sanitizeGoogleErrorText(errorMessage, 500),
        last_sync_at: new Date().toISOString()
      })
      .eq('id', integrationId);
  } catch (error) {
    console.error('[GOOGLE-CALENDAR] Erro ao registrar last_sync_error:', error.message);
  }
}

async function executeGoogleRequestWithTokenRetry({ supabaseAdmin, integration, accessToken, makeRequest }) {
  const firstResponse = await makeRequest(accessToken);
  if (firstResponse.status !== 401 || !integration.refresh_token_encrypted) {
    return firstResponse;
  }

  const renewedAccessToken = await refreshIntegrationAccessToken(supabaseAdmin, integration);
  return makeRequest(renewedAccessToken);
}

async function handleGoogleApiError({ supabaseAdmin, integration, response, data, fallbackMessage, operation }) {
  const info = extractGoogleError(data, response.status, fallbackMessage);
  const syncError = formatGoogleSyncError(info);

  if (response.status === 401 || info.code === 401) {
    await markIntegrationInvalid(supabaseAdmin, integration.id, syncError);
    const err = new Error('Sua conexão com o Google Calendar expirou. Conecte novamente.');
    err.code = 'GOOGLE_AUTH_REQUIRED';
    err.reconnect = true;
    throw err;
  }

  if (response.status === 403 || info.code === 403) {
    await recordIntegrationSyncError(supabaseAdmin, integration.id, syncError);
    const err = new Error(info.message || fallbackMessage);
    if (isGoogleRateLimitError(info)) {
      err.code = 'GOOGLE_RATE_LIMITED';
      err.transient = true;
    } else {
      err.code = 'GOOGLE_FORBIDDEN';
    }
    throw err;
  }

  if (response.status !== 404) {
    await recordIntegrationSyncError(supabaseAdmin, integration.id, syncError);
  }

  const err = new Error(info.message || fallbackMessage || `Erro ao ${operation} evento no Google Calendar`);
  throw err;
}

function normalizeTimeOnly(time = null) {
  if (!time) return '00:00:00';
  const match = String(time).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return '00:00:00';
  return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
}

function formatUtcParts(timestamp) {
  const d = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function toGoogleDateTime(date, time = null, isAllDay = false) {
  const normalizedDate = normalizeDateOnly(date);
  if (!normalizedDate) throw new Error('Data do evento inválida');
  if (isAllDay) return { date: normalizedDate };

  return {
    dateTime: `${normalizedDate}T${normalizeTimeOnly(time)}`,
    timeZone: 'America/Bahia'
  };
}

export function addOneHourToGoogleDateTime(dateTime) {
  const match = String(dateTime).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return dateTime;
  const [, y, mo, d, h, mi, sec] = match.map(Number);
  return formatUtcParts(Date.UTC(y, mo - 1, d, h, mi, sec) + 60 * 60 * 1000);
}

// Monta start/end do evento Google. Quando o evento traz fim explícito
// (event_end_date + event_end_time — ex.: agendamentos com duracao real),
// usa esse fim em vez da regra "+1h"; timezone padrao continua America/Bahia
// e pode ser sobrescrito por event.timezone (ex.: America/Sao_Paulo).
function buildGoogleStartEnd(event) {
  const tz = event.timezone || 'America/Bahia';
  const start = toGoogleDateTime(event.event_date, event.event_time, !event.event_time);
  if (event.event_time) start.timeZone = tz;

  const end = event.event_time
    ? toGoogleDateTime(event.event_end_date || event.event_date, event.event_end_time || event.event_time)
    : toGoogleDateTime(event.event_date, null, true);

  if (event.event_time) {
    // Se tem hora sem fim explicito, duracao padrao de 1 hora
    if (!event.event_end_time) {
      end.dateTime = addOneHourToGoogleDateTime(start.dateTime);
    }
    end.timeZone = tz;
  } else {
    // Dia inteiro: end é no dia seguinte
    end.date = addDaysDateOnly(event.event_date, 1);
  }
  return { start, end };
}

export async function createGoogleEvent({ supabaseAdmin, userId, event }) {
  const { accessToken, integration } = await getValidAccessToken(supabaseAdmin, userId, 'google');

  const { start, end } = buildGoogleStartEnd(event);

  const body = {
    summary: event.title || event.description || 'Evento N&C',
    description: event.description || '',
    start,
    end,
    reminders: {
      useDefault: true
    }
  };

  if (event.meet) {
    body.conferenceData = buildConferenceRequest();
  }

  const response = await executeGoogleRequestWithTokenRetry({
    supabaseAdmin,
    integration,
    accessToken,
    makeRequest: (token) => fetch(withConferenceVersion(GOOGLE_EVENTS_URL, event.meet), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
  });

  const data = await parseGoogleJson(response);

  if (!response.ok) {
    await handleGoogleApiError({
      supabaseAdmin,
      integration,
      response,
      data,
      fallbackMessage: 'Erro ao criar evento no Google Calendar',
      operation: 'criar'
    });
  }

  let meetLink = event.meet ? extractMeetLink(data) : null;
  if (event.meet && !meetLink) {
    // A criação da sala é assíncrona no Google: uma leitura rápida costuma já trazer o link
    try {
      const poll = await executeGoogleRequestWithTokenRetry({
        supabaseAdmin,
        integration,
        accessToken,
        makeRequest: (token) => fetch(`${GOOGLE_EVENTS_URL}/${encodeURIComponent(data.id)}?conferenceDataVersion=1`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      });
      if (poll.ok) meetLink = extractMeetLink(await parseGoogleJson(poll));
    } catch { /* link será recuperado na próxima sincronização */ }
  }

  return { id: data.id, htmlLink: data.htmlLink, meetLink };
}

export async function updateGoogleEvent({ supabaseAdmin, userId, eventId, event }) {
  const { accessToken, integration } = await getValidAccessToken(supabaseAdmin, userId, 'google');

  const { start, end } = buildGoogleStartEnd(event);

  const body = {
    summary: event.title || event.description || 'Evento N&C',
    description: event.description || '',
    start,
    end
  };

  if (event.meet) {
    body.conferenceData = buildConferenceRequest();
  }

  // PATCH (e não PUT): preserva conferenceData e demais campos não enviados
  const response = await executeGoogleRequestWithTokenRetry({
    supabaseAdmin,
    integration,
    accessToken,
    makeRequest: (token) => fetch(withConferenceVersion(`${GOOGLE_EVENTS_URL}/${encodeURIComponent(eventId)}`, event.meet), {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
  });

  const data = await parseGoogleJson(response);

  if (!response.ok) {
    if (response.status === 404 || data.error?.code === 404) {
      const err = new Error('Evento não encontrado no Google Calendar. Será recriado.');
      err.code = 'GOOGLE_EVENT_NOT_FOUND';
      throw err;
    }
    await handleGoogleApiError({
      supabaseAdmin,
      integration,
      response,
      data,
      fallbackMessage: 'Erro ao atualizar evento no Google Calendar',
      operation: 'atualizar'
    });
  }

  return { id: data.id, htmlLink: data.htmlLink, meetLink: event.meet ? extractMeetLink(data) : null };
}

export async function deleteGoogleEvent({ supabaseAdmin, userId, eventId }) {
  const { accessToken, integration } = await getValidAccessToken(supabaseAdmin, userId, 'google');

  const response = await executeGoogleRequestWithTokenRetry({
    supabaseAdmin,
    integration,
    accessToken,
    makeRequest: (token) => fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    })
  });

  if (!response.ok && response.status !== 404) {
    const data = await parseGoogleJson(response);
    await handleGoogleApiError({
      supabaseAdmin,
      integration,
      response,
      data,
      fallbackMessage: 'Erro ao excluir evento no Google Calendar',
      operation: 'excluir'
    });
  }

  return { success: true };
}
