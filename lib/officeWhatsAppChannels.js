import { encrypt, decrypt } from './encryption';
import { supabaseServer } from './supabaseServer';

export const WHATSAPP_CHANNEL_ENCRYPTION_KEY = 'WHATSAPP_CHANNEL_ENCRYPTION_KEY';
export const WHATSAPP_CHANNEL_KEY_VERSION = 'whatsapp_channel_key_v1';

const SECRET_FIELDS = ['access_token_encrypted', 'verify_token_encrypted', 'app_secret_encrypted'];

function requireServerClient() {
  if (!supabaseServer) throw new Error('Supabase service client não configurado');
  return supabaseServer;
}

function secretStatus(row, field) {
  if (row?.[field]) return 'encrypted';
  return row?.credential_source === 'legacy_matrix_env' ? 'legacy_env' : 'missing';
}

export function encryptWhatsAppChannelSecret(value) {
  if (value === null || value === undefined || value === '') return null;
  return encrypt(String(value), WHATSAPP_CHANNEL_ENCRYPTION_KEY);
}

export function decryptWhatsAppChannelSecret(value) {
  if (value === null || value === undefined || value === '') return null;
  return decrypt(String(value), WHATSAPP_CHANNEL_ENCRYPTION_KEY);
}

export function maskOfficeWhatsAppChannel(row) {
  if (!row) return null;
  return {
    id: row.id,
    office_id: row.office_id,
    channel_key: row.channel_key,
    provider: row.provider,
    display_name: row.display_name,
    phone_number_id: row.phone_number_id,
    waba_id: row.waba_id || null,
    display_phone_number: row.display_phone_number || null,
    credential_source: row.credential_source,
    encryption_key_version: row.encryption_key_version || null,
    status: row.status,
    last_healthcheck_at: row.last_healthcheck_at || null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
    credentials: {
      access_token: secretStatus(row, 'access_token_encrypted'),
      verify_token: secretStatus(row, 'verify_token_encrypted'),
      app_secret: secretStatus(row, 'app_secret_encrypted')
    }
  };
}

export async function readMaskedOfficeWhatsAppChannel({ officeId, channelKey = 'primary' }) {
  if (!officeId) throw new Error('officeId obrigatório');
  const { data, error } = await requireServerClient()
    .from('office_whatsapp_channels')
    .select('*')
    .eq('office_id', officeId)
    .eq('channel_key', channelKey)
    .maybeSingle();
  if (error) throw error;
  return maskOfficeWhatsAppChannel(data);
}

export async function readMaskedOfficeWhatsAppChannelByPhoneNumberId(phoneNumberId) {
  if (!/^[0-9]{5,32}$/.test(String(phoneNumberId || ''))) return null;
  const { data, error } = await requireServerClient()
    .from('office_whatsapp_channels')
    .select('*')
    .eq('phone_number_id', String(phoneNumberId))
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  return maskOfficeWhatsAppChannel(data);
}

export const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';

// Checagem leve (sem decifrar segredos) para avisos de UI.
export async function isWhatsAppChannelConfigured({ officeId, channelKey = 'primary' }) {
  if (!officeId) return false;
  if (officeId === MATRIX_OFFICE_ID) return true; // envs legadas da matriz
  const { data, error } = await requireServerClient()
    .from('office_whatsapp_channels')
    .select('id, credential_source, status, phone_number_id, access_token_encrypted')
    .eq('office_id', officeId)
    .eq('channel_key', channelKey)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data?.phone_number_id && data?.access_token_encrypted);
}

// Resolve credenciais de envio do escritório (fail-closed: nunca cai nas envs
// da matriz para outro escritório). Retorna { ok, code? , credentials }.
// credentials = null -> usar envs legadas (somente matriz).
export async function resolveWhatsAppChannelCredentials({ officeId, channelKey = 'primary' }) {
  if (!officeId) return { ok: false, code: 'WHATSAPP_NOT_CONFIGURED' };

  const { data: row, error } = await requireServerClient()
    .from('office_whatsapp_channels')
    .select('*')
    .eq('office_id', officeId)
    .eq('channel_key', channelKey)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;

  // Matriz: envs legadas mesmo sem linha ativa (comportamento histórico
  // preservado); se houver canal cifrado próprio, respeita-o.
  if (officeId === MATRIX_OFFICE_ID) {
    if (!row || row.credential_source === 'legacy_matrix_env') {
      return { ok: true, credentialSource: 'legacy_matrix_env', credentials: null };
    }
  } else {
    if (!row) return { ok: false, code: 'WHATSAPP_NOT_CONFIGURED' };
    // constraint impede legacy_matrix_env fora da matriz — fail-closed mesmo assim
    if (row.credential_source !== 'encrypted_channel') {
      return { ok: false, code: 'WHATSAPP_NOT_CONFIGURED' };
    }
  }

  const accessToken = row.access_token_encrypted
    ? decryptWhatsAppChannelSecret(row.access_token_encrypted)
    : null;
  if (!accessToken || !row.phone_number_id) {
    return { ok: false, code: 'WHATSAPP_NOT_CONFIGURED' };
  }
  return {
    ok: true,
    credentialSource: 'encrypted_channel',
    credentials: { phoneNumberId: row.phone_number_id, accessToken }
  };
}

export function buildEncryptedChannelSecretFields(secrets = {}) {
  const encrypted = {};
  if (secrets.access_token) encrypted.access_token_encrypted = encryptWhatsAppChannelSecret(secrets.access_token);
  if (secrets.verify_token) encrypted.verify_token_encrypted = encryptWhatsAppChannelSecret(secrets.verify_token);
  if (secrets.app_secret) encrypted.app_secret_encrypted = encryptWhatsAppChannelSecret(secrets.app_secret);
  if (Object.keys(encrypted).length > 0) encrypted.encryption_key_version = WHATSAPP_CHANNEL_KEY_VERSION;
  return encrypted;
}

export const __private = { SECRET_FIELDS };
