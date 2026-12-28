import { useState, useEffect } from 'react';
import Image from 'next/image';
import { useAuth } from '../lib/useAuth';
import { getRecaptchaToken, loadRecaptcha, RECAPTCHA_ENABLED } from '../lib/recaptchaClient';
import NavIcon from './NavIcons';

const REMEMBER_EMAIL_KEY = 'nc_remember_email';
const FORGOT_GENERIC_MSG = 'Se este e-mail estiver cadastrado e ativo, você receberá um link para redefinir sua senha.';

export default function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [mfaStep, setMfaStep] = useState(null); // { factorId, challengeId }
  const [mfaCode, setMfaCode] = useState('');
  const [mfaTrustDevice, setMfaTrustDevice] = useState(false);
  const { signIn, verifyMfa, cancelMfa } = useAuth();

  useEffect(() => {
    if (typeof window !== 'undefined') {
      // Preload do reCAPTCHA: o token precisa estar pronto no 1o submit
      if (RECAPTCHA_ENABLED) loadRecaptcha();
      const saved = localStorage.getItem(REMEMBER_EMAIL_KEY);
      if (saved) {
        setEmail(saved);
        setRememberMe(true);
      }
      // Sessão encerrada pelo servidor (revogação/expiração) — avisa o motivo
      if (localStorage.getItem('jusjnc_session_expired')) {
        localStorage.removeItem('jusjnc_session_expired');
        setError('Sua sessão expirou. Faça login novamente para continuar.');
      }
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const recaptchaToken = await getRecaptchaToken('login');
      if (RECAPTCHA_ENABLED && !recaptchaToken) {
        setError('Verificação de segurança indisponível. Recarregue a página e tente novamente.');
        setLoading(false);
        return;
      }
      const { success, error: signInError, mfaRequired, mfaFactorId, mfaChallengeId } = await signIn(email, password, recaptchaToken);

      if (success && mfaRequired) {
        setMfaStep({ factorId: mfaFactorId, challengeId: mfaChallengeId });
        setMfaCode('');
        return;
      }

      if (success) {
        if (typeof window !== 'undefined') {
          if (rememberMe) {
            localStorage.setItem(REMEMBER_EMAIL_KEY, email);
          } else {
            localStorage.removeItem(REMEMBER_EMAIL_KEY);
          }
        }
        onLogin();
      } else {
        setError(signInError || 'Credenciais inválidas');
      }
    } catch (err) {
      setError('Erro ao fazer login');
    } finally {
      setLoading(false);
    }
  };

  const handleMfaSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { success, error: mfaError } = await verifyMfa(mfaStep.factorId, mfaStep.challengeId, mfaCode.trim(), mfaTrustDevice);
      if (success) {
        if (typeof window !== 'undefined') {
          if (rememberMe) {
            localStorage.setItem(REMEMBER_EMAIL_KEY, email);
          } else {
            localStorage.removeItem(REMEMBER_EMAIL_KEY);
          }
        }
        onLogin();
      } else {
        setError(mfaError || 'Código inválido');
      }
    } catch {
      setError('Erro ao verificar código');
    } finally {
      setLoading(false);
    }
  };

  const handleMfaCancel = async () => {
    await cancelMfa();
    setMfaStep(null);
    setMfaCode('');
    setError('');
  };

  const handleForgot = async (e) => {
    e.preventDefault();
    if (forgotLoading) return;
    setForgotError('');
    setForgotSent(false);
    setForgotLoading(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setForgotSent(true);
      } else {
        setForgotError(data?.error || 'Não foi possível enviar o e-mail de redefinição. Tente novamente.');
      }
    } catch {
      setForgotError('Não foi possível enviar o e-mail de redefinição. Tente novamente.');
    } finally {
      setForgotLoading(false);
    }
  };

  if (mfaStep) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-nc-black">
        <Image
          src="/JusJNC_White.png"
          alt="JusJNC"
          width={134}
          height={112}
          className="h-28 w-auto mx-auto mb-3 object-contain"
          priority
        />
        <h1 className="text-center text-white text-xl md:text-2xl font-bold tracking-tight mb-1">Verificação em duas etapas</h1>
        <p className="text-center text-gray-200 text-sm md:text-base font-medium mb-6">Abra seu app autenticador e digite o código de 6 dígitos</p>

        <div className="bg-[#1B1D1E] rounded-nc shadow-card p-8 w-full max-w-md border border-[#2A2D2F]">
          <form onSubmit={handleMfaSubmit} className="space-y-6">
            <div>
              <label className="block text-sm font-semibold text-gray-100 mb-2">
                Código do autenticador
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="nc-input py-3 text-center text-xl tracking-[0.5em]"
                placeholder="000000"
                required
                autoFocus
                data-testid="mfa-code"
              />
            </div>

            <label className="flex items-center gap-2 cursor-pointer select-none" data-testid="mfa-trust-device-label">
              <input
                type="checkbox"
                checked={mfaTrustDevice}
                onChange={(e) => setMfaTrustDevice(e.target.checked)}
                className="w-4 h-4 rounded border-[#3A3E41] bg-[#111213] text-red-600 focus:ring-red-500 focus:ring-offset-0"
                data-testid="mfa-trust-device"
              />
              <span className="text-xs text-gray-300">Não pedir código neste navegador por 30 dias</span>
            </label>

            {error && (
              <div className="bg-[#1E2022] border border-red-400 text-red-700 px-4 py-3 rounded-nc">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || mfaCode.length !== 6}
              className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-3 rounded-lg shadow-md transition disabled:opacity-50"
              data-testid="mfa-submit"
            >
              {loading ? 'Verificando...' : 'Verificar e entrar'}
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={handleMfaCancel}
                className="text-xs text-gray-400 hover:text-gray-100 transition inline-flex items-center gap-1.5"
                data-testid="mfa-cancel"
              >
                <NavIcon name="back" size={12} /> Cancelar e voltar ao login
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (forgotMode) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-nc-black">
        <Image
          src="/JusJNC_White.png"
          alt="JusJNC"
          width={134}
          height={112}
          className="h-28 w-auto mx-auto mb-3 object-contain"
          priority
        />
        <h1 className="text-center text-white text-xl md:text-2xl font-bold tracking-tight mb-1">Recuperar acesso</h1>
        <p className="text-center text-gray-200 text-sm md:text-base font-medium mb-6">Enviaremos um link de redefinição para o seu e-mail</p>

        <div className="bg-[#1B1D1E] rounded-nc shadow-card p-8 w-full max-w-md border border-[#2A2D2F]">
          {forgotSent ? (
            <div className="space-y-4">
              <div className="bg-[#1E2022] border border-emerald-500/40 text-emerald-300 px-4 py-3 rounded-nc text-sm" data-testid="forgot-sent">
                {FORGOT_GENERIC_MSG}
              </div>
              <button
                type="button"
                onClick={() => { setForgotMode(false); setForgotSent(false); }}
                className="w-full nc-btn font-semibold py-2.5 rounded-lg transition inline-flex items-center justify-center gap-2"
              >
                <NavIcon name="back" size={14} /> Voltar ao login
              </button>
            </div>
          ) : (
            <form onSubmit={handleForgot} className="space-y-6">
              <div>
                <label className="block text-sm font-semibold text-gray-100 mb-2">
                  Email cadastrado
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="nc-input py-3"
                  placeholder="seu@email.com"
                  required
                  data-testid="forgot-email"
                />
              </div>

              {forgotError && (
                <div className="bg-[#1E2022] border border-red-400 text-red-700 px-4 py-3 rounded-nc" role="alert">
                  {forgotError}
                </div>
              )}

              <button
                type="submit"
                disabled={forgotLoading || !email.trim()}
                className="w-full nc-btn-accent font-bold py-3 rounded-lg transition disabled:opacity-50 inline-flex items-center justify-center gap-2"
                data-testid="forgot-submit"
              >
                <NavIcon name="send" size={14} /> {forgotLoading ? 'Enviando...' : 'Enviar link de redefinição'}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => { setForgotMode(false); setForgotError(''); }}
                  className="text-xs text-gray-400 hover:text-gray-100 transition inline-flex items-center gap-1.5"
                >
                  <NavIcon name="back" size={12} /> Voltar ao login
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-nc-black">
      <Image
        src="/JusJNC_White.png"
        alt="JusJNC"
        width={134}
        height={112}
        className="h-28 w-auto mx-auto mb-3 object-contain"
        priority
      />
      <h1 className="text-center text-white text-xl md:text-2xl font-bold tracking-tight mb-1">JusJNC — Plataforma Jurídica</h1>
      <p className="text-center text-gray-200 text-sm md:text-base font-medium mb-6">Acesse o painel do seu escritório</p>

      <div className="bg-[#1B1D1E] rounded-nc shadow-card p-8 w-full max-w-md border border-[#2A2D2F]">
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="block text-sm font-semibold text-gray-100 mb-2">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="nc-input py-3"
              placeholder="seu@email.com"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-100 mb-2">
              Senha
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="nc-input py-3 pr-12"
                placeholder="Digite sua senha"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-100"
              >
                <NavIcon name="eye" size={16} />
              </button>
            </div>
          </div>

          <div className="flex items-center">
            <input
              id="remember-me"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-4 w-4 text-red-600 border-[#2A2D2F] rounded focus:ring-red-500"
            />
            <label htmlFor="remember-me" className="ml-2 text-sm text-gray-400">
              Lembrar-me (salvar email)
            </label>
          </div>

          {error && (
            <div className="bg-[#1E2022] border border-red-400 text-red-700 px-4 py-3 rounded-nc">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-3 rounded-lg shadow-md transition disabled:opacity-50"
          >
            {loading ? 'Entrando...' : 'Entrar'}
          </button>

          <div className="text-center">
            <button
              type="button"
              onClick={() => setForgotMode(true)}
              className="text-xs text-gray-400 hover:text-nc-yellow transition inline-flex items-center gap-1.5"
              data-testid="forgot-password-link"
            >
              <NavIcon name="lock" size={12} /> Esqueci minha senha
            </button>
          </div>
        </form>
        <div className="mt-4 text-center">
          <a href="/" className="text-xs text-gray-400 hover:text-gray-100 transition">
            ← Voltar para a página inicial
          </a>
        </div>
        <div className="mt-6 pt-4 border-t border-gray-800 text-center space-y-2">
          <a
            href="/landing"
            className="block text-sm font-medium text-red-500 hover:text-red-600 transition"
          >
            Conheça os Planos e Recursos do JusJNC SaaS →
          </a>
          <a
            href="/landing#planos"
            className="block text-xs text-gray-400 hover:text-red-500 transition"
          >
            Criar conta para meu escritório (30 dias grátis)
          </a>
        </div>
      </div>
    </div>
  );
}
