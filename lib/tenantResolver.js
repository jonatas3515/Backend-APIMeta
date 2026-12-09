import { readMaskedOfficeWhatsAppChannelByPhoneNumberId } from './officeWhatsAppChannels';
import { getDefaultOfficeId } from './officeContext';
import { hashIdentifier } from './webhookLog';

export const TENANT_RESOLUTION_RESULTS = Object.freeze({
  MATCH: 'match',
  TENANT_RESOLVED: 'tenant_resolved',
  UNKNOWN_CHANNEL: 'unknown_channel',
  LOOKUP_ERROR: 'lookup_error'
});

function rawWebhookPhoneNumberId(value) {
  const raw = value?.metadata?.phone_number_id;
  if (raw === null || raw === undefined || raw === '') return null;
  return String(raw);
}

export function extractWebhookPhoneNumberId(value) {
  const rawPhoneNumberId = rawWebhookPhoneNumberId(value);
  if (!/^[0-9]{5,32}$/.test(String(rawPhoneNumberId || ''))) return null;
  return String(rawPhoneNumberId);
}

function errorMeta(error) {
  return {
    errorName: error?.name || 'Error',
    errorCode: error?.code || null
  };
}

function baseResolutionMeta(rawPhoneNumberId) {
  return {
    phoneNumberIdHash: rawPhoneNumberId ? hashIdentifier(rawPhoneNumberId) : null,
    defaultOfficeHash: hashIdentifier(getDefaultOfficeId())
  };
}

function failureResolution(result, rawPhoneNumberId, extra = {}) {
  return {
    ok: false,
    result,
    officeId: null,
    ...baseResolutionMeta(rawPhoneNumberId),
    ...extra
  };
}

export async function resolveTenantContextFromWebhookValue(value) {
  const rawPhoneNumberId = rawWebhookPhoneNumberId(value);
  const numericPhoneNumberId = extractWebhookPhoneNumberId(value);

  if (!rawPhoneNumberId) {
    return failureResolution(TENANT_RESOLUTION_RESULTS.UNKNOWN_CHANNEL, null, {
      reason: 'missing_phone_number_id'
    });
  }

  let channel = null;
  try {
    if (numericPhoneNumberId) {
      channel = await readMaskedOfficeWhatsAppChannelByPhoneNumberId(numericPhoneNumberId);
    }
  } catch (error) {
    return failureResolution(TENANT_RESOLUTION_RESULTS.LOOKUP_ERROR, rawPhoneNumberId, errorMeta(error));
  }

  if (channel?.office_id) {
    const defaultOfficeId = getDefaultOfficeId();
    return {
      ok: true,
      officeId: channel.office_id,
      source: 'database',
      result: String(channel.office_id) === String(defaultOfficeId)
        ? TENANT_RESOLUTION_RESULTS.MATCH
        : TENANT_RESOLUTION_RESULTS.TENANT_RESOLVED,
      isDefaultOffice: String(channel.office_id) === String(defaultOfficeId),
      resolvedOfficeHash: hashIdentifier(channel.office_id),
      channelKey: channel.channel_key || null,
      provider: channel.provider || null,
      credentialSource: channel.credential_source || null,
      ...baseResolutionMeta(rawPhoneNumberId)
    };
  }

  const legacyMatrixPhoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  if (legacyMatrixPhoneNumberId && rawPhoneNumberId === legacyMatrixPhoneNumberId) {
    const defaultOfficeId = getDefaultOfficeId();
    return {
      ok: true,
      officeId: defaultOfficeId,
      source: 'legacy_matrix_env_fallback',
      result: TENANT_RESOLUTION_RESULTS.MATCH,
      isDefaultOffice: true,
      resolvedOfficeHash: hashIdentifier(defaultOfficeId),
      channelKey: null,
      provider: 'meta_whatsapp',
      credentialSource: 'legacy_matrix_env',
      ...baseResolutionMeta(rawPhoneNumberId)
    };
  }

  return failureResolution(TENANT_RESOLUTION_RESULTS.UNKNOWN_CHANNEL, rawPhoneNumberId, {
    reason: numericPhoneNumberId ? 'channel_not_found' : 'invalid_phone_number_id'
  });
}

export function tenantResolutionLogMeta(context) {
  if (!context) return { result: TENANT_RESOLUTION_RESULTS.LOOKUP_ERROR };
  const meta = {
    result: context.result,
    resolutionSource: context.source || null,
    phoneNumberIdHash: context.phoneNumberIdHash || null,
    resolvedOfficeHash: context.resolvedOfficeHash || null,
    defaultOfficeHash: context.defaultOfficeHash || null,
    channelKey: context.channelKey || null,
    provider: context.provider || null,
    credentialSource: context.credentialSource || null
  };
  if (!context.ok) {
    meta.reason = context.reason || null;
    if (context.errorName) meta.errorName = context.errorName;
    if (context.errorCode) meta.errorCode = context.errorCode;
  }
  return meta;
}

export function logTenantResolution(context, log = () => {}) {
  try {
    const meta = tenantResolutionLogMeta(context);
    if (context?.ok) log('tenant_resolution', meta);
    else if (typeof log.warn === 'function') log.warn('tenant_resolution_failed', meta);
    else log('tenant_resolution_failed', meta);
  } catch (_) {
    // Telemetria de tenant nunca pode interferir no atendimento.
  }
}

// Compatibilidade com testes/consumidores da etapa de observação: retorna
// somente metadados sanitizados, nunca o officeId utilizado no roteamento.
export async function resolveTenantFromWebhookValue(value) {
  const context = await resolveTenantContextFromWebhookValue(value);
  return tenantResolutionLogMeta(context);
}
