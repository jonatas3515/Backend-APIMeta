import { withAuth, supabaseAdmin } from '@/lib/auth';
import {
  maskOfficeWhatsAppChannel,
  buildEncryptedChannelSecretFields,
  WHATSAPP_CHANNEL_KEY_VERSION
} from '@/lib/officeWhatsAppChannels';
import {
  resolveTargetOfficeId,
  canManageOfficeConfiguration,
  insertConfigurationAuditLog,
  cleanConfigText
} from '@/lib/officeAdminConfig';
import { safeError } from '@/lib/safeLogger';

const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';
const SECRET_INPUT_FIELDS = ['access_token', 'verify_token', 'app_secret'];
const STRUCTURAL_FIELDS = [
  'display_name',
  'phone_number_id',
  'waba_id',
  'display_phone_number',
  'status',
  'channel_key'
];

function validateNumericId(value, field, required = false) {
  if (value === null || value === undefined || value === '') {
    if (required) throw new Error(`${field} é obrigatório`);
    return null;
  }
  const text = String(value).trim();
  if (!/^[0-9]{5,32}$/.test(text)) throw new Error(`${field} deve conter apenas dígitos (5 a 32)`);
  return text;
}

function validateDisplayPhone(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (!/^\+?[0-9]{8,20}$/.test(text)) throw new Error('display_phone_number inválido');
  return text;
}

function validateChannelKey(value) {
  if (value === undefined) return undefined;
  const text = String(value || '').trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,49}$/.test(text)) throw new Error('channel_key inválido');
  return text;
}

function validateSecretInput(body) {
  const secrets = {};
  for (const field of SECRET_INPUT_FIELDS) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string' || body[field].trim().length < 8) {
        throw new Error(`${field} deve ser informado como texto write-only com pelo menos 8 caracteres`);
      }
      if (body[field].length > 4096) throw new Error(`${field} excede o tamanho máximo`);
      secrets[field] = body[field].trim();
    }
  }
  return secrets;
}

function validateStructuralInput(body) {
  const update = {};
  if (body.display_name !== undefined) {
    const value = cleanConfigText(body.display_name, { maxLength: 120, allowEmpty: false });
    if (!value || value.length < 2) throw new Error('display_name deve ter pelo menos 2 caracteres');
    update.display_name = value;
  }
  if (body.phone_number_id !== undefined) update.phone_number_id = validateNumericId(body.phone_number_id, 'phone_number_id', true);
  if (body.waba_id !== undefined) update.waba_id = validateNumericId(body.waba_id, 'waba_id');
  if (body.display_phone_number !== undefined) update.display_phone_number = validateDisplayPhone(body.display_phone_number);
  if (body.status !== undefined) {
    if (!['active', 'inactive', 'disabled'].includes(body.status)) throw new Error('status inválido');
    update.status = body.status;
  }
  validateChannelKey(body.channel_key);
  return update;
}

function safeChannelOperationalFields(row) {
  const metadata = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  return {
    last_webhook_at: typeof metadata.last_webhook_at === 'string' ? metadata.last_webhook_at : null,
    last_error_at: typeof metadata.last_error_at === 'string' ? metadata.last_error_at : null,
    last_error_code: typeof metadata.last_error_code === 'string' ? metadata.last_error_code : null
  };
}

