import { readOfficeAssistantSettings } from './officeAssistantSettings.js';
import { getDefaultOfficeId } from './officeContext.js';
import { buildProfileFromSettings, buildMatrixLegacyProfile, MATRIX_PROFILE_KEY } from './assistantProfiles.js';

export function assistantProfileError(message, code, cause = null) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

export async function resolveAssistantProfileForOffice(officeId) {
  if (!officeId) {
    throw assistantProfileError('officeId obrigatório para resolver perfil do assistente', 'ASSISTANT_PROFILE_OFFICE_MISSING');
  }

  const isDefaultOffice = String(officeId) === String(getDefaultOfficeId());
  let settings = null;
  let lookupError = null;
  try {
    settings = await readOfficeAssistantSettings(officeId);
  } catch (error) {
    lookupError = error;
  }

  if (!settings) {
    // A matriz possui perfil legacy imutável em código. O fallback preserva a
    // disponibilidade e o contrato byte-for-byte durante a transição; escritórios
    // externos nunca caem nesse perfil.
    if (isDefaultOffice) return buildMatrixLegacyProfile();
    throw assistantProfileError(
      lookupError ? 'Falha ao carregar configuração do assistente do escritório' : 'Configuração do assistente ausente para o escritório',
      lookupError ? 'ASSISTANT_PROFILE_LOOKUP_ERROR' : 'ASSISTANT_PROFILE_NOT_FOUND',
      lookupError
    );
  }

  if (settings.profile_key === MATRIX_PROFILE_KEY && !isDefaultOffice) {
    throw assistantProfileError('Perfil legacy da matriz atribuído a escritório não matriz', 'ASSISTANT_PROFILE_MATRIX_MISMATCH');
  }

  return buildProfileFromSettings(settings);
}
