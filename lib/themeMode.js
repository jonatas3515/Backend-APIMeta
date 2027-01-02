import { useCallback, useEffect, useState } from 'react';
import { apiJson } from './apiClient';
import { supabase } from './supabaseClient';

async function hasActiveSession() {
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session?.access_token);
  } catch (_) {
    return false;
  }
}

export const THEME_MODES = ['dark', 'light'];
const STORAGE_KEY = 'nc-theme-mode';

export function normalizeThemeMode(value) {
  return THEME_MODES.includes(String(value || '').toLowerCase()) ? String(value).toLowerCase() : 'light';
}

export function getStoredThemeMode() {
  if (typeof window === 'undefined') return 'light';
  try {
    return normalizeThemeMode(localStorage.getItem(STORAGE_KEY));
  } catch (_) {
    return 'light';
  }
}

export function applyThemeMode(mode) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = normalizeThemeMode(mode);
}

export function useThemeMode() {
  const [themeMode, setThemeModeState] = useState(() => getStoredThemeMode());

  useEffect(() => {
    const stored = getStoredThemeMode();
    setThemeModeState(stored);
    applyThemeMode(stored);
  }, []);

  // Busca a preferência persistida no backend (fonte de verdade por usuário)
  // Somente com sessão ativa — evita 401 ruidoso antes do login
  useEffect(() => {
    let cancelled = false;
    hasActiveSession()
      .then((active) => {
        if (!active || cancelled) return null;
        return apiJson('/api/user-preferences');
      })
      .then((data) => {
        if (cancelled || !data) return;
        const server = data?.theme_mode;
        if (server && THEME_MODES.includes(server) && server !== getStoredThemeMode()) {
          try { localStorage.setItem(STORAGE_KEY, server); } catch (_) {}
          applyThemeMode(server);
          setThemeModeState(server);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const setThemeMode = useCallback((mode) => {
    const next = normalizeThemeMode(mode);
    setThemeModeState(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch (_) {}
    applyThemeMode(next);
    hasActiveSession().then((active) => {
      if (!active) return null;
      return apiJson('/api/user-preferences', {
        method: 'PATCH',
        body: JSON.stringify({ theme_mode: next })
      });
    }).catch(() => {});
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode(themeMode === 'dark' ? 'light' : 'dark');
  }, [themeMode, setThemeMode]);

  return { themeMode, setThemeMode, toggleThemeMode };
}
