import { useEffect, useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';

const MAX_MESSAGE_LENGTH = 2000;
const MIN_MESSAGE_LENGTH = 10;

function formatarData(d) {
  if (!d) return '';
  try { return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

// Modal de Mensagens/Suporte do escritório: histórico completo da conversa
// com o Admin Master + envio de novas mensagens. Ao abrir, marca as
// respostas do admin como lidas e atualiza o contador no componente pai.
export default function OfficeSupportModal({ open, onClose, onRead }) {
  const [mensagens, setMensagens] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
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
            if (mounted) onRead?.();
          } catch (e) { /* marcação de lida é best-effort */ }
        } else {
          onRead?.();
        }
      })
      .catch(() => {
        if (mounted) setError('Não foi possível carregar suas mensagens.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => { mounted = false; };
  }, [open]);

  if (!open) return null;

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
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="office-support-title">
      <div className="w-full max-w-lg rounded-xl border border-white/[0.06] bg-neutral-950 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
          <div>
            <h2 id="office-support-title" className="text-sm font-bold text-white">Mensagens / Suporte</h2>
            <p className="mt-0.5 text-[11px] text-neutral-400">Conversa direta entre seu escritório e o Admin Master.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-white/[0.08] hover:text-white"
            aria-label="Fechar"
          >
            <NavIcon name="x" size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-[160px]" data-testid="office-support-thread">
          {loading && <p className="text-center text-xs text-neutral-500 py-8">Carregando mensagens...</p>}
          {!loading && mensagens.length === 0 && (
            <p className="text-center text-xs text-neutral-500 py-8">Nenhuma mensagem ainda. Envie a primeira mensagem abaixo.</p>
          )}
          {mensagens.map((m) => {
            const fromOffice = m.remetente === 'escritorio';
            return (
              <div key={m.id} className={`flex ${fromOffice ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-xl px-3 py-2 border text-xs ${
                  fromOffice
                    ? 'bg-neutral-800/80 border-white/[0.10] text-neutral-100'
                    : 'bg-neutral-900 border-[var(--office-accent-border,rgba(255,230,0,0.25))] text-neutral-100'
                }`}>
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className={`text-[10px] font-bold uppercase tracking-wide ${fromOffice ? 'text-neutral-400' : 'text-[var(--office-accent)]'}`}>
                      {fromOffice ? 'Seu escritório' : 'Admin Master'}
                    </span>
                    <span className="text-[10px] text-neutral-500">{formatarData(m.criado_em)}</span>
                  </div>
                  {m.assunto && <p className="font-semibold text-[11px] mb-0.5 text-neutral-300">{m.assunto}</p>}
                  <p className="whitespace-pre-wrap leading-relaxed">{m.mensagem}</p>
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleSend} className="border-t border-white/[0.06] px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="office-support-message" className="text-xs font-semibold text-neutral-300">
              Nova mensagem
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
            <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={sending || !message.trim()}
              className="rounded-md nc-btn-accent px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <NavIcon name="send" size={13} /> {sending ? 'Enviando...' : 'Enviar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
