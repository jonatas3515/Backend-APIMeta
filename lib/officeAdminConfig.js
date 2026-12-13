import { getDefaultOfficeId } from './officeContext.js';
import { safeError } from './safeLogger.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeOfficeId(value) {
  const text = String(value || '').trim();
  return UUID_RE.test(text) ? text.toLowerCase() : null;
}

export function resolveTargetOfficeId(req) {
  const userOfficeId = normalizeOfficeId(req.user?.office_id) || getDefaultOfficeId();
  const requested = req.query?.office_id || req.body?.office_id || req.headers?.['x-office-id'] || null;
  if (!requested) return { officeId: userOfficeId, requestedOfficeId: null };
  const requestedOfficeId = normalizeOfficeId(requested);
  if (!requestedOfficeId) {
    return { officeId: null, requestedOfficeId: null, error: 'office_id inválido' };
  }
  if (!req.user?.is_master && requestedOfficeId !== userOfficeId) {
    return { officeId: null, requestedOfficeId, error: 'forbidden_office' };
  }
  return { officeId: req.user?.is_master ? requestedOfficeId : userOfficeId, requestedOfficeId };
}

export function canManageOfficeConfiguration(user, officeId) {
  if (!user || !officeId) return false;
  if (user.is_master === true) return true;
  return user.role === 'admin' && normalizeOfficeId(user.office_id) === normalizeOfficeId(officeId);
}

export function canManageOfficeThemeColor(user, officeId) {
  if (!user || !officeId) return false;
  if (user.is_master === true) return true;
  return ['admin', 'advogado'].includes(user.role) && normalizeOfficeId(user.office_id) === normalizeOfficeId(officeId);
}

export async function insertConfigurationAuditLog(supabaseAdmin, { user, entityType, entityId, action, details }) {
  try {
    await supabaseAdmin.from('audit_logs').insert({
      user_id: user?.id || null,
      entity_type: entityType,
      entity_id: entityId,
      action,
      details: details || {},
      created_at: new Date().toISOString()
    });
  } catch (error) {
    safeError('office_configuration_audit_error', error, {
      entityType,
      action,
      role: user?.role
    });
  }
}

export function cleanConfigText(value, { maxLength = 300, maxBytes = null, allowEmpty = true } = {}) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new Error('valor deve ser texto');
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned && !allowEmpty) throw new Error('valor não pode ser vazio');
  if (cleaned.length > maxLength) throw new Error(`valor excede ${maxLength} caracteres`);
  if (maxBytes && Buffer.byteLength(cleaned, 'utf8') > maxBytes) throw new Error(`valor excede ${maxBytes} bytes`);
  return cleaned || null;
}

export function validateHttpsUrl(value, field) {
  if (value === null || value === undefined || value === '') return null;
  const cleaned = cleanConfigText(value, { maxLength: 300, allowEmpty: false });
  let url;
  try {
    url = new URL(cleaned);
  } catch {
    throw new Error(`${field} deve ser uma URL válida`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`${field} deve usar https:// sem credenciais, query ou fragmento`);
  }
  const serialized = url.toString();
  if (!/^https:\/\/[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9](\/[A-Za-z0-9._~/-]*)?$/.test(serialized)) {
    throw new Error(`${field} contém caracteres não permitidos`);
  }
  return serialized;
}

export function validateBoolean(value, field) {
  if (typeof value !== 'boolean') throw new Error(`${field} deve ser booleano`);
  return value;
}
