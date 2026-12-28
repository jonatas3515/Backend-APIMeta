import { useEffect, useState } from 'react';
import NavIcon from './NavIcons';
import { useAuth } from '../lib/useAuth';
import { supabase } from '../lib/supabaseClient';
import NotificationSettings from './NotificationSettings';
import CalendarSettings from './CalendarSettings';

export default function ProfilePanel() {
  const { authUser, profile, loading, signOut, changePassword } = useAuth();
  const [client, setClient] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [passwordData, setPasswordData] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');
  // MFA TOTP
  const [mfaFactor, setMfaFactor] = useState(null); // fator TOTP verificado
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaEnroll, setMfaEnroll] = useState(null); // { factorId, qr, secret }
  const [mfaCode, setMfaCode] = useState('');
  const [mfaMessage, setMfaMessage] = useState('');
  const [mfaError, setMfaError] = useState('');
  const [mfaDisableMode, setMfaDisableMode] = useState(false);

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPasswordMessage('');
    setPasswordError('');

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setPasswordError('As senhas não conferem');
      return;
    }
    if (passwordData.newPassword.length < 8) {
      setPasswordError('A nova senha deve ter pelo menos 8 caracteres');
      return;
    }

    setPasswordLoading(true);
    try {
      const result = await changePassword(passwordData.currentPassword, passwordData.newPassword);
      if (result?.success) {
        setPasswordMessage('Senha alterada com sucesso!');
        setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
        setShowPasswordForm(false);
      } else {
        setPasswordError(result?.error || 'Erro ao alterar senha');
      }
    } catch (err) {
      setPasswordError('Erro ao alterar senha');
    } finally {
      setPasswordLoading(false);
    }
  };

  useEffect(() => {
    setClient(true);
    (async () => {
      try {
        const { data } = await supabase.auth.mfa.listFactors();
        const verified = (data?.totp || []).find(f => f.status === 'verified');
        setMfaFactor(verified || null);
        // Limpa fatores não verificados abandonados de tentativas anteriores
        for (const f of (data?.totp || []).filter(f => f.status !== 'verified')) {
          await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
        }
      } catch (_) {}
    })();
  }, []);

  const handleMfaEnroll = async () => {
    setMfaError(''); setMfaMessage(''); setMfaLoading(true);
    try {
      // O Supabase rejeita (422) um novo enroll enquanto existir TOTP
      // não confirmado (ex.: tentativa anterior abandonada). Limpa antes.
      const { data: existing } = await supabase.auth.mfa.listFactors();
      for (const f of (existing?.totp || []).filter(f => f.status !== 'verified')) {
        await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
      }
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'JusJNC', issuer: 'JusJNC' });
      if (error) throw error;
      setMfaEnroll({ factorId: data.id, qr: data.totp?.qr_code, secret: data.totp?.secret });
      setMfaCode('');
    } catch (err) {
      setMfaError('Não foi possível iniciar a configuração do MFA. Tente novamente.');
    } finally {
      setMfaLoading(false);
    }
  };

  const handleMfaConfirm = async (e) => {
    e.preventDefault();
    setMfaError(''); setMfaLoading(true);
    try {
      const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId: mfaEnroll.factorId });
      if (chErr) throw chErr;
      const { error: vErr } = await supabase.auth.mfa.verify({ factorId: mfaEnroll.factorId, challengeId: challenge.id, code: mfaCode.trim() });
      if (vErr) {
        setMfaError('Código inválido. Confira o código no seu app autenticador e tente de novo.');
        setMfaLoading(false);
        return;
      }
      setMfaFactor({ id: mfaEnroll.factorId, status: 'verified' });
      setMfaEnroll(null);
      setMfaCode('');
      setMfaMessage('Verificação em duas etapas ativada com sucesso!');
    } catch (err) {
      setMfaError('Erro ao confirmar o código. Tente novamente.');
    } finally {
      setMfaLoading(false);
    }
  };

  const handleMfaCancelEnroll = async () => {
    if (mfaEnroll?.factorId) {
      await supabase.auth.mfa.unenroll({ factorId: mfaEnroll.factorId }).catch(() => {});
    }
    setMfaEnroll(null);
    setMfaCode('');
    setMfaError('');
  };

  const handleMfaDisable = async (e) => {
    e.preventDefault();
    setMfaError(''); setMfaLoading(true);
    try {
      // Revalida identidade com um código TOTP válido antes de desativar
      const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId: mfaFactor.id });
      if (chErr) throw chErr;
      const { error: vErr } = await supabase.auth.mfa.verify({ factorId: mfaFactor.id, challengeId: challenge.id, code: mfaCode.trim() });
      if (vErr) {
        setMfaError('Código inválido. O MFA só pode ser desativado com um código válido.');
        setMfaLoading(false);
        return;
      }
      const { error: uErr } = await supabase.auth.mfa.unenroll({ factorId: mfaFactor.id });
      if (uErr) throw uErr;
      setMfaFactor(null);
      setMfaDisableMode(false);
      setMfaCode('');
      setMfaMessage('Verificação em duas etapas desativada.');
    } catch (err) {
      setMfaError('Erro ao desativar o MFA. Tente novamente.');
    } finally {
      setMfaLoading(false);
    }
  };

  if (loading || !client) {
    return (
      <div className="flex-1 flex items-center justify-center bg-nc-surface">
        <p className="text-gray-400">Carregando...</p>
      </div>
    );
  }

  if (!authUser || !profile) {
    return (
      <div className="flex-1 flex items-center justify-center bg-nc-surface">
        <p className="text-gray-400">Acesso negado</p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto bg-nc-surface p-4 md:p-8">
      <div className="w-full bg-[#1B1D1E] rounded-nc shadow-card border border-gray-800 p-6 md:p-8">
        <h1 className="text-2xl font-bold text-white mb-2 flex items-center gap-2"><NavIcon name="user" size={20} /> Perfil</h1>
        <p className="text-sm text-gray-400 mb-6">
          Gerencie suas preferências de notificação e dados pessoais.
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="space-y-6 min-w-0">
            <div>
              <h2 className="text-lg font-semibold text-white mb-2">Dados do usuário</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-gray-400">Nome:</span>
                  <p className="font-medium text-gray-100 break-words">{profile.name || '-'}</p>
                </div>
                <div>
                  <span className="text-gray-400">Email:</span>
                  <p className="font-medium text-gray-100 break-all">{profile.email || '-'}</p>
                </div>
                <div>
                  <span className="text-gray-400">Papel:</span>
                  <p className="font-medium text-gray-100 capitalize">{profile.role || '-'}</p>
                </div>
              </div>
            </div>

            <div className="border-t border-gray-800 pt-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-white flex items-center gap-1.5"><NavIcon name="lock" size={16} /> Segurança da Conta</h2>
                <button
                  onClick={() => {
                    setShowPasswordForm(!showPasswordForm);
                    setPasswordMessage('');
                    setPasswordError('');
                  }}
                  className="nc-btn text-sm"
                  data-testid="toggle-password-form"
                >
                  {showPasswordForm ? 'Cancelar' : 'Alterar minha senha'}
                </button>
              </div>

              {passwordMessage && (
                <div className="mb-3 p-3 nc-badge nc-badge-emerald rounded-lg text-sm" data-testid="password-success">
                  {passwordMessage}
                </div>
              )}
              {passwordError && (
                <div className="mb-3 p-3 nc-badge nc-badge-red rounded-lg text-sm" data-testid="password-error">
                  {passwordError}
                </div>
              )}

              {showPasswordForm && (
                <form onSubmit={handlePasswordSubmit} className="space-y-3" data-testid="password-form">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-400 mb-1">Senha atual</label>
                      <input
                        type="password"
                        value={passwordData.currentPassword}
                        onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                        className="nc-input w-full"
                        required
                        data-testid="password-current"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-400 mb-1">Nova senha</label>
                      <input
                        type="password"
                        value={passwordData.newPassword}
                        onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                        className="nc-input w-full"
                        required
                        minLength={8}
                        data-testid="password-new"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-400 mb-1">Confirmar nova senha</label>
                      <input
                        type="password"
                        value={passwordData.confirmPassword}
                        onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                        className="nc-input w-full"
                        required
                        minLength={8}
                        data-testid="password-confirm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={passwordLoading}
                    className="nc-btn-primary text-sm"
                    data-testid="password-submit"
                  >
                    {passwordLoading ? 'Salvando...' : 'Salvar nova senha'}
                  </button>
                </form>
              )}

              {/* MFA — verificação em duas etapas (TOTP) */}
              <div className="mt-6 pt-4 border-t border-gray-800" data-testid="mfa-section">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                    <NavIcon name="lock" size={14} /> Verificação em duas etapas (MFA)
                  </h3>
                  {mfaFactor && (
                    <span className="nc-badge nc-badge-emerald text-xs" data-testid="mfa-status-active">Ativo</span>
                  )}
                </div>

                {mfaMessage && (
                  <div className="mb-3 p-3 nc-badge nc-badge-emerald rounded-lg text-sm" data-testid="mfa-success">{mfaMessage}</div>
                )}
                {mfaError && (
                  <div className="mb-3 p-3 nc-badge nc-badge-red rounded-lg text-sm" data-testid="mfa-error">{mfaError}</div>
                )}

                {!mfaFactor && !mfaEnroll && (
                  <div>
                    <p className="text-xs text-gray-400 mb-3">
                      Proteja sua conta exigindo um código do app autenticador (Google Authenticator, Authy, 1Password) a cada login.
                    </p>
                    <button
                      type="button"
                      onClick={handleMfaEnroll}
                      disabled={mfaLoading}
                      className="nc-btn text-sm"
                      data-testid="mfa-enable"
                    >
                      {mfaLoading ? 'Gerando QR Code...' : 'Ativar verificação em duas etapas'}
                    </button>
                  </div>
                )}

                {mfaEnroll && (
                  <form onSubmit={handleMfaConfirm} className="space-y-3" data-testid="mfa-enroll-form">
                    <p className="text-xs text-gray-400">
                      1. Escaneie o QR Code com seu app autenticador:
                    </p>
                    {mfaEnroll.qr && (
                      <div className="bg-white p-3 rounded-lg w-fit mx-auto">
                        <img
                          src={mfaEnroll.qr.startsWith('data:') ? mfaEnroll.qr : `data:image/svg+xml;utf8,${encodeURIComponent(mfaEnroll.qr)}`}
                          alt="QR Code do autenticador"
                          className="w-40 h-40"
                        />
                      </div>
                    )}
                    {mfaEnroll.secret && (
                      <p className="text-xs text-gray-500 text-center break-all">
                        ou insira manualmente: <code className="text-gray-300 font-mono">{mfaEnroll.secret}</code>
                      </p>
                    )}
                    <p className="text-xs text-gray-400">2. Digite o código de 6 dígitos gerado pelo app:</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="nc-input flex-1 text-center tracking-[0.4em]"
                        placeholder="000000"
                        required
                        data-testid="mfa-enroll-code"
                      />
                      <button type="submit" disabled={mfaLoading || mfaCode.length !== 6} className="nc-btn-primary text-sm" data-testid="mfa-enroll-confirm">
                        {mfaLoading ? 'Verificando...' : 'Ativar'}
                      </button>
                    </div>
                    <button type="button" onClick={handleMfaCancelEnroll} className="text-xs text-gray-500 hover:text-gray-300 transition">
                      Cancelar configuração
                    </button>
                  </form>
                )}

                {mfaFactor && !mfaDisableMode && (
                  <div>
                    <p className="text-xs text-gray-400 mb-3">Sua conta exige código do autenticador a cada login.</p>
                    <button
                      type="button"
                      onClick={() => { setMfaDisableMode(true); setMfaCode(''); setMfaMessage(''); }}
                      className="nc-btn text-sm text-red-400 border-red-800/60 hover:bg-red-950/40"
                      data-testid="mfa-disable-start"
                    >
                      Desativar verificação em duas etapas
                    </button>
                  </div>
                )}

                {mfaFactor && mfaDisableMode && (
                  <form onSubmit={handleMfaDisable} className="space-y-3" data-testid="mfa-disable-form">
                    <p className="text-xs text-gray-400">Para desativar, confirme um código atual do seu autenticador:</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="nc-input flex-1 text-center tracking-[0.4em]"
                        placeholder="000000"
                        required
                        data-testid="mfa-disable-code"
                      />
                      <button type="submit" disabled={mfaLoading || mfaCode.length !== 6} className="nc-btn text-sm text-red-400 border-red-800/60 hover:bg-red-950/40" data-testid="mfa-disable-confirm">
                        {mfaLoading ? 'Verificando...' : 'Desativar'}
                      </button>
                    </div>
                    <button type="button" onClick={() => setMfaDisableMode(false)} className="text-xs text-gray-500 hover:text-gray-300 transition">
                      Manter MFA ativo
                    </button>
                  </form>
                )}
              </div>
            </div>

            <div className="border-t border-gray-800 pt-6 flex gap-3">
              <button
                onClick={signOut}
                className="nc-btn text-red-400 border-red-800/60 hover:bg-red-950/40"
              >
                Sair
              </button>
            </div>
          </div>

          <div className="space-y-6 min-w-0">
            <div>
              <h2 className="text-lg font-semibold text-white mb-4 flex items-center gap-1.5"><NavIcon name="bell" size={16} /> Configurações de notificação</h2>
              <NotificationSettings />
            </div>

            <div className="border-t border-gray-800 pt-6">
              <h2 className="text-lg font-semibold text-white mb-4 flex items-center gap-1.5"><NavIcon name="calendar" size={16} /> Calendários externos</h2>
              <CalendarSettings />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
