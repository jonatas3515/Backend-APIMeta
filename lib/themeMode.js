import { useCallback, useEffect, useState } from 'react';
import { apiJson } from './apiClient';

export const THEME_MODES = ['dark', 'light'];
const STORAGE_KEY = 'nc-theme-mode';

export function normalizeThemeMode(value) {
  return THEME_MODES.includes(String(value || '').toLowerCase()) ? String(value).toLowerCase() : 'dark';
}

export function getStoredThemeMode() {
  if (typeof window === 'undefined') return 'dark';
  try {
    return normalizeThemeMode(localStorage.getItem(STORAGE_KEY));
  } catch (_) {
    return 'dark';
  }
}

export function applyThemeMode(mode) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = normalizeThemeMode(mode);
}

export function useThemeMode() {
  const [themeMode, setThemeModeState] = useState('dark');

  useEffect(() => {
    const stored = getStoredThemeMode();
    setThemeModeState(stored);
    applyThemeMode(stored);
  }, []);

  // Busca a preferência persistida no backend (fonte de verdade por usuário)
  useEffect(() => {
    let cancelled = false;
    apiJson('/api/user-preferences')
      .then((data) => {
        if (cancelled) return;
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
    apiJson('/api/user-preferences', {
      method: 'PATCH',
      body: JSON.stringify({ theme_mode: next })
    }).catch(() => {});
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode(themeMode === 'dark' ? 'light' : 'dark');
  }, [themeMode, setThemeMode]);

  return { themeMode, setThemeMode, toggleThemeMode };
}
