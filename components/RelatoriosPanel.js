import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { supabase } from '../lib/supabaseClient';
import { safeError } from '../lib/safeLogger';
import ProcessAnalyticsPanel from './ProcessAnalyticsPanel';
import CaseFinalizeModal from './CaseFinalizeModal';
import { parseCaseFee, serializeFeeIntoNotes } from '../lib/caseFeeHelper';

const brl = (v) => {
  const num = Number(v) || 0;
  return num.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

export default function RelatoriosPanel() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [cases, setCases] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [financeiroSearch, setFinanceiroSearch] = useState('');
  const [financeiroStatusFilter, setFinanceiroStatusFilter] = useState('todos'); // 'todos' | 'ativos' | 'vencidos' | 'prox7' | 'encerrados'
  const [finalizeCase, setFinalizeCase] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);
  const [markingId, setMarkingId] = useState(null);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const [casesR, metricsR, convsR] = await Promise.allSettled([
          apiJson('/api/cases'),
          apiJson('/api/cases/metrics'),
          apiJson('/api/conversations')
        ]);
        if (!mounted) return;
        let loadedCases = [];
        if (casesR.status === 'fulfilled' && Array.isArray(casesR.value)) {
          loadedCases = casesR.value;
        }
        setCases(loadedCases);
        if (metricsR.status === 'fulfilled' && metricsR.value && typeof metricsR.value === 'object') setMetrics(metricsR.value);
        if (convsR.status === 'fulfilled' && Array.isArray(convsR.value)) setConversations(convsR.value);
      } catch (err) {
        safeError('relatorios_load_error', err, { component: 'RelatoriosPanel' });
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadData();
    return () => { mounted = false; };
  }, []);

  const abas = [
    { id: 'dashboard', nome: 'Dashboard', icon: '📊', desc: 'Visão geral em gráficos' },
    { id: 'processos', nome: 'Processos', icon: '📁', desc: 'Por tribunal, área e status' },
    { id: 'financeiro', nome: 'Financeiro', icon: '💰', desc: 'Honorários e patrimônio' },
    { id: 'performance', nome: 'Performance', icon: '⚡', desc: 'KPIs e produtividade' }
  ];

  // Processos agrupados por tribunal
  const porTribunal = useMemo(() => {
    const map = {};
    cases.forEach((c) => {
      const t = c.court || 'Outros';
      map[t] = (map[t] || 0) + 1;
    });
    return map;
  }, [cases]);

  // Processos agrupados por area
  const porArea = useMemo(() => {
    const map = {};
    cases.forEach((c) => {
      const a = c.legal_area || 'Geral';
      map[a] = (map[a] || 0) + 1;
    });
    return map;
  }, [cases]);

  // Processos agrupados por status
  const porStatus = useMemo(() => {
    const map = {};
    cases.forEach((c) => {
      const s = c.status || 'ativo';
      map[s] = (map[s] || 0) + 1;
    });
    return map;
  }, [cases]);

  const totalPatrimonio = useMemo(() => {
    return cases.reduce((acc, c) => acc + (Number(c.case_value) || 0), 0);
  }, [cases]);

  const totalDeadlines = useMemo(() => cases.filter((c) => c.deadline_date).length, [cases]);
  const overdueDeadlines = useMemo(() => cases.filter(
    (c) => c.deadline_date && new Date(c.deadline_date) < new Date() && c.status !== 'encerrado'
  ).length, [cases]);
  const deadlineEfficiency = useMemo(() => {
    if (totalDeadlines === 0) return 0;
    return Math.max(0, Math.round(((totalDeadlines - overdueDeadlines) / totalDeadlines) * 100));
  }, [totalDeadlines, overdueDeadlines]);

  const totalConversations = useMemo(() => conversations.length, [conversations]);
  const activeConversations = useMemo(() => conversations.filter(
    (c) => c.status !== 'closed' && c.client_status !== 'inativo'
  ).length, [conversations]);
  const whatsappCoverage = useMemo(() => {
    if (totalConversations === 0) return 0;
    return Math.max(0, Math.round((activeConversations / totalConversations) * 100));
  }, [totalConversations, activeConversations]);

  const totalHonorariosAtivos = useMemo(() => {
    return cases
      .filter((c) => c.status !== 'encerrado' && c.status !== 'arquivado')
      .reduce((acc, c) => {
        const fee = parseCaseFee(c);
        if (fee.fee_paid) return acc;
        let val = fee.fee_final_value != null ? fee.fee_final_value : (Number(c.case_value) || 0) * (fee.fee_percentage / 100);
        if (fee.fee_has_entry && fee.fee_entry_paid && fee.fee_entry_value) {
          val = Math.max(0, val - Number(fee.fee_entry_value));
        }
        return acc + (Number(val) || 0);
      }, 0);
  }, [cases]);

  const totalHonorariosEncerrados = useMemo(() => {
    return cases.reduce((acc, c) => {
      const fee = parseCaseFee(c);
      const isClosed = c.status === 'encerrado' || c.status === 'arquivado';
      const val = fee.fee_final_value != null ? fee.fee_final_value : (Number(c.case_value) || 0) * (fee.fee_percentage / 100);

      if (isClosed || fee.fee_paid) {
        return acc + (Number(val) || 0);
      }
      if (fee.fee_has_entry && fee.fee_entry_paid && fee.fee_entry_value) {
        return acc + (Number(fee.fee_entry_value) || 0);
      }
      return acc;
    }, 0);
  }, [cases]);

  // Contadores de prazos e vencimentos trazidos da Central de Honorários
  const urgencias = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today.getTime() + 86400000);
    const next7 = new Date(today.getTime() + 7 * 86400000);

    let vencidos = 0;
    let vencidosTotal = 0;
    let hoje = 0;
    let hojeTotal = 0;
    let prox7 = 0;
    let prox7Total = 0;

    cases.forEach((c) => {
      const isClosed = c.status === 'encerrado' || c.status === 'arquivado';
      if (isClosed) return;
      const fee = parseCaseFee(c);
      if (fee.fee_paid) return;
      const valorCausa = Number(c.case_value) || 0;
      const honorario = fee.fee_final_value != null
        ? fee.fee_final_value
        : (fee.awarded_value != null ? fee.awarded_value * (fee.fee_percentage / 100) : valorCausa * (fee.fee_percentage / 100));

      if (honorario <= 0 || !c.deadline_date) return;
      const dt = new Date(c.deadline_date);

      if (dt < today) {
        vencidos++;
        vencidosTotal += honorario;
      } else if (dt < tomorrow) {
        hoje++;
        hojeTotal += honorario;
      } else if (dt <= next7) {
        prox7++;
        prox7Total += honorario;
      }
    });

    return { vencidos, vencidosTotal, hoje, hojeTotal, prox7, prox7Total };
  }, [cases]);

  // Ação rápida: marcar honorários como recebidos e liquidar o processo
  const handleMarcarRecebido = async (caseItem) => {
    if (markingId) return;
    setMarkingId(caseItem.id);
    try {
      // Se houver tarefas abertas vinculadas, abre o modal para revisão individual obrigatória
      const { data: openTasks, error: tErr } = await supabase
        .from('tasks')
        .select('id')
        .eq('case_id', caseItem.id)
        .in('status', ['pendente', 'em_andamento'])
        .limit(1);
      // Issue 1: query failure must block finalize — never treated as "no tasks"
      if (tErr) {
        setActionMsg({
          type: 'error',
          text: 'Não foi possível verificar as tarefas abertas. O encerramento foi bloqueado. Tente novamente.'
        });
        setTimeout(() => setActionMsg(null), 5000);
        return;
      }
      if (openTasks && openTasks.length > 0) {
        setFinalizeCase(caseItem);
        return;
      }

      const nowIso = new Date().toISOString();
      const currentFee = parseCaseFee(caseItem);
      const updatedNotes = serializeFeeIntoNotes(caseItem.notes || '', { ...currentFee, fee_paid: true });

      const { data, error } = await supabase
        .from('cases')
        .update({
          status: 'encerrado',
          procedural_step: 'encerrado',
          deadline_date: null,
          deadline_type: null,
          notes: updatedNotes,
          updated_at: nowIso
        })
        .eq('id', caseItem.id)
        .select('id, status, notes, updated_at')
        .maybeSingle();

      if (error || !data || data.status !== 'encerrado') {
        throw new Error(error?.message || 'A liquidação não foi confirmada pelo servidor.');
      }

      setCases((prev) =>
        prev.map((c) => (c.id === caseItem.id ? { ...c, ...data } : c))
      );

      setActionMsg({
        type: 'success',
        text: `✓ Honorários do caso "${caseItem.title}" marcados como recebidos! Processo liquidado e movido para concluídos.`
      });
      setTimeout(() => setActionMsg(null), 4000);
    } catch (err) {
      safeError('marcar_recebido_error', err, { component: 'RelatoriosPanel' });
      setActionMsg({
        type: 'error',
        text: 'Erro ao registrar recebimento de honorários. Tente novamente.'
      });
      setTimeout(() => setActionMsg(null), 4000);
    } finally {
      setMarkingId(null);
    }
  };

  return (
    <div className="w-full h-full overflow-y-auto bg-[#181A1B] text-gray-100 p-4 md:p-6" data-testid="relatorios-panel">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <span>📈</span> Relatórios e Análises
          </h1>
          <p className="text-gray-500 text-xs mt-1">
            Métricas analíticas consolidadas, relatórios processuais, fluxo financeiro e performance do escritório
          </p>
        </div>

        {/* Seletor de 4 Sub-abas */}
        <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-2 shadow-lg">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {abas.map((aba) => (
              <button
                key={aba.id}
                onClick={() => setActiveTab(aba.id)}
                className={`p-3 rounded-lg transition text-left flex items-center gap-3 ${
                  activeTab === aba.id
                    ? 'bg-nc-yellow text-nc-black shadow-sm font-bold'
                    : 'text-gray-400 hover:text-white hover:bg-gray-800/80'
                }`}
              >
                <span className="text-2xl">{aba.icon}</span>
                <div>
                  <div className="text-sm font-semibold">{aba.nome}</div>
                  <div className={`text-[10px] ${activeTab === aba.id ? 'text-black/80' : 'text-gray-500'}`}>
                    {aba.desc}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* 1. Sub-aba Dashboard */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <section className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
              <h2 className="text-base font-bold text-white mb-4 flex items-center gap-2">
                <span>📊</span> Distribuição Processual
              </h2>
              <ProcessAnalyticsPanel />
            </section>
          </div>
        )}

        {/* 2. Sub-aba Processos */}
        {activeTab === 'processos' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Por Tribunal */}
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
                <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                  <span>🏛️</span> Por Tribunal
                </h3>
                <ul className="space-y-2 text-xs">
                  {Object.entries(porTribunal).map(([t, count]) => (
                    <li key={t} className="flex justify-between items-center p-2 rounded bg-[#1E2022] border border-gray-800">
                      <span className="font-medium text-gray-200">{t}</span>
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-bold">{count}</span>
                    </li>
                  ))}
                  {Object.keys(porTribunal).length === 0 && <p className="text-gray-400">Nenhum dado.</p>}
                </ul>
              </div>

              {/* Por Área Jurídica */}
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
                <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                  <span>⚖️</span> Por Área Jurídica
                </h3>
                <ul className="space-y-2 text-xs">
                  {Object.entries(porArea).map(([a, count]) => (
                    <li key={a} className="flex justify-between items-center p-2 rounded bg-[#1E2022] border border-gray-800">
                      <span className="font-medium text-gray-200">{a}</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-green-400 font-black border border-emerald-200 font-bold">{count}</span>
                    </li>
                  ))}
                  {Object.keys(porArea).length === 0 && <p className="text-gray-400">Nenhum dado.</p>}
                </ul>
              </div>

              {/* Por Status */}
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
                <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                  <span>📌</span> Por Status
                </h3>
                <ul className="space-y-2 text-xs">
                  {Object.entries(porStatus).map(([s, count]) => (
                    <li key={s} className="flex justify-between items-center p-2 rounded bg-[#1E2022] border border-gray-800">
                      <span className="font-medium text-gray-200 capitalize">{s.replace('_', ' ')}</span>
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-yellow-400 font-bold border border-amber-200 font-bold">{count}</span>
                    </li>
                  ))}
                  {Object.keys(porStatus).length === 0 && <p className="text-gray-400">Nenhum dado.</p>}
                </ul>
              </div>
            </div>

            {/* Tabela de Processos */}
            <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg overflow-x-auto">
              <h3 className="font-bold text-sm text-white mb-3">Tabela Geral de Casos & Processos ({cases.length})</h3>
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-gray-800 text-gray-500">
                    <th className="py-2 px-3">Título / Caso</th>
                    <th className="py-2 px-3">Cliente</th>
                    <th className="py-2 px-3">Tribunal</th>
                    <th className="py-2 px-3">Área</th>
                    <th className="py-2 px-3">Fase</th>
                    <th className="py-2 px-3">Valor</th>
                    <th className="py-2 px-3">Prazo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800">
                  {cases.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-800/40 transition-colors">
                      <td className="py-2.5 px-3 font-semibold text-white">{c.title}</td>
                      <td className="py-2.5 px-3 text-gray-400">{c.client_name || '-'}</td>
                      <td className="py-2.5 px-3 text-indigo-700 font-bold">{c.court || '-'}</td>
                      <td className="py-2.5 px-3 text-gray-400">{c.legal_area || '-'}</td>
                      <td className="py-2.5 px-3 text-gray-500">{c.procedural_step || '-'}</td>
                      <td className="py-2.5 px-3 text-green-400 font-black font-bold">{c.case_value ? brl(Number(c.case_value)) : '-'}</td>
                      <td className="py-2.5 px-3 text-gray-500">{c.deadline_date ? new Date(c.deadline_date).toLocaleDateString('pt-BR') : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 3. Sub-aba Financeiro */}
        {activeTab === 'financeiro' && (
          <div className="space-y-6">
            {/* Mensagem de Feedback de Ação */}
            {actionMsg && (
              <div
                className={`p-3.5 rounded-xl text-sm font-medium border shadow-xs ${
                  actionMsg.type === 'error'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : 'bg-emerald-50 border-emerald-200 text-green-400 font-black'
                }`}
              >
                {actionMsg.text}
              </div>
            )}

            {/* Métricas Principais Consolidadas */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-[#1E2022] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
                <p className="text-xs text-gray-500 mb-1">Volume da Causa (Patrimônio Total)</p>
                <p className="text-xl md:text-2xl font-bold text-white">{brl(totalPatrimonio)}</p>
                <p className="text-[10px] text-gray-400 mt-1">{cases.length} processos no acervo</p>
              </div>
              <div className="bg-[#1E2022] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
                <p className="text-xs text-gray-500 mb-1">Honorários Estimados Ativos</p>
                <p className="text-xl md:text-2xl font-bold text-yellow-400 font-bold">{brl(totalHonorariosAtivos)}</p>
                <p className="text-[10px] text-gray-400 mt-1">Conforme % e base configurada</p>
              </div>
              <div className="bg-[#1E2022] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
                <p className="text-xs text-gray-500 mb-1">Honorários Recebidos / Liquidados</p>
                <p className="text-xl md:text-2xl font-bold text-green-400 font-black">{brl(totalHonorariosEncerrados)}</p>
                <p className="text-[10px] text-gray-400 mt-1">Processos concluídos e liquidados</p>
              </div>
            </div>

            {/* Painel de Alertas de Prazos e Previsão (Central de Honorários Unificada) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div
                onClick={() => setFinanceiroStatusFilter(financeiroStatusFilter === 'vencidos' ? 'todos' : 'vencidos')}
                className={`p-4 rounded-xl border cursor-pointer transition ${
                  financeiroStatusFilter === 'vencidos'
                    ? 'bg-red-950/50 border-red-500/80 ring-2 ring-red-500/40'
                    : 'bg-[#1B1D1E] border-gray-800 hover:border-red-300 shadow-xs'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-red-400 flex items-center gap-1.5">
                    <span>❗</span> Honorários c/ Prazos Vencidos
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-red-950/60 text-red-300 border border-red-800/60">
                    {urgencias.vencidos} pendência(s)
                  </span>
                </div>
                <p className="text-xl font-bold text-red-400 mt-1">{brl(urgencias.vencidosTotal)}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  {financeiroStatusFilter === 'vencidos' ? '✓ Filtro ativo (clique para limpar)' : 'Clique para filtrar apenas processos com prazos vencidos'}
                </p>
              </div>

              <div
                onClick={() => setFinanceiroStatusFilter(financeiroStatusFilter === 'prox7' ? 'todos' : 'prox7')}
                className={`p-4 rounded-xl border cursor-pointer transition ${
                  financeiroStatusFilter === 'prox7'
                    ? 'bg-blue-950/50 border-blue-500/80 ring-2 ring-blue-500/40'
                    : 'bg-[#1B1D1E] border-gray-800 hover:border-blue-300 shadow-xs'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-400 flex items-center gap-1.5">
                    <span>📅</span> Previsão / Vencendo nos Próximos 7 Dias
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-blue-950/60 text-blue-300 border border-blue-800/60">
                    {urgencias.hoje + urgencias.prox7} processo(s)
                  </span>
                </div>
                <p className="text-xl font-bold text-blue-400 mt-1">{brl(urgencias.hojeTotal + urgencias.prox7Total)}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  {financeiroStatusFilter === 'prox7' ? '✓ Filtro ativo (clique para limpar)' : 'Clique para filtrar processos com vencimento nos próximos 7 dias'}
                </p>
              </div>
            </div>

            <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-gray-800">
                <div>
                  <h3 className="font-bold text-sm text-white flex items-center gap-2">
                    <span>📑</span> Extrato de Honorários e Valores da Causa
                  </h3>
                  <p className="text-xs text-gray-500">
                    Acompanhamento financeiro por processo (ativos no topo, processos encerrados ao final em tom cinza)
                  </p>
                </div>

                {/* Filtros de Busca e Status */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={financeiroSearch}
                    onChange={(e) => setFinanceiroSearch(e.target.value)}
                    placeholder="Buscar por processo, cliente..."
                    className="px-3 py-1.5 text-xs bg-[#181A1B] border border-[#2A2D2F] rounded-lg text-white focus:outline-none focus:border-nc-yellow focus:ring-1 focus:ring-nc-yellow min-w-[200px]"
                  />
                  <select
                    value={financeiroStatusFilter}
                    onChange={(e) => setFinanceiroStatusFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs bg-[#181A1B] border border-[#2A2D2F] rounded-lg text-white focus:outline-none focus:border-nc-yellow focus:ring-1 focus:ring-nc-yellow"
                  >
                    <option value="todos">Todos os Processos</option>
                    <option value="ativos">⚡ Apenas Ativos (Em andamento)</option>
                    <option value="vencidos">❗ Prazos Vencidos ({urgencias.vencidos})</option>
                    <option value="prox7">📅 Próximos 7 Dias ({urgencias.hoje + urgencias.prox7})</option>
                    <option value="encerrados">📁 Apenas Encerrados / Liquidados</option>
                  </select>
                </div>
              </div>

              {/* Lista Ordenada de Processos */}
              {(() => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const next7 = new Date(today.getTime() + 7 * 86400000);

                const financeiroCases = cases
                  .filter((c) => Number(c.case_value) > 0 || parseCaseFee(c).fee_final_value > 0 || parseCaseFee(c).awarded_value > 0)
                  .filter((c) => {
                    const isClosed = c.status === 'encerrado' || c.status === 'arquivado';
                    if (financeiroStatusFilter === 'ativos' && isClosed) return false;
                    if (financeiroStatusFilter === 'encerrados' && !isClosed) return false;
                    if (financeiroStatusFilter === 'vencidos') {
                      if (isClosed || !c.deadline_date) return false;
                      if (new Date(c.deadline_date) >= today) return false;
                    }
                    if (financeiroStatusFilter === 'prox7') {
                      if (isClosed || !c.deadline_date) return false;
                      const dt = new Date(c.deadline_date);
                      if (dt < today || dt > next7) return false;
                    }

                    if (financeiroSearch.trim()) {
                      const q = financeiroSearch.toLowerCase();
                      const matchTitle = (c.title || '').toLowerCase().includes(q);
                      const matchClient = (c.client_name || '').toLowerCase().includes(q);
                      const matchProc = (c.process_number || '').toLowerCase().includes(q);
                      const matchCourt = (c.court || '').toLowerCase().includes(q);
                      const matchDistrict = (c.judicial_district || '').toLowerCase().includes(q);
                      if (!matchTitle && !matchClient && !matchProc && !matchCourt && !matchDistrict) return false;
                    }

                    return true;
                  })
                  .sort((a, b) => {
                    const aClosed = a.status === 'encerrado' || a.status === 'arquivado';
                    const bClosed = b.status === 'encerrado' || b.status === 'arquivado';
                    // Processos ativos vêm PRIMEIRO; processos encerrados ficam POR ÚLTIMO
                    if (aClosed && !bClosed) return 1;
                    if (!aClosed && bClosed) return -1;
                    return 0;
                  });

                if (financeiroCases.length === 0) {
                  return (
                    <div className="p-8 text-center bg-[#181A1B] border border-dashed border-gray-800 rounded-xl text-xs text-gray-500">
                      Nenhum processo financeiro encontrado com os filtros atuais.
                    </div>
                  );
                }

                return (
                  <div className="space-y-2.5">
                    {financeiroCases.map((c) => {
                      const valorCausa = Number(c.case_value) || 0;
                      const fee = parseCaseFee(c);
                      const honorario = fee.fee_final_value != null ? fee.fee_final_value : (valorCausa * (fee.fee_percentage / 100));
                      const isClosed = c.status === 'encerrado' || c.status === 'arquivado';
                      const isOverdue = c.deadline_date && !isClosed && new Date(c.deadline_date) < today;

                      return (
                        <div
                          key={c.id}
                          className={`p-3.5 rounded-xl border transition-all ${
                            isClosed
                              ? 'bg-[#181A1B] border-[#2A2D2F] text-gray-500 opacity-80 hover:opacity-100'
                              : 'bg-[#1B1D1E] border-gray-800 shadow-xs hover:border-amber-400'
                          } flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
                        >
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className={`text-sm font-semibold ${isClosed ? 'text-gray-400 line-through' : 'text-white'}`}>
                                {c.title}
                              </p>
                              {isClosed && (
                                <span className="text-[10px] px-2 py-0.5 rounded bg-[#2A2D2F] text-gray-300 font-bold border border-[#2A2D2F]">
                                  📁 Encerrado
                                </span>
                              )}
                              {c.deadline_date && !isClosed && (
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded font-medium border ${
                                    isOverdue
                                      ? 'bg-red-950/60 text-red-300 border-red-800/60 font-bold'
                                      : 'bg-blue-950/60 text-blue-300 border-blue-800/60'
                                  }`}
                                >
                                  {isOverdue ? '❗ Vencido em: ' : '📅 Vencimento: '}
                                  {new Date(c.deadline_date).toLocaleDateString('pt-BR')}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5">
                              {c.client_name || 'Sem cliente'} • {c.court || 'Justiça'} {c.process_number ? `(${c.process_number})` : ''}
                              {c.judicial_district ? ` • 📍 ${c.judicial_district}` : ''}
                              {c.court_division ? ` • ⚖️ ${c.court_division}` : ''}
                            </p>
                            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400 mt-2">
                              <span>Valor da Causa: <strong className="font-mono">{brl(valorCausa)}</strong></span>
                              {fee.awarded_value != null && (
                                <span className={isClosed ? 'text-gray-400 font-medium' : 'text-green-400 font-black font-semibold'}>
                                  Condenação/Execução: <strong className="font-mono">{brl(fee.awarded_value)}</strong>
                                </span>
                              )}
                              <span className="text-[10px] bg-[#181A1B] border border-gray-700 px-2 py-0.5 rounded text-gray-300 font-medium">
                                Regra: {fee.fee_type === 'fixo' ? 'Valor Fixo' : `${fee.fee_percentage}% s/ ${fee.fee_basis === 'condenacao' ? 'condenação' : 'causa'}`}
                              </span>
                            </div>
                          </div>
                          <div className="text-left sm:text-right border-t sm:border-t-0 pt-2 sm:pt-0 border-gray-800/60 flex flex-col sm:items-end justify-between">
                            <div>
                              <p className="text-[11px] text-gray-500">Honorários {isClosed ? 'Apurados / Liquidados' : 'Estimados'}</p>
                              <p className={`text-base font-bold ${isClosed ? 'text-gray-200' : 'text-green-400 font-black'}`}>
                                {brl(honorario)}
                              </p>
                              <span className={`inline-block text-[10px] px-2.5 py-0.5 rounded font-medium mt-1 ${
                                isClosed
                                  ? 'bg-[#2A2D2F] text-gray-400 border border-gray-700'
                                  : 'bg-yellow-950/60 text-yellow-300 font-bold border border-yellow-800/60'
                              }`}>
                                {isClosed ? '✓ Encerrado / Liquidado' : '⚡ Ativo / Em andamento'}
                              </span>
                            </div>

                            {/* Botão de Ação Rápida trazido da Central de Honorários */}
                            {!isClosed && (
                              <button
                                type="button"
                                onClick={() => handleMarcarRecebido(c)}
                                disabled={markingId === c.id}
                                className="mt-2 px-3 py-1 text-xs font-bold rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition shadow-xs flex items-center justify-center gap-1.5"
                                title="Marcar honorários como recebidos e liquidar o processo"
                              >
                                {markingId === c.id ? (
                                  <span>Salvando...</span>
                                ) : (
                                  <>
                                    <span>✓</span> Marcar Recebido
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* 4. Sub-aba Performance */}
        {activeTab === 'performance' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-blue-700">{conversations.length}</div>
                <div className="text-xs text-gray-500 mt-1">Contatos / Leads</div>
              </div>
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-green-400 font-black">
                  {cases.filter((c) => c.status !== 'encerrado').length}
                </div>
                <div className="text-xs text-gray-500 mt-1">Processos Ativos</div>
              </div>
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-yellow-400 font-bold">
                  {conversations.length > 0 ? `${Math.round((cases.length / conversations.length) * 100)}%` : '0%'}
                </div>
                <div className="text-xs text-gray-500 mt-1">Taxa de Conversão</div>
              </div>
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-purple-700">
                  {cases.filter((c) => c.deadline_date && new Date(c.deadline_date) <= new Date(Date.now() + 7 * 86400000)).length}
                </div>
                <div className="text-xs text-gray-500 mt-1">Prazos Próximos 7d</div>
              </div>
            </div>

            <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
              <h3 className="font-bold text-sm text-white mb-2">⚡ Eficiência do Escritório</h3>
              <p className="text-xs text-gray-500 mb-4">
                Indicadores calculados a partir das interações WhatsApp e movimentos processuais registrados.
              </p>
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-gray-400">Resolução de Prazos Urgentes</span>
                    <span className="text-green-400 font-black font-bold">{totalDeadlines > 0 ? `${deadlineEfficiency}%` : '0%'}</span>
                  </div>
                  <div className="w-full bg-gray-100 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-emerald-500 h-full transition-all duration-500"
                      style={{ width: `${totalDeadlines > 0 ? deadlineEfficiency : 0}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-gray-400">Cobertura de Atendimento WhatsApp</span>
                    <span className="text-blue-700 font-bold">{totalConversations > 0 ? `${whatsappCoverage}%` : '0%'}</span>
                  </div>
                  <div className="w-full bg-gray-100 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-blue-500 h-full transition-all duration-500"
                      style={{ width: `${totalConversations > 0 ? whatsappCoverage : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {finalizeCase && (
        <CaseFinalizeModal
          caseItem={finalizeCase}
          markAsReceived={true}
          onClose={() => setFinalizeCase(null)}
          onRefresh={async () => {
            setFinalizeCase(null);
            try {
              const res = await apiJson('/api/cases');
              setCases(Array.isArray(res) ? res : (res?.data || []));
            } catch (_) {}
          }}
        />
      )}
    </div>
  );
}
