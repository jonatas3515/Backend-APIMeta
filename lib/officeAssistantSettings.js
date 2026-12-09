import { supabaseServer } from './supabaseServer';

const SAFE_LOCAL_PATH = /^\/[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function isValidIdentityNoticeImagePath(value) {
  if (value === null || value === undefined || value === '') return true;
  if (typeof value !== 'string' || value.length > 300) return false;
  return SAFE_LOCAL_PATH.test(value)
    && !value.includes('//')
    && !/(^|\/)\.\.(\/|$)/.test(value);
}

export function assertValidIdentityNoticeImagePath(value) {
  if (!isValidIdentityNoticeImagePath(value)) {
    throw new Error('identity_notice_image_path deve ser um path local seguro, sem URL externa, encoding ou traversal');
  }
}

function requireServerClient() {
  if (!supabaseServer) throw new Error('Supabase service client não configurado');
  return supabaseServer;
}

export async function readOfficeAssistantSettings(officeId) {
  if (!officeId) throw new Error('officeId obrigatório');
  const { data, error } = await requireServerClient()
    .from('office_assistant_settings')
    .select('*')
    .eq('office_id', officeId)
    .maybeSingle();
  if (error) throw error;
  if (data?.identity_notice_image_path) assertValidIdentityNoticeImagePath(data.identity_notice_image_path);
  return data || null;
}
