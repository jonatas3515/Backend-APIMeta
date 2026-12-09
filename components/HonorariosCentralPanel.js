import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { safeError } from '../lib/safeLogger';
import { getCaseFeeFinancials, parseCaseFee } from '../lib/caseFeeHelper';
import CaseFeeReceiptModal from './CaseFeeReceiptModal';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import { daysUntilDateOnly, formatDateOnlyBR } from '../lib/dateOnly';

const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function HonorariosCentralPanel() {
  const [eventos, setEventos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);
  const [receiptEvent, setReceiptEvent] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  useEffect(() => {
    let mounted = true;
    apiJson('/api/cases')
      .then((cases) => {
        if (!mounted) return;
        setEventos(
          (cases || [])
            .map((c) => {
              const fee = parseCaseFee(c);
              const valorCausa = Number(c.case_value) || 0;
              const financials = getCaseFeeFinancials(c);
              const honorarioEstimado = financials.contractual.open;

              return {
                id: c.id,
                caseItem: c,
                cliente: c.client_name || c.title,
                titulo: c.title,
                processo: c.process_number,
                status: c.status,
                data: financials.contractual.next_due_date,
                valorCausa,
                awardedValue: fee.awarded_value ?? fee.succumbency_awarded_value,
                feeType: fee.fee_type,
                feePercentage: fee.fee_percentage,
                feeBasis: fee.fee_basis,
                feePaid: financials.contractual.open <= 0,
                honorarioEstimado,
                installmentsCount: financials.contractual.installments_count,
                paidInstallmentsCount: financials.contractual.paid_installments_count,
                valor: honorarioEstimado
              };
            })
            .filter((item) => item.data && !item.feePaid)
            .filter((item) => item.valor > 0)
        );
      })
      .catch((err) => safeError('honorarios_load_error', err, { component: 'HonorariosCentralPanel' }))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, [refreshKey]);

  const grupos = useMemo(() => {
    const g = { hoje: [], prox7: [], vencidos: [] };
    eventos.forEach((e) => {
      const diff = daysUntilDateOnly(e.data);
      if (diff == null) return;
      if (diff < 0) g.vencidos.push(e);
      else if (diff === 0) g.hoje.push(e);
      else if (diff <= 7) g.prox7.push(e);
    });
    return g;
  }, [eventos]);

  const total = (arr) => arr.reduce((s, e) => s + e.valor, 0);
  const totalCausa = (arr) => arr.reduce((s, e) => s + (e.valorCausa || 0), 0);

  const marcarRecebido = async (evento) => {
    setReceiptEvent(evento);
  };

  const colunas = [
    {
      key: 'hoje',
      titulo: 'Hoje',
      icon: '📅',
      accent: 'text-emerald-400',
      badge: 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60',
      itens: grupos.hoje,
      vazio: 'Nenhum honorário para receber hoje.'
    },
    {
      key: 'prox7',
      titulo: 'Próximos 7 Dias',
      icon: '📅',
      accent: 'text-blue-400',
      badge: 'bg-blue-950/60 text-blue-300 border border-blue-800/60',
      itens: grupos.prox7,
      vazio: 'Nenhum honorário nos próximos 7 dias.'
    },
    {
      key: 'vencidos',
      titulo: 'Vencidos',
      icon: '❗',
      accent: 'text-red-400',
      badge: 'bg-red-950/60 text-red-300 border border-red-800/60',
      itens: grupos.vencidos,
      vazio: 'Nenhum honorário vencido.'
    }
  ];

  const totalGeral = total(eventos);

  return (
    <div className="min-h-full bg-nc-surface text-white p-4 md:p-6" data-testid="honorarios-central">
      {receiptEvent && (
        <CaseFeeReceiptModal
          caseItem={receiptEvent.caseItem}
          onClose={() => setReceiptEvent(null)}
          onReceipt={(updated) => {
            const updatedCase = { ...receiptEvent.caseItem, ...updated };
            const updatedFinancials = getCaseFeeFinancials(updatedCase);
            setEventos((prev) => {
              if (updatedFinancials.contractual.open <= 0) return prev.filter((e) => e.id !== receiptEvent.id);
              return prev.map((e) => (e.id === receiptEvent.id ? {
                ...e,
                caseItem: updatedCase,
                data: updatedFinancials.contractual.next_due_date,
                honorarioEstimado: updatedFinancials.contractual.open,
                valor: updatedFinancials.contractual.open,
                paidInstallmentsCount: updatedFinancials.contractual.paid_installments_count
              } : e));
            });
            setReceiptEvent(null);
            setMsg({ type: 'success', text: 'Recebimento confirmado. O caso não foi encerrado por esta ação.' });
          }}
        />
      )}
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <span>💰</span> Central de Honorários
          </h1>
          <p className="text-gray-500 text-xs mt-1">Gerencie e controle recebimentos contratuais e sucumbenciais do escritório</p>
        </div>

        {msg && (
          <div className={`p-3 rounded-lg text-sm border ${msg.type === 'error' ? 'bg-red-950/60 border-red-800/60 text-red-300' : 'bg-emerald-950/60 border-emerald-800/60 text-emerald-300'}`}>
            {msg.text}
          </div>
        )}

        {/* 3 Colunas com lista interna de cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {colunas.map((col) => (
            <div key={col.key} className="bg-[#1B1D1E] rounded-xl p-5 border border-gray-800 shadow-sm flex flex-col" data-testid={`honor-${col.key}`}>
              {/* Header da coluna */}
              <div className="mb-4 pb-3 border-b border-gray-800">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <span className={col.accent}>{col.icon}</span> {col.titulo}
                  </h2>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${col.badge}`}>
                    {col.itens.length} honorário(s)
                  </span>
                </div>
                <div className={`text-2xl font-bold ${col.accent}`}>{brl(total(col.itens))}</div>
              </div>

              {/* Lista de itens da coluna */}
              <div className="flex-1 space-y-3">
                {loading ? (
                  <p className="text-center py-6 text-xs text-gray-400">Carregando...</p>
                ) : col.itens.length === 0 ? (
                  <p className="text-center py-6 text-xs text-gray-400">{col.vazio}</p>
                ) : (
                  col.itens.map((item) => (
                    <div key={item.id} className="bg-[#181A1B] p-3.5 rounded-lg border border-gray-800 hover:border-nc-yellow shadow-2xs transition">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{item.cliente}</p>
                          <p className="text-xs text-gray-500 truncate">{item.titulo}</p>
                          {item.processo && (
                            <p className="text-[10px] font-mono text-gray-500 mt-0.5">Proc: {item.processo}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-gray-800 mt-2">
                        <div>
                          <p className="text-[10px] text-gray-500">Vencimento</p>
                          <p className="text-xs font-medium text-gray-300">
                            {formatDateOnlyBR(item.data)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] text-gray-500 font-medium">
                            Honorários ({item.feeType === 'fixo' ? 'Fixo' : `${item.feePercentage}%`})
                            {item.installmentsCount > 0 ? ` · ${item.paidInstallmentsCount}/${item.installmentsCount} parcelas` : ''}
                          </p>
                          <p className="text-sm font-bold text-emerald-400">{brl(item.honorarioEstimado)}</p>
                          <p className="text-[10px] text-gray-400">
                            {item.awardedValue ? `Conden.: ${brl(item.awardedValue)}` : `Causa: ${brl(item.valorCausa)}`}
                          </p>
                          <button
                            onClick={() => marcarRecebido(item)}
                            className="mt-1 min-h-11 px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition shadow-sm"
                          >
                            ✓ Recebido
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Resumo Geral */}
        <div className="bg-[#1B1D1E] rounded-xl p-5 border border-gray-800 shadow-sm">
          <h2 className="text-base font-bold text-white mb-4 flex items-center gap-2">
            <span>📊</span> Resumo Geral de Honorários
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
            <div className="p-3 bg-[#181A1B] rounded-lg border border-gray-800">
              <p className="text-xs text-gray-500 mb-1">Total a Receber</p>
              <p className="text-xl font-bold text-white">{brl(totalGeral)}</p>
              <p className="text-[10px] text-gray-400 mt-0.5">{eventos.length} pendência(s)</p>
            </div>
            <div className="p-3 bg-[#181A1B] rounded-lg border border-gray-800">
              <p className="text-xs text-gray-500 mb-1">Vencidos</p>
              <p className="text-xl font-bold text-red-400">{brl(total(grupos.vencidos))}</p>
              <p className="text-[10px] text-gray-400 mt-0.5">{grupos.vencidos.length} pendência(s)</p>
            </div>
            <div className="p-3 bg-[#181A1B] rounded-lg border border-gray-800">
              <p className="text-xs text-gray-500 mb-1">A Receber Hoje</p>
              <p className="text-xl font-bold text-emerald-400">{brl(total(grupos.hoje))}</p>
              <p className="text-[10px] text-gray-400 mt-0.5">{grupos.hoje.length} pendência(s)</p>
            </div>
            <div className="p-3 bg-[#181A1B] rounded-lg border border-gray-800">
              <p className="text-xs text-gray-500 mb-1">Próximos 7 Dias</p>
              <p className="text-xl font-bold text-blue-400">{brl(total(grupos.prox7))}</p>
              <p className="text-[10px] text-gray-400 mt-0.5">{grupos.prox7.length} pendência(s)</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
