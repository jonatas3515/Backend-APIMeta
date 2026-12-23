import { apiJson } from './apiClient';

const TTL_MS = 30_000;

let cache = null;
let inflight = null;

export function invalidateCalendarIntegrationCache() {
  cache = null;
  inflight = null;
}

/**
 * Status da integração Google Calendar do usuário logado.
 * Dedupado: várias linhas/componentes montando ao mesmo tempo fazem uma única
 * requisição; o resultado fica em cache por 30s.
 * Retorna { integrations, google, disconnectReason }.
 *   - google: integração ativa (ou null)
 *   - disconnectReason: motivo da última desconexão (ou null)
 */
export async function getGoogleCalendarIntegration({ forceRefresh = false } = {}) {
  if (!forceRefresh && cache && cache.expiresAt > Date.now()) {
    return cache.value;
  }
  if (!forceRefresh && inflight) {
    return inflight;
  }

  const request = (async () => {
    try {
      const data = await apiJson('/api/calendar-integrations', { method: 'GET' });
      const integrations = (data && data.integrations) || [];
      const googleAny = integrations.find((i) => i.provider === 'google') || null;
      const value = {
        integrations,
        google: googleAny && googleAny.is_active ? googleAny : null,
        disconnectReason: googleAny && !googleAny.is_active
          ? (googleAny.last_sync_error || 'Conexão encerrada')
          : null
      };
      cache = { value, expiresAt: Date.now() + TTL_MS };
      return value;
    } finally {
      if (inflight === request) inflight = null;
    }
  })();

  inflight = request;
  return request;
}
