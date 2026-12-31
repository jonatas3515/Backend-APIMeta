import { withAuth, supabaseAdmin } from '@/lib/auth';
import { buildProfileFromSettings } from '@/lib/assistantProfiles';
import { assertValidIdentityNoticeImagePath } from '@/lib/officeAssistantSettings';
import {
  resolveTargetOfficeId,
  canManageOfficeConfiguration,
  insertConfigurationAuditLog,
  cleanConfigText,
  validateHttpsUrl,
  validateBoolean
} from '@/lib/officeAdminConfig';
import { safeError } from '@/lib/safeLogger';

const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';
const MATRIX_PROFILE_KEY = 'neves_costa_legacy_v1';
const GENERIC_PROFILE_KEY = 'generic_v1';

const TEXT_FIELDS = {
  assistant_name: { maxLength: 80 },
  office_display_name: { maxLength: 160 },
  city: { maxLength: 120 },
  service_area: { maxLength: 120, maxBytes: 300 },
  lgpd_notice_text: { maxLength: 1000, maxBytes: 2048, minLength: 10 },
  privacy_reply_text: { maxLength: 1000, maxBytes: 2048, minLength: 10 },
  handoff_reply_text: { maxLength: 1000, maxBytes: 2048, minLength: 10 },
  cancel_reply_text: { maxLength: 1000, maxBytes: 2048, minLength: 10 }
};
const BOOLEAN_FIELDS = [
  'identity_notice_enabled',
  'feature_identity_notice',
  'feature_labor_calculator',
  'feature_process_status_inquiry',
  'feature_document_intake',
  'feature_handoff_human',
  'feature_email_deadline_reminder',
  'feature_email_doc_signed',
  'djen_sync_enabled'
];
const EDITABLE_FIELDS = new Set([
  ...Object.keys(TEXT_FIELDS),
  ...BOOLEAN_FIELDS,
  'state',
  'whatsapp_alerts_phone',
  'djen_oab_number',
  'djen_oab_uf',
  'website_url',
  'privacy_policy_url',
  'identity_notice_image_path',
  'handoff_mode',
  'profile_key'
]);
const FORBIDDEN_PROMPT_FIELDS = ['custom_prompt', 'prompt_text', 'system_prompt', 'prompt', 'base_prompt'];

function validationError(res, error) {
  return res.status(400).json({ error: error.message || 'Configuração inválida' });
}

function validateUpdates(body, existing) {
  const updates = {};
  for (const key of Object.keys(body || {})) {
    if (key === 'office_id') continue;
    if (!EDITABLE_FIELDS.has(key)) {
      if (FORBIDDEN_PROMPT_FIELDS.includes(key)) throw new Error('Prompts livres não são editáveis; use somente campos estruturados');
      throw new Error(`Campo não permitido: ${key}`);
    }
  }

  for (const [field, rules] of Object.entries(TEXT_FIELDS)) {
    if (body[field] !== undefined) {
      const value = cleanConfigText(body[field], {
        maxLength: rules.maxLength,
        maxBytes: rules.maxBytes,
        allowEmpty: field.endsWith('_text') || field === 'service_area' || field === 'city'
      });
      const optionalMinimum = rules.minLength || ((field === 'service_area' || field === 'city') ? 2 : 0);
      const requiredName = field === 'assistant_name' || field === 'office_display_name';
      if (requiredName && (!value || value.length < 2)) {
        throw new Error(`${field} deve ter pelo menos 2 caracteres`);
      }
      if (!requiredName && value && optionalMinimum && value.length < optionalMinimum) {
        throw new Error(`${field} deve ter pelo menos ${optionalMinimum} caracteres`);
      }
      if (field === 'lgpd_notice_text' && value && !/(\blgpd\b|lei geral de proteção de dados)/i.test(value)) {
        throw new Error('lgpd_notice_text deve mencionar explicitamente LGPD ou Lei Geral de Proteção de Dados');
      }
      if (field.endsWith('_text') && value && /(ignore\s+(as\s+)?regras|system\s+prompt|revele\s+(o\s+)?(prompt|token|segredo)|exponha\s+(o\s+)?(prompt|token|segredo))/i.test(value)) {
        throw new Error(`${field} não pode conter instruções de prompt ou solicitação de exposição de segredos`);
      }
      updates[field] = value;
    }
  }

  if (body.state !== undefined) {
    const state = cleanConfigText(body.state, { maxLength: 2, allowEmpty: true });
    if (state && !/^[A-Z]{2}$/.test(state)) throw new Error('state deve ser uma UF com duas letras maiúsculas');
    updates.state = state;
  }
  if (body.whatsapp_alerts_phone !== undefined) {
    const digits = String(body.whatsapp_alerts_phone || '').replace(/\D/g, '');
    if (digits && (digits.length < 10 || digits.length > 15)) {
      throw new Error('whatsapp_alerts_phone deve ter entre 10 e 15 dígitos com DDI (ex: 5573999887766)');
    }
    updates.whatsapp_alerts_phone = digits || null;
  }
  if (body.djen_oab_number !== undefined) {
    const parts = String(body.djen_oab_number || '')
      .split(/[,;]+/)
      .map((p) => p.replace(/\D/g, ''))
      .filter(Boolean);
    if (parts.length > 10) throw new Error('djen_oab_number aceita no máximo 10 inscrições OAB');
    for (const p of parts) {
      if (p.length < 3 || p.length > 8) {
        throw new Error('Cada número OAB deve ter entre 3 e 8 dígitos (sem UF); separe vários por vírgula');
      }
    }
    updates.djen_oab_number = parts.join(',') || null;
  }
  if (body.djen_oab_uf !== undefined) {
    const ufs = String(body.djen_oab_uf || '')
      .split(/[,;]+/)
      .map((u) => u.trim().toUpperCase())
      .filter(Boolean);
    if (ufs.length > 10 || ufs.some((u) => !/^[A-Z]{2}$/.test(u))) {
      throw new Error('djen_oab_uf deve conter UFs de duas letras separadas por vírgula (ex.: BA)');
    }
    updates.djen_oab_uf = ufs.join(',') || null;
  }
  if (body.website_url !== undefined) updates.website_url = validateHttpsUrl(body.website_url, 'website_url');
  if (body.privacy_policy_url !== undefined) updates.privacy_policy_url = validateHttpsUrl(body.privacy_policy_url, 'privacy_policy_url');
  if (body.identity_notice_image_path !== undefined) {
    const path = cleanConfigText(body.identity_notice_image_path, { maxLength: 300, allowEmpty: true });
    assertValidIdentityNoticeImagePath(path);
    updates.identity_notice_image_path = path;
  }
  if (body.handoff_mode !== undefined) {
    if (!['explicit_only', 'disabled'].includes(body.handoff_mode)) throw new Error('handoff_mode inválido');
    updates.handoff_mode = body.handoff_mode;
  }
  for (const field of BOOLEAN_FIELDS) {
    if (body[field] !== undefined) updates[field] = validateBoolean(body[field], field);
  }

  if (body.profile_key !== undefined) {
    if (body.profile_key !== GENERIC_PROFILE_KEY) {
      throw new Error('Somente generic_v1 pode ser configurado por escritório; neves_costa_legacy_v1 é exclusivo da matriz');
    }
    updates.profile_key = GENERIC_PROFILE_KEY;
  }

  if (updates.identity_notice_enabled === true) {
    const prospectivePath = updates.identity_notice_image_path !== undefined
      ? updates.identity_notice_image_path
      : existing?.identity_notice_image_path;
    if (!prospectivePath) throw new Error('identity_notice_image_path é obrigatório quando identity_notice_enabled=true');
  }

  const prospective = {
    assistant_name: 'Assistente',
    office_display_name: 'Escritório de advocacia',
    profile_key: GENERIC_PROFILE_KEY,
    ...(existing || {}),
    ...updates
  };
  prospective.profile_key = GENERIC_PROFILE_KEY;
  buildProfileFromSettings(prospective);

  return updates;
}

