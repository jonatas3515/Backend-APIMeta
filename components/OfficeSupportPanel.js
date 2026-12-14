import { useEffect, useRef, useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';

const MAX_MESSAGE_LENGTH = 2000;
const MIN_MESSAGE_LENGTH = 10;

function formatarData(d) {
  if (!d) return '';
  try { return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

// Tela dedicada de Suporte & Mensagens do escritório (?tab=support):
// histórico completo da conversa com o Admin Master + envio de novas
// mensagens. Ao abrir, marca as respostas do admin como lidas.
// Disponível apenas para roles admin/advogado (gate no index.js + API).
export default function OfficeSupportPanel() {
  const [mensagens, setMensagens] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const threadRef = useRef(null);

  const notifyRead = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nc:support-unread-refresh'));
    }
  };

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError('');

    apiJson('/api/office/messages')
      .then(async (data) => {
        if (!mounted) return;
        setMensagens(Array.isArray(data?.mensagens) ? data.mensagens : []);
        if (Number(data?.nao_lidas_admin) > 0) {
          try {
            await apiJson('/api/office/messages', { method: 'PATCH', body: JSON.stringify({}) });
          } catch (e) { /* marcação de lida é best-effort */ }
        }
        notifyRead();
      })
      .catch(() => {
        if (mounted) setError('Não foi possível carregar suas mensagens.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [mensagens.length, loading]);

  const handleSend = async (event) => {
    event.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < MIN_MESSAGE_LENGTH) {
      setError(`A mensagem deve ter pelo menos ${MIN_MESSAGE_LENGTH} caracteres.`);
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setError(`A mensagem deve ter no máximo ${MAX_MESSAGE_LENGTH} caracteres.`);
      return;
    }

    setSending(true);
    setError('');
    try {
      const res = await apiJson('/api/office/messages', {
        method: 'POST',
        body: JSON.stringify({ mensagem: trimmed })
      });
      if (res?.mensagem) setMensagens((prev) => [...prev, res.mensagem]);
      setMessage('');
    } catch (err) {
      setError(err?.message || 'Não foi possível enviar agora. Tente novamente.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 flex flex-col" data-testid="office-support-panel">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-white">Suporte &amp; Mensagens</h1>
        <p className="text-xs md:text-sm text-neutral-400 mt-1">
          Canal direto entre o seu escritório e o Admin Master da plataforma.
        </p>
      </div>

      <div
        ref={threadRef}
        className="flex-1 min-h-[280px] max-h-[52vh] overflow-y-auto rounded-xl border border-white/[0.06] bg-[#1B1D1E] p-4 sm:p-6 space-y-3"
        data-testid="office-support-thread"
      >
        {loading && <p className="text-center text-xs text-neutral-500 py-10">Carregando mensagens...</p>}
        {!loading && mensagens.length === 0 && (
          <div className="text-center py-10 space-y-2">
            <NavIcon name="chat" size={22} className="mx-auto text-neutral-500" />
            <p className="text-xs text-neutral-500">Nenhuma mensagem ainda. Envie a primeira mensagem abaixo.</p>
          </div>
        )}
        {mensagens.map((m) => {
          const fromOffice = m.remetente === 'escritorio';
          return (
            <div key={m.id} className={`flex ${fromOffice ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] sm:max-w-[75%] rounded-xl px-3.5 py-2.5 border text-xs ${
                fromOffice
                  ? 'bg-neutral-800 border-white/[0.10] text-neutral-100'
                  : 'bg-neutral-900 border-[var(--office-accent-border,rgba(255,230,0,0.25))] text-neutral-100'
              }`}>
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className={`text-[10px] font-bold uppercase tracking-wide ${fromOffice ? 'text-neutral-400' : 'text-[var(--office-accent)]'}`}>
                    {fromOffice ? (m.sender_name || 'Seu escritório') : (m.sender_name ? `Admin Master — ${m.sender_name}` : 'Admin Master')}
                  </span>
                  {fromOffice && m.sender_email && (
                    <span className="text-[10px] text-neutral-500">{m.sender_email}</span>
                  )}
                  <span className="text-[10px] text-neutral-500">{formatarData(m.criado_em)}</span>
                </div>
                {m.assunto && <p className="font-semibold text-[11px] mb-0.5 text-neutral-300">{m.assunto}</p>}
                <p className="whitespace-pre-wrap leading-relaxed">{m.mensagem}</p>
              </div>
            </div>
          );
        })}
      </div>

      <form onSubmit={handleSend} className="mt-4 rounded-xl border border-white/[0.06] bg-[#1B1D1E] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="office-support-message" className="text-xs font-semibold text-neutral-300">
            Nova mensagem para o suporte
          </label>
          <span className="text-[10px] text-neutral-500">{message.length}/{MAX_MESSAGE_LENGTH}</span>
        </div>
        <textarea
          id="office-support-message"
          rows={3}
          maxLength={MAX_MESSAGE_LENGTH}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="w-full resize-y rounded-md border border-white/[0.10] bg-neutral-900 px-3 py-2 text-sm leading-relaxed text-neutral-100 placeholder:text-neutral-500 focus:border-[var(--office-accent)] focus:outline-none"
          placeholder="Escreva sua mensagem para o suporte..."
          data-testid="office-support-input"
        />
        {error && (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert">
            {error}
          </div>
        )}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={sending || !message.trim()}
            className="rounded-md nc-btn-accent px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 inline-flex items-center gap-1.5"
            data-testid="office-support-send"
          >
            <NavIcon name="send" size={13} /> {sending ? 'Enviando...' : 'Enviar mensagem'}
          </button>
        </div>
      </form>
    </div>
  );
}
