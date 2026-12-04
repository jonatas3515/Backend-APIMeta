import { useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { parseCaseFee } from '../lib/caseFeeHelper';
import { formatDateOnlyBR } from '../lib/dateOnly';

const brl = (value) => (Number(value) || 0).toLocaleString('pt-BR', {
  style: 'currency',
  currency: 'BRL'
});

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `fee-receipt:${crypto.randomUUID()}`;
  }
  return `fee-receipt:${Date.now()}:${Math.random().toString(36).slice(2)}`;
}

export default function CaseFeeReceiptModal({ caseItem, onClose, onReceipt }) {
  const fee = parseCaseFee(caseItem);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [receiptNote, setReceiptNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const estimatedValue = fee.fee_final_value != null
    ? fee.fee_final_value
    : (fee.awarded_value != null
      ? fee.awarded_value * (fee.fee_percentage / 100)
      : (Number(caseItem?.case_value) || 0) * (fee.fee_percentage / 100));

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await apiJson('/api/cases/fee-receipt', {
        method: 'POST',
        body: JSON.stringify({
          case_id: caseItem.id,
          expected_notes: caseItem.notes ?? null,
          expected_updated_at: caseItem.updated_at ?? null,
          idempotency_key: idempotencyKey,
          receipt_note: receiptNote.trim() || null
        })
      });
      if (!result || result.fee_paid !== true) {
        throw new Error('O servidor não confirmou o recebimento.');
      }
      if (onReceipt) onReceipt(result);
    } catch (err) {
      setError(err.message || 'Não foi possível registrar o recebimento.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="fee-receipt-title">
      <form onSubmit={handleSubmit} className="bg-[#1B1D1E] text-white border border-gray-800 w-full max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-r from-emerald-800 to-teal-900 p-4 sm:p-5 flex items-start justify-between gap-3">
          <div>
            <h3 id="fee-receipt-title" className="font-bold text-lg">Confirmar recebimento de honorários</h3>
            <p className="text-xs text-emerald-100 mt-1">
              {caseItem.title} {caseItem.process_number ? `(${caseItem.process_number})` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="min-w-11 min-h-11 rounded-lg text-emerald-100 hover:bg-white/10 hover:text-white">
            ✕
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 text-sm">
          {error && (
            <div className="p-3 rounded-lg border border-red-800/70 bg-red-950/60 text-red-200 text-xs" role="alert">
              {error}
            </div>
          )}

          <div className="rounded-xl border border-emerald-900/60 bg-emerald-950/30 p-3 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-gray-400">Valor previsto</span>
              <strong className="text-emerald-300 text-lg">{brl(estimatedValue)}</strong>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-gray-500">Vencimento financeiro</span>
              <span className="text-gray-200">{fee.fee_due_date ? formatDateOnlyBR(fee.fee_due_date) : 'Não informado'}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-gray-500">Status processual</span>
              <span className="text-gray-200">{caseItem.status || 'ativo'}</span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-gray-400">
            Esta ação registra somente o recebimento financeiro. <strong className="text-gray-200">Ela não encerra o caso</strong>, não altera prazos processuais e não cancela tarefas processuais; apenas o lembrete automático de cobrança é encerrado.
          </p>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-300">Observação do recebimento (opcional)</span>
            <textarea
              value={receiptNote}
              onChange={(event) => setReceiptNote(event.target.value)}
              maxLength={1000}
              rows={3}
              className="w-full rounded-lg border border-[#2A2D2F] bg-[#181A1B] px-3 py-2 text-sm text-white focus:border-emerald-600 focus:outline-none"
              placeholder="Ex.: recebido por transferência, recebimento parcial confirmado pela equipe..."
            />
          </label>

          <div className="flex flex-col-reverse sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-11 flex-1 rounded-lg border border-gray-700 px-4 py-2 text-sm font-medium text-gray-300 hover:bg-gray-800 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 flex-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Confirmando...' : 'Confirmar recebimento'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
