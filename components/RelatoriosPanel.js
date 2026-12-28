import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import CourtTag from '../lib/courtTag';
import NavIcon from './NavIcons';
import { safeError } from '../lib/safeLogger';
import ProcessAnalyticsPanel from './ProcessAnalyticsPanel';
import CaseFeeReceiptModal from './CaseFeeReceiptModal';
import { getCaseFeeFinancials, getCaseFeeInstallments, parseCaseFee } from '../lib/caseFeeHelper';
import { addDaysDateOnly, compareDateOnly, formatDateOnlyBR, todayDateOnly } from '../lib/dateOnly';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import useAreaFilter from '../hooks/useAreaFilter';
import { getLegalAreaLabel, normalizeLegalArea } from '../lib/legalAreas';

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
  const { selectedArea } = useAreaFilter();
  const [cases, setCases] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [financeiroSearch, setFinanceiroSearch] = useState('');
  const [financeiroStatusFilter, setFinanceiroStatusFilter] = useState('todos'); // 'todos' | 'ativos' | 'vencidos' | 'prox7' | 'encerrados'
  const [receiptCase, setReceiptCase] = useState(null);
  const [receiptTarget, setReceiptTarget] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const [casesR, convsR] = await Promise.allSettled([
          apiJson('/api/cases'),
          apiJson('/api/conversations')
        ]);
        if (!mounted) return;
        if (casesR.status === 'fulfilled' && Array.isArray(casesR.value)) {
          setCases(casesR.value);
        }
        if (convsR.status === 'fulfilled' && Array.isArray(convsR.value)) setConversations(convsR.value);
      } catch (err) {
        safeError('relatorios_load_error', err, { component: 'RelatoriosPanel' });
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadData();
    return () => { mounted = false; };
  }, [refreshKey]);

  const filteredCases = useMemo(() => (
    selectedArea ? filteredCases.filter((c) => normalizeLegalArea(c.legal_area) === selectedArea) : cases
  ), [cases, selectedArea]);
  const filteredConversations = useMemo(() => (
    selectedArea ? conversations.filter((c) => normalizeLegalArea(c.legal_area) === selectedArea) : conversations
  ), [conversations, selectedArea]);

  const abas = [
    { id: 'dashboard', nome: 'Dashboard', icon: 'chart', desc: 'Visão geral em gráficos' },
    { id: 'processos', nome: 'Processos', icon: 'folder', desc: 'Por tribunal, área e status' },
    { id: 'financeiro', nome: 'Financeiro', icon: 'money', desc: 'Honorários e patrimônio' },
    { id: 'performance', nome: 'Performance', icon: 'bolt', desc: 'KPIs e produtividade' }
  ];

  // Processos agrupados por tribunal
  const porTribunal = useMemo(() => {
    const map = {};
    filteredCases.forEach((c) => {
      const t = c.court || 'Outros';
      map[t] = (map[t] || 0) + 1;
    });
    return map;
  }, [filteredCases]);

  // Processos agrupados por area
  const porArea = useMemo(() => {
    const map = {};
    filteredCases.forEach((c) => {
      const a = c.legal_area ? getLegalAreaLabel(c.legal_area) : 'Geral';
      map[a] = (map[a] || 0) + 1;
    });
    return map;
  }, [filteredCases]);

  // Processos agrupados por status
  const porStatus = useMemo(() => {
    const map = {};
    filteredCases.forEach((c) => {
      const s = c.status || 'ativo';
      map[s] = (map[s] || 0) + 1;
    });
    return map;
  }, [filteredCases]);

  const totalPatrimonio = useMemo(() => {
    return filteredCases.reduce((acc, c) => acc + (Number(c.case_value) || 0), 0);
  }, [filteredCases]);

  const totalDeadlines = useMemo(() => filteredCases.filter((c) => c.deadline_date).length, [filteredCases]);
  const overdueDeadlines = useMemo(() => filteredCases.filter(
    (c) => c.deadline_date && compareDateOnly(c.deadline_date, todayDateOnly()) < 0 && c.status !== 'encerrado'
  ).length, [filteredCases]);
  const deadlineEfficiency = useMemo(() => {
    if (totalDeadlines === 0) return 0;
    return Math.max(0, Math.round(((totalDeadlines - overdueDeadlines) / totalDeadlines) * 100));
  }, [totalDeadlines, overdueDeadlines]);

  const totalConversations = useMemo(() => filteredConversations.length, [filteredConversations]);
  const activeConversations = useMemo(() => filteredConversations.filter(
    (c) => c.status !== 'closed' && c.client_status !== 'inativo'
  ).length, [filteredConversations]);
  const whatsappCoverage = useMemo(() => {
    if (totalConversations === 0) return 0;
    return Math.max(0, Math.round((activeConversations / totalConversations) * 100));
  }, [totalConversations, activeConversations]);

  const honorariosResumo = useMemo(() => {
    return filteredCases.reduce((acc, c) => {
      const financials = getCaseFeeFinancials(c);
      acc.totalOpen += financials.combined.open;
      acc.totalReceived += financials.combined.received;
      acc.contractualOpen += financials.contractual.open;
      acc.contractualReceived += financials.contractual.received;
      acc.succumbencyOpen += financials.succumbency.open;
      acc.succumbencyReceived += financials.succumbency.received;
      return acc;
    }, {
      totalOpen: 0,
      totalReceived: 0,
      contractualOpen: 0,
      contractualReceived: 0,
      succumbencyOpen: 0,
      succumbencyReceived: 0
    });
  }, [filteredCases]);
  const totalHonorariosAtivos = honorariosResumo.totalOpen;
  const totalHonorariosEncerrados = honorariosResumo.totalReceived;

  // Contadores de prazos e vencimentos trazidos da Central de Honorários
  const urgencias = useMemo(() => {
    const today = todayDateOnly();
    const next7 = addDaysDateOnly(today, 7);

    let vencidos = 0;
    let vencidosTotal = 0;
    let hoje = 0;
    let hojeTotal = 0;
    let prox7 = 0;
    let prox7Total = 0;

    filteredCases.forEach((c) => {
      const financials = getCaseFeeFinancials(c);
      const honorario = financials.contractual.open;
      const nextDueDate = financials.contractual.next_due_date;

      if (honorario <= 0 || !nextDueDate) return;
      const diffToday = compareDateOnly(nextDueDate, today);

      if (diffToday < 0) {
        vencidos++;
        vencidosTotal += honorario;
      } else if (diffToday === 0) {
        hoje++;
        hojeTotal += honorario;
      } else if (compareDateOnly(nextDueDate, next7) <= 0) {
        prox7++;
        prox7Total += honorario;
      }
    });

    return { vencidos, vencidosTotal, hoje, hojeTotal, prox7, prox7Total };
  }, [filteredCases]);

  // Ação rápida: registrar recebimento financeiro sem encerrar o processo.
  const handleMarcarRecebido = (caseItem, target = null) => {
    setReceiptTarget(target);
    setReceiptCase(caseItem);
  };

  return (
    <div className="w-full h-full overflow-y-auto bg-[#181A1B] text-gray-100 p-4 md:p-6" data-testid="relatorios-panel">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <NavIcon name="reports" size={22} /> Relatórios e Análises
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
                    ? 'nc-btn-accent shadow-sm font-bold'
                    : 'text-gray-400 hover:text-white hover:bg-gray-800/80'
                }`}
              >
                <NavIcon name={aba.icon} size={20} className="shrink-0" />
                <div>
                  <div className="text-sm font-semibold">{aba.nome}</div>
                  <div className={`text-[10px] ${activeTab === aba.id ? 'opacity-70' : 'text-gray-500'}`}>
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
                <NavIcon name="chart" size={16} /> Distribuição Processual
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
                  <NavIcon name="landmark" size={15} /> Por Tribunal
                </h3>
                <ul className="space-y-2 text-xs">
                  {Object.entries(porTribunal).map(([t, count]) => (
                    <li key={t} className="flex justify-between items-center p-2 rounded bg-[#1E2022] border border-gray-800">
                      <span className="font-medium text-gray-200">{t}</span>
                      <span className="px-2 py-0.5 rounded nc-badge nc-badge-blue font-bold">{count}</span>
                    </li>
                  ))}
                  {Object.keys(porTribunal).length === 0 && <p className="text-gray-400">Nenhum dado.</p>}
                </ul>
              </div>

              {/* Por Área Jurídica */}
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
                <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                  <NavIcon name="scale" size={15} /> Por Área Jurídica
                </h3>
                <ul className="space-y-2 text-xs">
                  {Object.entries(porArea).map(([a, count]) => (
                    <li key={a} className="flex justify-between items-center p-2 rounded bg-[#1E2022] border border-gray-800">
                      <span className="font-medium text-gray-200">{a}</span>
                      <span className="px-2 py-0.5 rounded nc-badge nc-badge-emerald font-bold">{count}</span>
                    </li>
                  ))}
                  {Object.keys(porArea).length === 0 && <p className="text-gray-400">Nenhum dado.</p>}
                </ul>
              </div>

              {/* Por Status */}
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
                <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                  <NavIcon name="pin" size={15} /> Por Status
                </h3>
                <ul className="space-y-2 text-xs">
                  {Object.entries(porStatus).map(([s, count]) => (
                    <li key={s} className="flex justify-between items-center p-2 rounded bg-[#1E2022] border border-gray-800">
                      <span className="font-medium text-gray-200 capitalize">{s.replace('_', ' ')}</span>
                      <span className="px-2 py-0.5 rounded nc-badge nc-badge-amber font-bold">{count}</span>
                    </li>
                  ))}
                  {Object.keys(porStatus).length === 0 && <p className="text-gray-400">Nenhum dado.</p>}
                </ul>
              </div>
            </div>

            {/* Tabela de Processos */}
            <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg overflow-x-auto">
              <h3 className="font-bold text-sm text-white mb-3">Tabela Geral de Casos & Processos ({filteredCases.length})</h3>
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
                  {filteredCases.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-800/40 transition-colors">
                      <td className="py-2.5 px-3 font-semibold text-white">{c.title}</td>
                      <td className="py-2.5 px-3 text-gray-400">{c.client_name || '-'}</td>
                      <td className="py-2.5 px-3 font-bold">{c.court ? <CourtTag value={c.court} /> : '-'}</td>
                      <td className="py-2.5 px-3 text-gray-400">{c.legal_area ? getLegalAreaLabel(c.legal_area) : '-'}</td>
                      <td className="py-2.5 px-3 text-gray-500">{c.procedural_step || '-'}</td>
                      <td className="py-2.5 px-3 text-emerald-400 font-bold">{c.case_value ? brl(Number(c.case_value)) : '-'}</td>
                      <td className="py-2.5 px-3 text-gray-500">{c.deadline_date ? formatDateOnlyBR(c.deadline_date) : '-'}</td>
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
                    ? 'bg-red-950/60 border-red-800/60 text-red-300'
                    : 'bg-emerald-950/50 border-emerald-800/40 text-emerald-400'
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
                <p className="text-[10px] text-gray-400 mt-1">{filteredCases.length} processos no acervo</p>
              </div>
              <div className="bg-[#1E2022] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
                <p className="text-xs text-gray-500 mb-1">Honorários em Aberto</p>
                <p className="text-xl md:text-2xl font-bold text-white">{brl(totalHonorariosAtivos)}</p>
                <p className="text-[10px] text-gray-400 mt-1">Contratual {brl(honorariosResumo.contractualOpen)} · Sucumbência {brl(honorariosResumo.succumbencyOpen)}</p>
              </div>
              <div className="bg-[#1E2022] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
                <p className="text-xs text-gray-500 mb-1">Honorários Recebidos</p>
                <p className="text-xl md:text-2xl font-bold text-emerald-400">{brl(totalHonorariosEncerrados)}</p>
                <p className="text-[10px] text-gray-400 mt-1">Contratual {brl(honorariosResumo.contractualReceived)} · Sucumbência {brl(honorariosResumo.succumbencyReceived)}</p>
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
                    <NavIcon name="warning" size={13} /> Honorários c/ Honorários Vencidos
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold nc-badge nc-badge-red">
                    {urgencias.vencidos} pendência(s)
                  </span>
                </div>
                <p className="text-xl font-bold text-red-400 mt-1">{brl(urgencias.vencidosTotal)}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  {financeiroStatusFilter === 'vencidos' ? 'Filtro ativo (clique para limpar)' : 'Clique para filtrar apenas processos com honorários vencidos'}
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
                    <NavIcon name="calendar" size={13} /> Previsão / Vencendo nos Próximos 7 Dias
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold nc-badge nc-badge-blue">
                    {urgencias.hoje + urgencias.prox7} processo(s)
                  </span>
                </div>
                <p className="text-xl font-bold text-blue-400 mt-1">{brl(urgencias.hojeTotal + urgencias.prox7Total)}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  {financeiroStatusFilter === 'prox7' ? 'Filtro ativo (clique para limpar)' : 'Clique para filtrar processos com vencimento nos próximos 7 dias'}
                </p>
              </div>
            </div>

            <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-gray-800">
                <div>
                  <h3 className="font-bold text-sm text-white flex items-center gap-2">
                    <NavIcon name="file" size={15} /> Extrato de Honorários e Valores da Causa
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
                    <option value="ativos">Apenas Ativos (Em andamento)</option>
                    <option value="vencidos">Honorários Vencidos ({urgencias.vencidos})</option>
                    <option value="prox7">Próximos 7 Dias ({urgencias.hoje + urgencias.prox7})</option>
                    <option value="encerrados">Apenas Encerrados</option>
                  </select>
                </div>
              </div>

              {/* Lista Ordenada de Processos */}
              {(() => {
                const today = todayDateOnly();
                const next7 = addDaysDateOnly(today, 7);

                const financeiroCases = cases
                  .filter((c) => {
                    const financials = getCaseFeeFinancials(c);
                    return Number(c.case_value) > 0 || financials.combined.total > 0 || (parseCaseFee(c).awarded_value || parseCaseFee(c).succumbency_awarded_value) > 0;
                  })
                  .filter((c) => {
                    const isClosed = c.status === 'encerrado' || c.status === 'arquivado';
                    if (financeiroStatusFilter === 'ativos' && isClosed) return false;
                    if (financeiroStatusFilter === 'encerrados' && !isClosed) return false;
                    if (financeiroStatusFilter === 'vencidos') {
                      const financials = getCaseFeeFinancials(c);
                      if (financials.contractual.open <= 0 || !financials.contractual.next_due_date) return false;
                      if (compareDateOnly(financials.contractual.next_due_date, today) >= 0) return false;
                    }
                    if (financeiroStatusFilter === 'prox7') {
                      const financials = getCaseFeeFinancials(c);
                      if (financials.contractual.open <= 0 || !financials.contractual.next_due_date) return false;
                      if (compareDateOnly(financials.contractual.next_due_date, today) < 0 || compareDateOnly(financials.contractual.next_due_date, next7) > 0) return false;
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
                      const financials = getCaseFeeFinancials(c);
                      const installments = getCaseFeeInstallments(c);
                      const isClosed = c.status === 'encerrado' || c.status === 'arquivado';
                      const nextDueDate = financials.contractual.next_due_date;
                      const isOverdue = nextDueDate && financials.contractual.open > 0 && !isClosed && compareDateOnly(nextDueDate, today) < 0;
                      const awardedValue = fee.awarded_value ?? fee.succumbency_awarded_value;
                      const combinedOpen = financials.combined.open;
                      const combinedReceived = financials.combined.received;
                      const contractuallyFullyPaid = financials.contractual.fully_paid;
                      const canReceiveContractual = financials.contractual.open > 0;
                      const canReceiveSuccumbency = financials.succumbency.configured && financials.succumbency.total > 0 && !financials.succumbency.paid;

                      return (
                        <div
                          key={c.id}
                          className={`p-3.5 rounded-xl border transition-all ${
                            isClosed
                              ? 'bg-[#181A1B] border-[#2A2D2F] text-gray-500 opacity-80 hover:opacity-100'
                              : 'bg-[#1B1D1E] border-gray-800 shadow-xs hover:border-amber-400'
                          } flex flex-col lg:flex-row lg:items-start justify-between gap-3 overflow-hidden`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className={`text-sm font-semibold break-words ${isClosed ? 'text-gray-400 line-through' : 'text-white'}`}>
                                {c.title}
                              </p>
                              {isClosed && (
                                <span className="text-[10px] px-2 py-0.5 rounded bg-[#2A2D2F] text-gray-300 font-bold border border-[#2A2D2F] inline-flex items-center gap-1">
                                  <NavIcon name="archive" size={11} /> Encerrado
                                </span>
                              )}
                              {nextDueDate && financials.contractual.open > 0 && (
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded font-medium inline-flex items-center gap-1 ${
                                    isOverdue
                                      ? 'nc-badge nc-badge-red font-bold'
                                      : 'nc-badge nc-badge-blue'
                                  }`}
                                >
                                  <NavIcon name={isOverdue ? 'warning' : 'calendar'} size={11} />
                                  {isOverdue ? 'Vencido em: ' : 'Próximo vencimento: '}
                                  {formatDateOnlyBR(nextDueDate)}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5 break-words flex items-center gap-1 flex-wrap">
                              <span>{c.client_name || 'Sem cliente'} • {c.court ? <CourtTag value={c.court} /> : 'Justiça'} {c.process_number ? `(${c.process_number})` : ''}</span>
                              {c.judicial_district ? <span className="inline-flex items-center gap-0.5">• <NavIcon name="pin" size={10} /> {c.judicial_district}</span> : null}
                              {c.court_division ? <span className="inline-flex items-center gap-0.5">• <NavIcon name="scale" size={10} /> {c.court_division}</span> : null}
                            </p>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400 mt-2">
                              <span>Valor da Causa: <strong className="font-mono">{brl(valorCausa)}</strong></span>
                              {awardedValue != null && (
                                <span className={isClosed ? 'text-gray-400 font-medium' : 'text-emerald-400 font-semibold'}>
                                  Condenação/Execução: <strong className="font-mono">{brl(awardedValue)}</strong>
                                </span>
                              )}
                              <span className="text-[10px] bg-[#181A1B] border border-gray-700 px-2 py-0.5 rounded text-gray-300 font-medium">
                                {financials.contractual.configured ? `Contratual: ${fee.fee_type === 'fixo' ? 'Valor Fixo' : fee.fee_type === 'misto' ? `Fixo R$ + ${fee.fee_percentage}% s/ ${fee.fee_basis === 'condenacao' ? 'condenação' : 'causa'}` : `${fee.fee_percentage}% s/ ${fee.fee_basis === 'condenacao' ? 'condenação' : 'causa'}`}` : 'Contratual não configurado'}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-3">
                              <div className="rounded-lg border border-gray-800 bg-[#181A1B] p-2.5 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-[11px] font-bold text-gray-300">Honorários contratuais</p>
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded ${!financials.contractual.configured ? 'bg-[#2A2D2F] text-gray-400' : contractuallyFullyPaid ? 'nc-badge nc-badge-emerald' : 'nc-badge nc-badge-yellow'}`}>
                                    {!financials.contractual.configured ? 'não configurado' : contractuallyFullyPaid ? 'quitados' : 'em aberto'}
                                  </span>
                                </div>
                                <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-1 text-[11px]">
                                  <span className="text-gray-500">Total<br /><strong className="text-gray-200">{brl(financials.contractual.total)}</strong></span>
                                  <span className="text-gray-500">Recebido<br /><strong className="text-emerald-400">{brl(financials.contractual.received)}</strong></span>
                                  <span className="text-gray-500">Aberto<br /><strong className="text-yellow-400">{brl(financials.contractual.open)}</strong></span>
                                </div>
                                {installments.length > 0 && (
                                  <div className="mt-2 space-y-1">
                                    <p className="text-[10px] text-gray-500">
                                      Parcelas pagas: {financials.contractual.paid_installments_count}/{financials.contractual.installments_count}
                                    </p>
                                    <div className="grid grid-cols-1 gap-1">
                                      {installments.map((installment) => (
                                        <div key={installment.number} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded bg-[#1B1D1E] px-2 py-1 text-[10px]">
                                          <span className="font-semibold text-gray-300">Parcela {installment.label}</span>
                                          <span className={installment.paid ? 'text-emerald-400 font-bold' : 'text-yellow-400 font-bold'}>
                                            {installment.paid ? `Paga em ${formatDateOnlyBR(installment.payment_date)}` : `Aberta · ${installment.due_date ? formatDateOnlyBR(installment.due_date) : 'sem vencimento'}`}
                                          </span>
                                          <span className="font-mono text-gray-300">{brl(installment.paid ? (installment.paid_amount ?? installment.amount) : installment.amount)}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div className="rounded-lg border border-gray-800 bg-[#181A1B] p-2.5 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-[11px] font-bold text-gray-300">Honorários de sucumbência</p>
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded ${financials.succumbency.configured ? (financials.succumbency.fully_paid ? 'nc-badge nc-badge-emerald' : 'nc-badge nc-badge-yellow') : 'bg-[#2A2D2F] text-gray-400'}`}>
                                    {financials.succumbency.configured ? (financials.succumbency.fully_paid ? 'recebidos' : 'em aberto') : 'não informados'}
                                  </span>
                                </div>
                                <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-1 text-[11px]">
                                  <span className="text-gray-500">Total<br /><strong className="text-gray-200">{brl(financials.succumbency.total)}</strong></span>
                                  <span className="text-gray-500">Recebido<br /><strong className="text-emerald-400">{brl(financials.succumbency.received)}</strong></span>
                                  <span className="text-gray-500">Aberto<br /><strong className="text-yellow-400">{brl(financials.succumbency.open)}</strong></span>
                                </div>
                                {fee.succumbency_fee_percentage != null && (
                                  <p className="mt-2 text-[10px] text-gray-500">
                                    Percentual judicial: {fee.succumbency_fee_percentage}% sobre {fee.succumbency_fee_basis === 'condenacao' ? 'condenação' : fee.succumbency_fee_basis}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="text-left lg:text-right border-t lg:border-t-0 pt-2 lg:pt-0 border-gray-800/60 flex flex-col lg:items-end justify-between lg:min-w-[190px]">
                            <div>
                              <p className="text-[11px] text-gray-500">Total combinado {combinedOpen > 0 ? 'em aberto' : 'recebido'}</p>
                              <p className={`text-base font-bold ${isClosed ? 'text-gray-200' : combinedOpen > 0 ? 'text-white' : 'text-emerald-400'}`}>
                                {brl(combinedOpen > 0 ? combinedOpen : combinedReceived)}
                              </p>
                              <span className={`inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded font-medium mt-1 ${
                                combinedOpen <= 0 && combinedReceived > 0
                                  ? 'nc-badge nc-badge-emerald'
                                  : isClosed
                                    ? 'bg-[#2A2D2F] text-gray-400 border border-gray-700'
                                    : 'nc-badge nc-badge-yellow font-bold'
                              }`}>
                                <NavIcon name={combinedOpen <= 0 && combinedReceived > 0 ? 'check' : isClosed ? 'archive' : 'bolt'} size={11} />
                                {combinedOpen <= 0 && combinedReceived > 0 ? 'Honorários recebidos' : isClosed ? 'Encerrado / saldo em aberto' : 'Ativo / em aberto'}
                              </span>
                            </div>

                            <div className="mt-2 flex flex-col sm:flex-row lg:flex-col gap-2 w-full lg:w-auto">
                              {canReceiveContractual && (
                                <button
                                  type="button"
                                  onClick={() => handleMarcarRecebido(c)}
                                  className="min-h-11 px-4 py-2 text-xs font-bold rounded-md nc-btn-excel transition shadow-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                                  title="Registrar recebimento contratual sem encerrar o processo"
                                >
                                  <><NavIcon name="check" size={13} /> {installments.some((installment) => !installment.paid) ? 'Receber parcela' : 'Marcar recebido'}</>
                                </button>
                              )}
                              {canReceiveSuccumbency && (
                                <button
                                  type="button"
                                  onClick={() => handleMarcarRecebido(c, { type: 'succumbency' })}
                                  className="min-h-11 px-4 py-2 text-xs font-bold rounded-md nc-btn-excel transition shadow-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                                  title="Registrar recebimento dos honorários de sucumbência"
                                >
                                  Receber sucumbência
                                </button>
                              )}
                            </div>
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
                <div className="text-3xl font-bold text-white">{filteredConversations.length}</div>
                <div className="text-xs text-gray-500 mt-1">Contatos / Leads</div>
              </div>
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-white">
                  {filteredCases.filter((c) => c.status !== 'encerrado').length}
                </div>
                <div className="text-xs text-gray-500 mt-1">Processos Ativos</div>
              </div>
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-white">
                  {filteredConversations.length > 0 ? `${Math.round((filteredCases.length / filteredConversations.length) * 100)}%` : '0%'}
                </div>
                <div className="text-xs text-gray-500 mt-1">Taxa de Conversão</div>
              </div>
              <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 shadow-sm">
                <div className="text-3xl font-bold text-white">
                  {filteredCases.filter((c) => c.deadline_date && compareDateOnly(c.deadline_date, addDaysDateOnly(todayDateOnly(), 7)) <= 0).length}
                </div>
                <div className="text-xs text-gray-500 mt-1">Prazos Próximos 7d</div>
              </div>
            </div>

            <div className="bg-[#1B1D1E] border border-gray-800 rounded-2xl p-5 shadow-lg">
              <h3 className="font-bold text-sm text-white mb-2 flex items-center gap-2"><NavIcon name="bolt" size={15} /> Eficiência do Escritório</h3>
              <p className="text-xs text-gray-500 mb-4">
                Indicadores calculados a partir das interações WhatsApp e movimentos processuais registrados.
              </p>
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-gray-400">Resolução de Prazos Urgentes</span>
                    <span className="text-emerald-400 font-bold">{totalDeadlines > 0 ? `${deadlineEfficiency}%` : '0%'}</span>
                  </div>
                  <div className="w-full bg-gray-800 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-emerald-500/70 h-full transition-all duration-500"
                      style={{ width: `${totalDeadlines > 0 ? deadlineEfficiency : 0}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-gray-400">Cobertura de Atendimento WhatsApp</span>
                    <span className="text-blue-400 font-bold">{totalConversations > 0 ? `${whatsappCoverage}%` : '0%'}</span>
                  </div>
                  <div className="w-full bg-gray-800 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-blue-500/70 h-full transition-all duration-500"
                      style={{ width: `${totalConversations > 0 ? whatsappCoverage : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {receiptCase && (
        <CaseFeeReceiptModal
          caseItem={receiptCase}
          receiptTarget={receiptTarget}
          onClose={() => {
            setReceiptCase(null);
            setReceiptTarget(null);
          }}
          onReceipt={(updated) => {
            setCases((prev) => prev.map((item) => (
              item.id === receiptCase.id ? { ...item, ...updated } : item
            )));
            setReceiptCase(null);
            setReceiptTarget(null);
            setActionMsg({
              type: 'success',
              text: 'Recebimento de honorários confirmado. O status processual do caso não foi alterado.'
            });
            setTimeout(() => setActionMsg(null), 4000);
          }}
        />
      )}
    </div>
  );
}