async function loadChannel(officeId, channelKey = 'primary') {
  const { data, error } = await supabaseAdmin
    .from('office_whatsapp_channels')
    .select('*')
    .eq('office_id', officeId)
    .eq('channel_key', channelKey)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function handler(req, res) {
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (!['GET', 'PUT'].includes(req.method)) return res.status(405).json({ error: 'Método não permitido' });

  const target = resolveTargetOfficeId(req);
  if (!target.officeId) {
    const status = target.error === 'forbidden_office' ? 403 : 400;
    return res.status(status).json({ error: status === 403 ? 'Acesso negado a este escritório' : target.error });
  }
  if (!canManageOfficeConfiguration(req.user, target.officeId)) {
    return res.status(403).json({ error: 'Acesso negado: requer admin ativo do próprio escritório ou master' });
  }

  try {
    let requestedChannelKey;
    try {
      requestedChannelKey = validateChannelKey(req.query?.channel_key || req.body?.channel_key) || 'primary';
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const existing = await loadChannel(target.officeId, requestedChannelKey);
    const isProtectedMatrixLegacy = target.officeId === MATRIX_OFFICE_ID && existing?.credential_source === 'legacy_matrix_env';

    if (req.method === 'GET') {
      const masked = maskOfficeWhatsAppChannel(existing);
      return res.status(200).json({
        office_id: target.officeId,
        channel: masked ? { ...masked, ...safeChannelOperationalFields(existing) } : null,
        read_only: isProtectedMatrixLegacy,
        notice: isProtectedMatrixLegacy ? 'Canal legacy_matrix_env da matriz protegido contra desativação e substituição acidental.' : null
      });
    }

    if (isProtectedMatrixLegacy) {
      return res.status(409).json({
        error: 'Canal legacy_matrix_env da matriz é protegido e não pode ser desativado nem sobrescrito por esta interface',
        code: 'MATRIX_LEGACY_CHANNEL_PROTECTED'
      });
    }

    if (req.body?.office_id && String(req.body.office_id).toLowerCase() !== target.officeId) {
      return res.status(400).json({ error: 'office_id não pode ser alterado nem redirecionado' });
    }
    if (req.body?.credential_source !== undefined && req.body.credential_source !== 'encrypted_channel') {
      return res.status(400).json({ error: 'credential_source legacy_matrix_env é exclusivo da matriz e não pode ser atribuído pela interface' });
    }
    for (const key of Object.keys(req.body || {})) {
      if (key === 'office_id' || key === 'credential_source') continue;
      if (![...STRUCTURAL_FIELDS, ...SECRET_INPUT_FIELDS].includes(key)) {
        return res.status(400).json({ error: `Campo não permitido: ${key}` });
      }
    }

    let structural;
    let secrets;
    try {
      structural = validateStructuralInput(req.body || {});
      secrets = validateSecretInput(req.body || {});
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const hasChanges = Object.keys(structural).length > 0 || Object.keys(secrets).length > 0;
    if (!hasChanges) return res.status(400).json({ error: 'Nenhum campo permitido para atualização' });

    if (!existing) {
      if (!structural.phone_number_id) return res.status(400).json({ error: 'phone_number_id é obrigatório para criar o canal' });
      for (const field of SECRET_INPUT_FIELDS) {
        if (!secrets[field]) return res.status(400).json({ error: `${field} é obrigatório na criação de um canal cifrado` });
      }
    }

    if (Object.keys(secrets).length > 0 && !/^[0-9a-f]{64}$/i.test(process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY || '')) {
      return res.status(503).json({
        error: 'Criptografia do canal WhatsApp não configurada no servidor',
        code: 'WHATSAPP_CHANNEL_ENCRYPTION_UNAVAILABLE'
      });
    }
    const encryptedFields = Object.keys(secrets).length > 0
      ? buildEncryptedChannelSecretFields(secrets)
      : {};
    const payload = { ...structural, ...encryptedFields, updated_at: new Date().toISOString() };

    let result;
    if (existing) {
      const { data, error } = await supabaseAdmin
        .from('office_whatsapp_channels')
        .update(payload)
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error) throw error;
      result = data;
    } else {
      const insertPayload = {
        office_id: target.officeId,
        channel_key: requestedChannelKey,
        provider: 'meta_whatsapp',
        display_name: structural.display_name || 'WhatsApp principal',
        phone_number_id: structural.phone_number_id,
        waba_id: structural.waba_id || null,
        display_phone_number: structural.display_phone_number || null,
        credential_source: 'encrypted_channel',
        status: structural.status || 'active',
        encryption_key_version: WHATSAPP_CHANNEL_KEY_VERSION,
        ...encryptedFields
      };
      const { data, error } = await supabaseAdmin
        .from('office_whatsapp_channels')
        .insert(insertPayload)
        .select('*')
        .single();
      if (error) throw error;
      result = data;
    }

    await insertConfigurationAuditLog(supabaseAdmin, {
      user: req.user,
      entityType: 'office_whatsapp_channels',
      entityId: target.officeId,
      action: existing ? 'update_whatsapp_channel' : 'create_whatsapp_channel',
      details: {
        changed_fields: Object.keys(structural).sort(),
        credentials_rotated: Object.keys(secrets).sort(),
        credential_source: 'encrypted_channel',
        encryption_key_version: encryptedFields.encryption_key_version || existing?.encryption_key_version || null,
        secret_values_stored: false
      }
    });

    return res.status(200).json({
      success: true,
      channel: { ...maskOfficeWhatsAppChannel(result), ...safeChannelOperationalFields(result) }
    });
  } catch (error) {
    safeError('office_whatsapp_channel_api_error', error, {
      route: '/api/office/whatsapp-channel',
      method: req.method,
      role: req.user?.role
    });
    return res.status(500).json({ error: 'Erro ao processar canal WhatsApp' });
  }
}

export default withAuth(handler);
