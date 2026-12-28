import { useEffect, useRef, useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';
import {
  isImageAttachment,
  formatFileSize,
  ALLOWED_EXTENSIONS,
  MAX_ATTACHMENT_SIZE,
  MAX_ATTACHMENTS_PER_MESSAGE
} from '../lib/supportFiles';

const MAX_MESSAGE_LENGTH = 2000;
const MIN_MESSAGE_LENGTH = 10;
const ACCEPT_ATTR = ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',');

function formatarData(d) {
  if (!d) return '';
  try { return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

function AttachmentList({ anexos }) {
  const list = Array.isArray(anexos) ? anexos : [];
  if (!list.length) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {list.map((a, i) => isImageAttachment(a) && a.url ? (
        <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={a.url}
            alt={a.name}
            className="max-w-[220px] max-h-40 rounded-lg border border-white/[0.12] object-cover hover:opacity-90 transition"
          />
        </a>
      ) : (
        <a
          key={i}
          href={a.url || '#'}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-lg border border-white/[0.10] bg-black/20 px-2.5 py-1.5 hover:bg-black/30 transition max-w-[240px]"
          title={a.name}
        >
          <NavIcon name="file" size={14} className="shrink-0 text-neutral-400" />
          <span className="truncate text-[11px] text-neutral-200">{a.name}</span>
          <span className="shrink-0 text-[10px] text-neutral-500">{formatFileSize(a.size)}</span>
        </a>
      ))}
    </div>
  );
}

// Tela dedicada de Suporte & Mensagens do escritório (?tab=support):
// histórico completo da conversa com o Admin Master + envio de novas
// mensagens com anexos. Ao abrir, marca as respostas do admin como lidas.
// Disponível apenas para roles admin/advogado (gate no index.js + API).
export default function OfficeSupportPanel() {
  const [mensagens, setMensagens] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const threadRef = useRef(null);
  const fileInputRef = useRef(null);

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

  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setError('');
    setFiles((prev) => {
      const merged = [...prev];
      for (const f of incoming) {
        if (merged.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
          setError(`Máximo de ${MAX_ATTACHMENTS_PER_MESSAGE} anexos por mensagem.`);
          break;
        }
        const ext = String(f.name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
        if (!ALLOWED_EXTENSIONS.includes(ext)) {
          setError(`Tipo de arquivo não permitido: ${f.name}`);
          continue;
        }
        if (f.size > MAX_ATTACHMENT_SIZE) {
          setError(`${f.name} excede o limite de 15 MB.`);
          continue;
        }
        merged.push(f);
      }
      return merged;
    });
  };

  const uploadAttachments = async () => {
    const metas = [];
    for (const f of files) {
      const prep = await apiJson('/api/support/attachment-url', {
        method: 'POST',
        body: JSON.stringify({ fileName: f.name, fileType: f.type, fileSize: f.size })
      });
      const up = await fetch(prep.signedUrl, {
        method: 'PUT',
        body: f,
        headers: { 'Content-Type': f.type || 'application/octet-stream' }
      });
      if (!up.ok) throw new Error(`Falha no upload de ${f.name}`);
      metas.push({ name: prep.name, path: prep.path, type: prep.type, size: prep.size || f.size });
    }
    return metas;
  };

  const handleSend = async (event) => {
    event?.preventDefault?.();
    const trimmed = message.trim();
    if (!files.length && trimmed.length < MIN_MESSAGE_LENGTH) {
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
      const anexos = files.length ? await uploadAttachments() : [];
      const res = await apiJson('/api/office/messages', {
        method: 'POST',
        body: JSON.stringify({ mensagem: trimmed, anexos })
      });
      if (res?.mensagem) setMensagens((prev) => [...prev, res.mensagem]);
      setMessage('');
      setFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setError(err?.message || 'Não foi possível enviar agora. Tente novamente.');
    } finally {
      setSending(false);
    }
  };

  const canSend = !sending && (message.trim().length > 0 || files.length > 0);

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
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer?.files); }}
        className={`flex-1 min-h-[280px] max-h-[52vh] overflow-y-auto rounded-xl border bg-[#1B1D1E] p-4 sm:p-6 space-y-3 transition ${
          dragOver ? 'border-[var(--office-accent)] border-dashed' : 'border-white/[0.06]'
        }`}
        data-testid="office-support-thread"
      >
        {dragOver && (
          <div className="text-center py-6 text-xs text-[var(--office-accent)] font-semibold">
            Solte os arquivos para anexar à mensagem
          </div>
        )}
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
                {m.mensagem && <p className="whitespace-pre-wrap leading-relaxed">{m.mensagem}</p>}
                <AttachmentList anexos={m.anexos} />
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

        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((f, i) => (
              <span key={i} className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-neutral-900 px-2.5 py-1 text-[11px] text-neutral-300 max-w-[220px]">
                <NavIcon name="file" size={11} className="shrink-0 text-neutral-500" />
                <span className="truncate">{f.name}</span>
                <span className="shrink-0 text-neutral-500">{formatFileSize(f.size)}</span>
                <button type="button" onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))} className="shrink-0 text-neutral-500 hover:text-red-300 transition" aria-label={`Remover ${f.name}`}>
                  <NavIcon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPT_ATTR}
            className="hidden"
            onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
            data-testid="office-support-file-input"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="shrink-0 rounded-md border border-white/[0.10] bg-neutral-900 p-2 text-neutral-400 hover:text-neutral-200 hover:border-white/[0.2] transition"
            title="Anexar arquivos (imagens, PDF, Word, PowerPoint, texto)"
            aria-label="Anexar arquivos"
            data-testid="office-support-attach"
          >
            <NavIcon name="paperclip" size={15} />
          </button>
          <textarea
            id="office-support-message"
            rows={3}
            maxLength={MAX_MESSAGE_LENGTH}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (canSend) handleSend();
              }
            }}
            className="w-full resize-y rounded-md border border-white/[0.10] bg-neutral-900 px-3 py-2 text-sm leading-relaxed text-neutral-100 placeholder:text-neutral-500 focus:border-[var(--office-accent)] focus:outline-none"
            placeholder="Escreva sua mensagem para o suporte... (Enter envia, Shift+Enter quebra linha)"
            data-testid="office-support-input"
          />
        </div>
        {error && (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert">
            {error}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] text-neutral-600">
            Anexos: imagens, PDF, Word, PowerPoint, Excel e texto — até 15 MB cada.
          </p>
          <button
            type="submit"
            disabled={!canSend}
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
