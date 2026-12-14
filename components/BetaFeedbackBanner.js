import { useEffect, useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';
import { DEFAULT_OFFICE_ID } from '../lib/officeContext';

const MAX_MESSAGE_LENGTH = 2000;
const MIN_MESSAGE_LENGTH = 10;

const FEEDBACK_TYPES = {
  sugestao: 'Sugestão de melhoria',
  erro: 'Relato de erro'
};

export default function BetaFeedbackBanner({ office, isMaster = false, role = null }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [feedbackType, setFeedbackType] = useState('sugestao');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [eligible, setEligible] = useState(false);

  const isMatrixOffice = office?.id === DEFAULT_OFFICE_ID || office?.name?.includes('Neves & Costa');
  // Suporte/feedback é restrito a admin e advogado (API retorna 403 p/ estagiário)
  const roleAllowed = role === 'admin' || role === 'advogado';

  useEffect(() => {
    let mounted = true;
    if (!office || isMaster || isMatrixOffice || !roleAllowed || office.plan !== 'basico') {
      setEligible(false);
      return undefined;
    }

    apiJson('/api/office/feedback')
      .then((data) => {
        if (mounted) setEligible(Boolean(data?.eligible));
      })
      .catch(() => {
        if (mounted) setEligible(false);
      });

    return () => { mounted = false; };
  }, [office?.id, office?.plan, isMaster, isMatrixOffice, roleAllowed]);

  if (!eligible) return null;

  const openModal = () => {
    setModalOpen(true);
    setSubmitted(false);
    setError('');
  };

  const closeModal = () => {
    if (submitting) return;
    setModalOpen(false);
    setSubmitted(false);
    setError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmedMessage = message.trim();

    if (trimmedMessage.length < MIN_MESSAGE_LENGTH) {
      setError(`Descreva a sugestão ou erro em pelo menos ${MIN_MESSAGE_LENGTH} caracteres.`);
      return;
    }
    if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
      setError(`A mensagem deve ter no máximo ${MAX_MESSAGE_LENGTH} caracteres.`);
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await apiJson('/api/office/feedback', {
        method: 'POST',
        body: JSON.stringify({ tipo: feedbackType, mensagem: trimmedMessage })
      });
      setSubmitted(true);
      setMessage('');
    } catch (err) {
      setError(err?.message || 'Não foi possível enviar agora. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="mx-2 sm:mx-3 mt-2 rounded-lg border border-white/[0.06] bg-neutral-900/80 px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-300">
              Fase de testes
            </span>
            <p className="text-[11px] sm:text-xs text-neutral-300 leading-snug">
              Você está usando o Plano Básico gratuitamente. Envie sugestões ou relate erros para garantir vantagens exclusivas ao migrar para um plano pago.
            </p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row shrink-0 gap-1.5">
          <button
            type="button"
            onClick={openModal}
            className="rounded-md border border-white/[0.10] bg-neutral-800 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/[0.10] focus:outline-none focus:ring-1 focus:ring-red-500"
          >
            Enviar Sugestão / Reportar Erro
          </button>
          <button
            type="button"
            onClick={() => { if (typeof window !== 'undefined') window.location.href = '/?tab=support'; }}
            className="rounded-md border border-white/[0.10] bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-300 transition hover:bg-white/[0.08] focus:outline-none focus:ring-1 focus:ring-red-500"
          >
            Ver histórico / respostas
          </button>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="beta-feedback-title">
          <div className="w-full max-w-md rounded-xl border border-white/[0.06] bg-neutral-950 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
              <div>
                <h2 id="beta-feedback-title" className="text-sm font-bold text-white">Enviar Sugestão / Reportar Erro</h2>
                <p className="mt-0.5 text-[11px] text-neutral-400">Sua mensagem vai direto para o Admin Master.</p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={submitting}
                className="rounded-md p-1.5 text-neutral-400 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
                aria-label="Fechar"
              >
                <NavIcon name="x" size={14} />
              </button>
            </div>

            {submitted ? (
              <div className="px-4 py-5">
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-neutral-100">
                  Mensagem enviada com sucesso. Obrigado por ajudar a melhorar o JusJNC.
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="rounded-md nc-btn-danger px-3 py-1.5 text-xs font-semibold transition"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3 px-4 py-4">
                <div>
                  <label htmlFor="beta-feedback-type" className="mb-1 block text-xs font-semibold text-neutral-300">
                    Tipo de mensagem
                  </label>
                  <select
                    id="beta-feedback-type"
                    value={feedbackType}
                    onChange={(event) => setFeedbackType(event.target.value)}
                    className="w-full rounded-md border border-white/[0.10] bg-neutral-900 px-3 py-2 text-sm text-neutral-100 focus:border-[var(--office-accent)] focus:outline-none"
                  >
                    <option value="sugestao">{FEEDBACK_TYPES.sugestao}</option>
                    <option value="erro">{FEEDBACK_TYPES.erro}</option>
                  </select>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label htmlFor="beta-feedback-message" className="text-xs font-semibold text-neutral-300">
                      Mensagem
                    </label>
                    <span className="text-[10px] text-neutral-500">
                      {message.length}/{MAX_MESSAGE_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id="beta-feedback-message"
                    required
                    rows={5}
                    maxLength={MAX_MESSAGE_LENGTH}
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    className="w-full resize-y rounded-md border border-white/[0.10] bg-neutral-900 px-3 py-2 text-sm leading-relaxed text-neutral-100 placeholder:text-neutral-500 focus:border-[var(--office-accent)] focus:outline-none"
                    placeholder="Descreva a melhoria desejada ou o erro encontrado. Se possível, informe a tela e o passo a passo."
                  />
                  <p className="mt-1 text-[10px] leading-snug text-neutral-500">
                    Não inclua senhas, dados bancários ou segredos processuais.
                  </p>
                </div>

                {error && (
                  <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                    {error}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={submitting}
                    className="rounded-md border border-white/[0.10] bg-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:bg-white/[0.08] disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-md nc-btn-danger px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? 'Enviando...' : 'Enviar mensagem'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

    </>
  );
}
