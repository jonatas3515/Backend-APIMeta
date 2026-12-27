import { useState, useEffect, useContext, createContext } from 'react';
import { supabase } from './supabaseClient';

const AuthContext = createContext({});

const INACTIVITY_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutos de inatividade

const markSessionActive = () => {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem('jusjnc_session_active', 'true');
    document.cookie = 'nc_session_active=true; path=/; SameSite=Lax';
    localStorage.setItem('jusjnc_last_activity', String(Date.now()));
  } catch (_) {}
};

const clearSessionMarkers = () => {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem('jusjnc_session_active');
    document.cookie = 'nc_session_active=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    localStorage.removeItem('jusjnc_last_activity');
    localStorage.removeItem('jusjnc_active_tab');
  } catch (_) {}
};

const isSessionActiveInBrowser = () => {
  if (typeof window === 'undefined') return true;
  try {
    const hasSessionStorage = sessionStorage.getItem('jusjnc_session_active') === 'true';
    const hasCookie = typeof document !== 'undefined' && document.cookie.includes('nc_session_active=true');
    return hasSessionStorage || hasCookie;
  } catch (_) {
    return true;
  }
};

const isSessionInactive = () => {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(localStorage.getItem('jusjnc_last_activity') || 0);
    if (!last) return false;
    return (Date.now() - last) >= INACTIVITY_TIMEOUT_MS;
  } catch (_) {
    return false;
  }
};