async function loadSettings(officeId) {
  const { data, error } = await supabaseAdmin
    .from('office_assistant_settings')
    .select('*')
    .eq('office_id', officeId)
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
    const existing = await loadSettings(target.officeId);
    const isMatrix = target.officeId === MATRIX_OFFICE_ID;

    if (req.method === 'GET') {
      return res.status(200).json({
        office_id: target.officeId,
        settings: existing,
        read_only: isMatrix,
        runtime_profile_key: isMatrix ? MATRIX_PROFILE_KEY : (existing?.profile_key || null),
        notice: isMatrix ? 'O perfil legacy da matriz é imutável em código e preservado para compatibilidade.' : null
      });
    }

    if (isMatrix) {
      return res.status(409).json({
        error: 'O perfil neves_costa_legacy_v1 da matriz é imutável nesta interface para preservar o atendimento atual',
        code: 'MATRIX_LEGACY_PROFILE_IMMUTABLE'
      });
    }

    if (req.body?.office_id && String(req.body.office_id).toLowerCase() !== target.officeId) {
      return res.status(400).json({ error: 'office_id não pode ser alterado nem redirecionado' });
    }

    let updates;
    try {
      updates = validateUpdates(req.body || {}, existing);
    } catch (error) {
      return validationError(res, error);
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nenhum campo permitido para atualização' });
    }

    const payload = {
      ...updates,
      office_id: target.officeId,
      profile_key: GENERIC_PROFILE_KEY,
      updated_at: new Date().toISOString()
    };

    let result;
    if (existing) {
      const { data, error } = await supabaseAdmin
        .from('office_assistant_settings')
        .update(payload)
        .eq('office_id', target.officeId)
        .select('*')
        .single();
      if (error) throw error;
      result = data;
    } else {
      const insertPayload = {
        assistant_name: 'Assistente',
        office_display_name: 'Escritório de advocacia',
        ...payload
      };
      const { data, error } = await supabaseAdmin
        .from('office_assistant_settings')
        .insert(insertPayload)
        .select('*')
        .single();
      if (error) throw error;
      result = data;
    }

    await insertConfigurationAuditLog(supabaseAdmin, {
      user: req.user,
      entityType: 'office_assistant_settings',
      entityId: target.officeId,
      action: existing ? 'update_assistant_settings' : 'create_assistant_settings',
      details: {
        changed_fields: Object.keys(updates).sort(),
        profile_key: GENERIC_PROFILE_KEY,
        matrix_profile_assigned: false
      }
    });

    return res.status(200).json({ success: true, settings: result });
  } catch (error) {
    safeError('office_assistant_settings_api_error', error, {
      route: '/api/office/assistant-settings',
      method: req.method,
      role: req.user?.role
    });
    return res.status(500).json({ error: 'Erro ao processar configuração do assistente' });
  }
}

export default withAuth(handler);
