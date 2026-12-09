import { readMaskedOfficeWhatsAppChannelByPhoneNumberId } from './officeWhatsAppChannels';
import { getDefaultOfficeId } from './officeContext';
import { hashIdentifier } from './webhookLog';

export const TENANT_SHADOW_RESULTS = Object.freeze({
  MATCH: 'match',
  MISMATCH: 'mismatch',
  UNKNOWN_CHANNEL: 'unknown_channel',
  LOOKUP_ERROR: 'lookup_error'
});

export function extractWebhookPhoneNumberId(value) {
  const rawPhoneNumberId = value?.metadata?.phone_number_id;
  if (!/^[0-9]{5,32}$/.test(String(rawPhoneNumberId || ''))) return null;
  return String(rawPhoneNumberId);
}

function errorMeta(error) {
  return {
    errorName: error?.name || 'Error',
    errorCode: error?.code || null
  };
}

export async function resolveTenantFromWebhookValue(value) {
  const phoneNumberId = extractWebhookPhoneNumberId(value);
  const phoneNumberIdHash = phoneNumberId ? hashIdentifier(phoneNumberId) : null;

  if (!phoneNumberId) {
    return {
      result: TENANT_SHADOW_RESULTS.UNKNOWN_CHANNEL,
      phoneNumberIdHash
    };
  }

  try {
    const channel = await readMaskedOfficeWhatsAppChannelByPhoneNumberId(phoneNumberId);
    if (!channel?.office_id) {
      return {
        result: TENANT_SHADOW_RESULTS.UNKNOWN_CHANNEL,
        phoneNumberIdHash
      };
    }

    const defaultOfficeId = getDefaultOfficeId();
    const result = String(channel.office_id) === String(defaultOfficeId)
      ? TENANT_SHADOW_RESULTS.MATCH
      : TENANT_SHADOW_RESULTS.MISMATCH;

    return {
      result,
      phoneNumberIdHash,
      resolvedOfficeHash: hashIdentifier(channel.office_id),
      defaultOfficeHash: hashIdentifier(defaultOfficeId),
      channelKey: channel.channel_key || null,
      provider: channel.provider || null,
      credentialSource: channel.credential_source || null
    };
  } catch (error) {
    return {
      result: TENANT_SHADOW_RESULTS.LOOKUP_ERROR,
      phoneNumberIdHash,
      ...errorMeta(error)
    };
  }
}

export async function observeWebhookTenantResolution(value, log = () => {}) {
  let resolution;
  try {
    resolution = await resolveTenantFromWebhookValue(value);
  } catch (error) {
    resolution = {
      result: TENANT_SHADOW_RESULTS.LOOKUP_ERROR,
      ...errorMeta(error)
    };
  }

  try {
    if (resolution.result === TENANT_SHADOW_RESULTS.MATCH) {
      log('tenant_shadow_resolution', resolution);
    } else if (typeof log.warn === 'function') {
      log.warn('tenant_shadow_resolution', resolution);
    } else {
      log('tenant_shadow_resolution', resolution);
    }
  } catch (_) {
    // Observação em shadow mode nunca pode interferir no atendimento.
  }
}

export function startWebhookTenantShadowObservation(value, log, waitUntilFn) {
  try {
    const observation = observeWebhookTenantResolution(value, log);
    if (typeof waitUntilFn === 'function') waitUntilFn(observation);
    else observation.catch(() => {});
  } catch (error) {
    try {
      const meta = {
        result: TENANT_SHADOW_RESULTS.LOOKUP_ERROR,
        ...errorMeta(error)
      };
      if (typeof log?.warn === 'function') log.warn('tenant_shadow_resolution', meta);
    } catch (_) {
      // Observação em shadow mode nunca pode interferir no atendimento.
    }
  }
}