export function AuthProvider({ children }) {
  const [authUser, setAuthUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Verifica sessão ao carregar
    checkSession();

    // Escuta mudanças de autenticação
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session) {
        (async () => {
          // sessão aal1 com fator pendente: aguarda TOTP, exceto dispositivo confiável
          if (await requiresMfaVerification() && !(await isDeviceTrusted(session))) return;
          markSessionActive();
          setAuthUser(session.user);
          loadUserProfile(session.user.id);
        })();
      } else if (event === 'SIGNED_OUT' || event === 'USER_DELETED') {
        clearSessionMarkers();
        setAuthUser(null);
        setProfile(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Monitora inatividade (20min) e desconecta automaticamente
  useEffect(() => {
    if (!authUser || typeof window === 'undefined') return;

    let lastRecorded = Date.now();

    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastRecorded > 10000) {
        lastRecorded = now;
        try {
          localStorage.setItem('jusjnc_last_activity', String(now));
        } catch (_) {}
      }
    };

    const verifyInactivity = () => {
      if (isSessionInactive()) {
        console.warn('[AUTH] Desconectando por 20 minutos de inatividade.');
        signOut();
      }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((evt) => window.addEventListener(evt, handleUserActivity, { passive: true }));

    const interval = setInterval(verifyInactivity, 15000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        verifyInactivity();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', verifyInactivity);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, handleUserActivity));
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', verifyInactivity);
    };
  }, [authUser]);

  const checkSession = async () => {
    try {
      if (typeof window !== 'undefined') {
        const active = isSessionActiveInBrowser();
        const inactive = isSessionInactive();

        // Se o navegador foi fechado ou se passaram 20 minutos de inatividade
        if (!active || inactive) {
          clearSessionMarkers();
          await supabase.auth.signOut().catch(() => {});
          setAuthUser(null);
          setProfile(null);
          setLoading(false);
          return;
        }
      }

      const { data: { session }, error } = await supabase.auth.getSession();
      if (error) throw error;

      if (session) {
        // Sessão aal1 com fator TOTP registrado não libera o app:
        // força novo login, exceto se o navegador for dispositivo confiável.
        if (await requiresMfaVerification() && !(await isDeviceTrusted(session))) {
          clearSessionMarkers();
          await supabase.auth.signOut().catch(() => {});
          setAuthUser(null);
          setProfile(null);
          return;
        }
        markSessionActive();
        setAuthUser(session.user);
        await loadUserProfile(session.user.id);
      }
    } catch (error) {
      console.error('[AUTH] Erro ao verificar sessão:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadUserProfile = async (authUserId) => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('id, name, email, role, is_active, preferred_legal_area, office_id, is_master')
        .eq('auth_user_id', authUserId)
        .single();

      if (error) throw error;
      if (!data?.is_active) throw new Error('Usuário inativo');

      // Se tiver office_id, carrega dados do escritório
      let officeData = null;
      if (data?.office_id) {
        try {
          const { data: off } = await supabase
            .from('offices')
            .select('id, name, plan, status, trial_ends_at, theme_color, address_city, address_state, ai_decision_trial_used')
            .eq('id', data.office_id)
            .maybeSingle();
          officeData = off || null;
        } catch (_) {}
      }

      const isMaster = Boolean(data.is_master || data.email === 'jonatascosta.adv@gmail.com');

      setProfile({
        ...data,
        is_master: isMaster,
        office: officeData
      });
    } catch (error) {
      console.error('[AUTH] Erro ao carregar perfil:', error);
      setProfile(null);
      clearSessionMarkers();
      setAuthUser(null);
      // Auth events can call this loader; defer signOut to avoid the Auth client's event lock.
      setTimeout(() => { supabase.auth.signOut().catch(() => {}); }, 0);
      return false;
    }
    return true;
  };

  const TRUSTED_DEVICE_KEY = 'jusjnc_trusted_device';

  // Valida no servidor se o token salvo neste navegador é um dispositivo
  // confiável do usuário (registrado após um TOTP bem-sucedido, ~30 dias).
  const isDeviceTrusted = async (session) => {
    try {
      const deviceToken = localStorage.getItem(TRUSTED_DEVICE_KEY);
      const accessToken = session?.access_token;
      if (!deviceToken || !accessToken) return false;
      const res = await fetch('/api/auth/check-device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ device_token: deviceToken })
      });
      const data = await res.json().catch(() => ({}));
      if (!data?.trusted) localStorage.removeItem(TRUSTED_DEVICE_KEY);
      return Boolean(data?.trusted);
    } catch (_) {
      return false;
    }
  };

  const registerTrustedDevice = async (session) => {
    try {
      const deviceToken = Array.from(crypto.getRandomValues(new Uint8Array(32)))
        .map(b => b.toString(16).padStart(2, '0')).join('');
      const res = await fetch('/api/auth/trust-device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ device_token: deviceToken })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        localStorage.setItem(TRUSTED_DEVICE_KEY, deviceToken);
      }
    } catch (_) {}
  };

  // true quando o usuário tem fator TOTP verificado mas a sessão
  // atual ainda está em aal1 (segundo fator pendente).
  const requiresMfaVerification = async () => {
    try {
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      return data?.nextLevel === 'aal2' && data?.currentLevel !== 'aal2';
    } catch (_) {
      return false;
    }
  };

  const signIn = async (email, password, recaptchaToken) => {
    try {
      // Login passa pelo endpoint server-side: verificação reCAPTCHA + checagem de perfil ativo.
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, recaptcha_token: recaptchaToken })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.token || !data?.refreshToken) {
        return { success: false, error: data?.error || 'Email ou senha incorretos' };
      }

      const { data: sessionData, error } = await supabase.auth.setSession({
        access_token: data.token,
        refresh_token: data.refreshToken
      });

      if (error) throw error;

      if (sessionData.user) {
        if (await requiresMfaVerification()) {
          if (await isDeviceTrusted(sessionData.session)) {
            // navegador confiável: pula o passo do TOTP
            markSessionActive();
            setAuthUser(sessionData.user);
            if (!(await loadUserProfile(sessionData.user.id))) {
              return { success: false, error: 'Conta inativa ou sem acesso. Entre em contato com o administrador.' };
            }
            return { success: true };
          }
          const { data: factors } = await supabase.auth.mfa.listFactors();
          const totp = (factors?.totp || []).find(f => f.status === 'verified') || factors?.totp?.[0];
          if (totp) {
            const { data: challenge, error: chError } = await supabase.auth.mfa.challenge({ factorId: totp.id });
            if (chError) throw chError;
            return { success: true, mfaRequired: true, mfaFactorId: totp.id, mfaChallengeId: challenge?.id };
          }
        }
        markSessionActive();
        setAuthUser(sessionData.user);
        if (!(await loadUserProfile(sessionData.user.id))) {
          return { success: false, error: 'Conta inativa ou sem acesso. Entre em contato com o administrador.' };
        }
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  };

  const verifyMfa = async (factorId, challengeId, code, trustDevice = false) => {
    try {
      const { error } = await supabase.auth.mfa.verify({ factorId, challengeId, code });
      if (error) return { success: false, error: 'Código inválido ou expirado. Tente novamente.' };

      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return { success: false, error: 'Sessão não estabelecida após verificação.' };

      if (trustDevice) {
        await registerTrustedDevice(session);
      }

      markSessionActive();
      setAuthUser(session.user);
      if (!(await loadUserProfile(session.user.id))) {
        return { success: false, error: 'Conta inativa ou sem acesso. Entre em contato com o administrador.' };
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  };

  const cancelMfa = async () => {
    try {
      clearSessionMarkers();
      await supabase.auth.signOut().catch(() => {});
      setAuthUser(null);
      setProfile(null);
    } catch (_) {}
  };

  const signOut = async () => {
    try {
      clearSessionMarkers();
      await supabase.auth.signOut();
      setAuthUser(null);
      setProfile(null);
      // Remove ?tab= e demais params de navegação herdados da sessão encerrada.
      if (typeof window !== 'undefined' && window.location.search) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch (error) {
      console.error('[AUTH] Erro ao fazer logout:', error);
    }
  };

  const changePassword = async (currentPassword, newPassword) => {
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: profile?.email,
        password: currentPassword
      });

      if (signInError) {
        return { success: false, error: 'Senha atual incorreta' };
      }

      const { error } = await supabase.auth.updateUser({
        password: newPassword
      });

      if (error) throw error;

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  };

  const canAccess = (minimumRole) => {
    if (!profile) return false;
    const hierarchy = { admin: 3, advogado: 2, estagiario: 1 };
    return (hierarchy[profile.role] || 0) >= (hierarchy[minimumRole] || 0);
  };

  const value = {
    authUser,
    profile,
    loading,
    signIn,
    signOut,
    verifyMfa,
    cancelMfa,
    changePassword,
    canAccess,
    isMaster: () => Boolean(profile?.is_master || profile?.email === 'jonatascosta.adv@gmail.com'),
    isAdmin: () => profile?.role === 'admin',
    isAdvogado: () => profile?.role === 'advogado' || profile?.role === 'admin',
    isEstagiario: () => profile?.role === 'estagiario',
    office: profile?.office
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
