import { supabase } from './supabaseClient';

// Previne múltiplos refreshs simultâneos
let refreshPromise = null;

// Guarda contra rajada de 401s: Promise.all dispara várias chamadas que
// falham juntas — encerramos a sessão local uma única vez por janela.
let deadSessionHandledAt = 0;

/**
 * Chamado quando a API rejeita o token mesmo após retry (sessão revogada/
 * expirada no servidor, embora o JWT local ainda pareça válido).
 * Encerra a sessão local — o onAuthStateChange derruba authUser e a UI
 * volta para a tela de login em vez de ficar travada carregando.
 */
export async function handleDeadSession() {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - deadSessionHandledAt < 30000) return;
  deadSessionHandledAt = now;

  console.warn('[API] Sessão inválida no servidor — encerrando sessão local.');
  try { localStorage.setItem('jusjnc_session_expired', '1'); } catch (_) {}
  await supabase.auth.signOut().catch(() => {});
  try {
    const alreadyAtLogin = window.location.pathname === '/' && window.location.search.includes('login');
    if (!alreadyAtLogin && process.env.NODE_ENV !== 'test') {
      window.location.assign('/?login=1');
    }
  } catch (_) {}
}

// Apenas para testes: zera a guarda de rajada entre casos.
export function __resetDeadSessionGuard() {
  deadSessionHandledAt = 0;
}

function isTokenAboutToExpire(session) {
  if (!session?.expires_at) return false;
  const now = Date.now();
  const expiresAt = session.expires_at * 1000;
  return now >= expiresAt - 120000; // 2 minutos antes de expirar
}

/**
 * Retorna headers para requisições às API routes Next.js,
 * incluindo o token de autenticação do Supabase.
 * Atualiza o token automaticamente se estiver perto de expirar.
 */
export async function getAuthHeaders() {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;

    let session = data?.session;

    if (session && isTokenAboutToExpire(session)) {

      if (refreshPromise) {
        await refreshPromise;
        const { data: refreshData } = await supabase.auth.getSession();
        session = refreshData?.session;
      } else {
        refreshPromise = supabase.auth.refreshSession();
        try {
          const { data: refreshData } = await refreshPromise;
          session = refreshData?.session;
        } finally {
          refreshPromise = null;
        }
      }
    }

    const headers = {
      'Content-Type': 'application/json'
    };

    if (session?.access_token) {
      headers['Authorization'] = `Bearer ${session.access_token}`;
    } else {
      console.warn('[API] Token não encontrado na sessão');
    }

    return headers;
  } catch (error) {
    console.error('[API] Erro ao obter sessão:', error);
    return {
      'Content-Type': 'application/json'
    };
  }
}
