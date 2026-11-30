import { useEffect, useState } from 'react';
import Head from 'next/head';
import { supabase } from '../../lib/supabaseClient';

export default function ResetPassword() {
  const [status, setStatus] = useState('checking');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    async function verifyRecovery() {
      if (!supabase) {
        if (mounted) setStatus('invalid');
        return;
      }
      try {
        // getSession consumes the link; getUser verifies it with Supabase Auth.
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !session) throw new Error('Invalid session');
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user || user.id !== session.user.id) throw new Error('Invalid user');
        if (mounted) setStatus('ready');
      } catch {
        if (mounted) setStatus('invalid');
      }
    }
    verifyRecovery();
    return () => { mounted = false; };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (status !== 'ready') return;
    setError('');
    if (password.length < 12) {
      setError('Use pelo menos 12 caracteres.');
      return;
    }
    if (password !== confirmation) {
      setError('As senhas não coincidem.');
      return;
    }
    setStatus('saving');
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword('');
      setConfirmation('');
      setStatus('done');
      await supabase.auth.signOut().catch(() => {});
    } catch {
      setError('Não foi possível atualizar a senha. Solicite um novo link de recuperação.');
      setStatus('invalid');
    }
  }

  return (
    <>
      <Head><title>Recuperar senha | JusJNC</title></Head>
      <main className="min-h-screen bg-[#181A1B] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[#1B1D1E] border border-[#2A2D2F] rounded-2xl p-8">
          <h1 className="text-2xl font-bold mb-3">Definir nova senha</h1>
          {status === 'checking' && <p>Verificando link de recuperação...</p>}
          {status === 'invalid' && <p role="alert">{error || 'Link inválido ou expirado. Solicite um novo e-mail de recuperação.'}</p>}
          {status === 'done' && (
            <p role="status">Senha atualizada. <a className="underline text-amber-300" href="/?login=1">Voltar ao login</a></p>
          )}
          {(status === 'ready' || status === 'saving') && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-sm text-gray-300">Escolha uma senha exclusiva para esta conta.</p>
              <label className="block text-sm">
                Nova senha
                <input type="password" autoComplete="new-password" minLength={12} required
                  value={password} onChange={(event) => setPassword(event.target.value)}
                  className="mt-1 w-full rounded border border-gray-600 bg-[#181A1B] p-3 text-white" />
              </label>
              <label className="block text-sm">
                Confirme a nova senha
                <input type="password" autoComplete="new-password" minLength={12} required
                  value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
                  className="mt-1 w-full rounded border border-gray-600 bg-[#181A1B] p-3 text-white" />
              </label>
              {error && <p role="alert" className="text-red-300">{error}</p>}
              <button type="submit" disabled={status === 'saving'}
                className="w-full rounded bg-amber-400 px-4 py-3 font-semibold text-black disabled:opacity-50">
                {status === 'saving' ? 'Salvando...' : 'Atualizar senha'}
              </button>
            </form>
          )}
        </div>
      </main>
    </>
  );
}

ResetPassword.isRecoveryPage = true;
