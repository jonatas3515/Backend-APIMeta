import { useEffect, useMemo, useState } from 'react';

import { apiJson } from '../lib/apiClient';
import CourtTag from '../lib/courtTag';
import { useAuth } from '../lib/useAuth';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import { safeError } from '../lib/safeLogger';
import { addDaysDateOnly, compareDateOnly, formatDateOnlyBR, todayDateOnly } from '../lib/dateOnly';
import ProcessAnalyticsPanel from './ProcessAnalyticsPanel';
import MetricsDashboard from './MetricsDashboard';
import TasksQuickPanel from './TasksQuickPanel';
import UserRoleBadge from './UserRoleBadge';
import NavIcon from './NavIcons';
import useAreaFilter from '../hooks/useAreaFilter';
import { normalizeLegalArea } from '../lib/legalAreas';

const STEP_LABELS = {
  conciliacao: 'Conciliação', instrucao: 'Instrução', sentenca: 'Sentença',
  recurso: 'Recurso', execucao: 'Execução', acordo: 'Acordo', outro: 'Outro'
};

function brl(value) {
  return (value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

function shortDate(value) {
  return value ? formatDateOnlyBR(value) : '-';
}

export default function ExecutiveDashboard({ onNavigateTab }) {
  const navigate = (tab, extra = '') => {
    if (onNavigateTab) return onNavigateTab(tab, extra);
    if (typeof window !== 'undefined') window.location.href = `/?tab=${tab}${extra}`;
  };
  const { profile } = useAuth();
  const { selectedArea } = useAreaFilter();
  const [office, setOffice] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [cases, setCases] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('executive');
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  useEffect(() => {
    let mounted = true;
    const areaQuery = selectedArea ? `legal_area=${encodeURIComponent(selectedArea)}` : '';
    Promise.allSettled([
      apiJson('/api/office/current'),
      apiJson(`/api/cases/metrics${areaQuery ? `?${areaQuery}` : ''}`),
      apiJson(`/api/cases${areaQuery ? `?${areaQuery}` : ''}`),
      apiJson('/api/conversations')
    ]).then(([officeR, metricsR, casesR, convsR]) => {
      if (!mounted) return;
      if (officeR.status === 'fulfilled') setOffice(officeR.value);
      if (metricsR.status === 'fulfilled') setMetrics(metricsR.value);
      if (casesR.status === 'fulfilled') setCases(casesR.value || []);
      if (convsR.status === 'fulfilled') setConversations(convsR.value || []);
      [officeR, metricsR, casesR, convsR]
        .filter((r) => r.status === 'rejected')
        .forEach((r) => safeError('dashboard_load_error', r.reason, { component: 'ExecutiveDashboard' }));
      setLoading(false);
    });

    const handleOfficeUpdate = (e) => {
      if (e?.detail) setOffice((prev) => ({ ...prev, ...e.detail }));
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('nc:office-updated', handleOfficeUpdate);
    }

    return () => {
      mounted = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('nc:office-updated', handleOfficeUpdate);
      }
    };
  }, [refreshKey, selectedArea]);

  const newThisMonth = useMemo(
    () => cases.filter((c) => { const now = new Date(); return c.created_at && new Date(c.created_at) >= new Date(now.getFullYear(), now.getMonth(), 1); }).length,
    [cases]
  );

  const urgentDeadlines = useMemo(
    () => cases
      .filter((c) => c.deadline_date && compareDateOnly(c.deadline_date, addDaysDateOnly(todayDateOnly(), 7)) <= 0 && c.status !== 'encerrado')
      .sort((a, b) => compareDateOnly(a.deadline_date, b.deadline_date)),
    [cases]
  );

  const upcoming = urgentDeadlines.slice(0, 5);
  const convsThisMonth = useMemo(
    () => conversations
      .filter((c) => !selectedArea || normalizeLegalArea(c.legal_area) === selectedArea)
      .filter((c) => { const now = new Date(); return c.updated_at && new Date(c.updated_at) >= new Date(now.getFullYear(), now.getMonth(), 1); }).length,
    [conversations, selectedArea]
  );

  const greeting = profile?.name ? `Olá, ${String(profile.name).split(' ')[0]}!` : 'Bem-vindo!';

  const today = useMemo(() => todayDateOnly(), []);

  const todayCases = useMemo(() => {
    return cases.filter((c) => {
      if (!c.deadline_date || c.status === 'encerrado') return false;
      return compareDateOnly(c.deadline_date, today) === 0;
    });
  }, [cases, today]);

  const todayHearings = useMemo(() => {
    return todayCases.filter((c) => {
      const txt = `${c.title || ''} ${c.case_type || ''} ${c.procedural_step || ''}`.toLowerCase();
      return txt.includes('audiência') || txt.includes('audiencia');
    }).length;
  }, [todayCases]);

  const todayDeadlinesCount = Math.max(0, todayCases.length - todayHearings);

  const topCourt = useMemo(() => {
    return Object.entries(metrics?.by_court || {}).sort((a, b) => b[1] - a[1])[0] || null;
  }, [metrics]);

  const topStep = useMemo(() => {
    return Object.entries(metrics?.by_procedural_step || {}).sort((a, b) => b[1] - a[1])[0] || null;
  }, [metrics]);

  return (
    <div className="p-4 md:p-6 space-y-6 w-full h-full overflow-y-auto" data-testid="executive-dashboard">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl md:text-2xl font-bold text-white dark:text-white" data-testid="dashboard-greeting">{greeting}</h1>
            <UserRoleBadge role={profile?.role} isMaster={profile?.is_master} />
          </div>
        </div>
      </div>

      {/* Card de Destaque: Resumo de Hoje (absorvido do legado) */}
      <div className="bg-transparent border-0 p-0">
        <div className="flex items-center gap-3 mb-4">
          <NavIcon name="calendar" size={20} className="text-neutral-200" />
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white">Resumo de Hoje</h2>
            <p className="text-gray-400 text-xs">O que precisa de atenção imediata no escritório</p>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {/* Prazos de Hoje: vermelho apenas quando houver pendências (>0) */}
          <div className={`p-3.5 rounded-xl text-center border transition ${
            todayDeadlinesCount > 0
              ? 'bg-red-500/10 border-red-500/40 shadow-sm shadow-red-500/10'
              : 'bg-[#1E2022] border-white/[0.06] hover:border-white/[0.15]'
          }`}>
            <div className={`text-2xl font-black ${todayDeadlinesCount > 0 ? 'text-red-500' : 'text-gray-300'}`}>
              {todayDeadlinesCount}
            </div>
            <div className={`text-xs mt-1 font-semibold ${todayDeadlinesCount > 0 ? 'text-red-400' : 'text-gray-400'}`}>
              Prazos de Hoje
            </div>
          </div>

          {/* Audiências */}
          <div className="bg-[#1E2022] border border-white/[0.06] hover:border-white/[0.15] rounded-xl p-3.5 text-center transition">
            <div className="text-2xl font-black text-white">{todayHearings}</div>
            <div className="text-xs text-gray-400 mt-1 font-medium">Audiências</div>
          </div>

          {/* Prazos/Eventos Próximos (7d): vermelho apenas se > 0 */}
          <div className={`p-3.5 rounded-xl text-center border transition ${
            urgentDeadlines.length > 0
              ? 'bg-red-500/10 border-red-500/40 shadow-sm shadow-red-500/10'
              : 'bg-[#1E2022] border-white/[0.06] hover:border-white/[0.15]'
          }`} data-testid="today-upcoming">
            <div className={`text-2xl font-black ${urgentDeadlines.length > 0 ? 'text-red-500' : 'text-gray-300'}`}>
              {urgentDeadlines.length}
            </div>
            <div className={`text-xs mt-1 font-medium ${urgentDeadlines.length > 0 ? 'text-red-400' : 'text-gray-400'}`}>
              Eventos Próximos (7d)
            </div>
          </div>

          {/* Atendimentos WhatsApp no mês */}
          <div className="bg-[#1E2022] border border-white/[0.06] hover:border-white/[0.15] rounded-xl p-3.5 text-center transition" data-testid="today-whatsapp">
            <div className="text-2xl font-black text-white">{convsThisMonth}</div>
            <div className="text-xs text-gray-400 mt-1 font-semibold">Atendimentos WhatsApp (mês)</div>
          </div>
        </div>
      </div>

      {/* Seletor de visao */}
      <div className="flex gap-2" data-testid="dashboard-view-selector">
        <button
          onClick={() => setView('executive')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition shadow-sm flex items-center gap-2 ${
            view === 'executive'
              ? 'nc-btn-accent'
              : 'bg-[#1B1D1E] text-gray-400 hover:text-white border border-white/[0.06] hover:border-white/[0.15]'
          }`}
        >
          <NavIcon name="chart" size={16} /> Visão Executiva & Processos
        </button>
        <button
          onClick={() => setView('funil')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition shadow-sm flex items-center gap-2 ${
            view === 'funil'
              ? 'nc-btn-accent'
              : 'bg-[#1B1D1E] text-gray-400 hover:text-white border border-white/[0.06] hover:border-white/[0.15]'
          }`}
        >
          <NavIcon name="funnel" size={16} /> Atendimento & Funil
        </button>
      </div>

      {view === 'funil' && (
        <MetricsDashboard conversations={conversations} />
      )}

      {view === 'executive' && (
      <>
      {/* KPIs únicos da visão executiva */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-[#1B1D1E] border border-white/[0.06] rounded-xl shadow-sm border-l-4 border-l-[var(--office-accent)]">
          <p className="text-xs text-gray-400 flex items-center gap-1.5"><NavIcon name="cases" size={14} /> Casos Ativos</p>
          <p className="text-2xl font-bold text-white mt-1" data-testid="kpi-cases">{loading ? '…' : (metrics?.total ?? cases.length)}</p>
          {newThisMonth > 0 && (
            <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-[var(--office-accent-soft)] text-[var(--office-accent-fg)] border border-[var(--office-accent-border)] font-semibold" data-testid="kpi-new-month">
              +{newThisMonth} este mês
            </span>
          )}
        </div>
        <div className="p-4 bg-[#1B1D1E] border border-white/[0.06] rounded-xl shadow-sm border-l-4 border-l-[var(--office-accent)]">
          <p className="text-xs text-gray-400 flex items-center gap-1.5"><NavIcon name="money" size={14} /> Patrimônio Sob Gestão</p>
          <p className="text-2xl font-black text-[var(--office-accent-fg)] nc-kpi-value mt-1" data-testid="kpi-patrimony">{loading ? '…' : brl(metrics?.case_value?.total)}</p>
          <span className="text-[10px] text-gray-500">Ativo circulante</span>
        </div>
        <div className="p-4 bg-[#1B1D1E] border border-white/[0.06] rounded-xl shadow-sm border-l-4 border-l-white/[0.10]">
          <p className="text-xs text-gray-400 flex items-center gap-1.5"><NavIcon name="building" size={14} /> Tribunal Principal</p>
          <p className="text-2xl font-bold text-white mt-1 truncate" data-testid="kpi-court">{loading ? '…' : (topCourt && topCourt[1] > 0 ? <CourtTag value={topCourt[0]} className="text-sm" /> : '-')}</p>
          <span className="text-[10px] text-gray-500">Maior volume de casos</span>
        </div>
        <div className="p-4 bg-[#1B1D1E] border border-white/[0.06] rounded-xl shadow-sm border-l-4 border-l-white/[0.10]">
          <p className="text-xs text-gray-400 flex items-center gap-1.5"><NavIcon name="gavel" size={14} /> Fase com Maior Volume</p>
          <p className="text-2xl font-bold text-white mt-1 truncate" data-testid="kpi-step">
            {loading ? '…' : (topStep && topStep[1] > 0 ? (STEP_LABELS[topStep[0]] || topStep[0]) : '-')}
          </p>
          <span className="text-[10px] text-gray-500">Etapa processual</span>
        </div>
      </div>

      {/* Graficos */}
      <section className="bg-transparent border-0 p-0">
        <h2 className="font-bold text-sm text-white mb-4 flex items-center gap-2">
          <NavIcon name="chart" size={16} className="text-white" /> Distribuição Processual
        </h2>
        <ProcessAnalyticsPanel hideSummaryCards />
      </section>

      {/* Ações rápidas */}
      <section className="bg-[#1B1D1E] border border-white/[0.06] rounded-2xl shadow-lg p-5">
        <h2 className="font-bold text-sm text-white mb-4 flex items-center gap-2">
          <NavIcon name="bolt" size={16} className="text-white" /> Ações Rápidas
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {/* Ação Primária na cor de destaque do escritório */}
          <button
            onClick={() => navigate('cases', '&new=1')}
            className="p-2.5 rounded-md nc-btn-accent hover:brightness-110 font-semibold text-xs shadow-sm transition flex items-center justify-center gap-1.5"
            data-testid="action-new-case"
          >
            <NavIcon name="plus" size={14} /> Novo Caso
          </button>
          {/* Ações Secundárias */}
          <button
            onClick={() => navigate('funnel')}
            className="p-2.5 rounded-md bg-[#1E2022] hover:bg-white/[0.08] text-gray-200 hover:text-white border border-white/[0.06] hover:border-white/[0.15] text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <NavIcon name="shuffle" size={14} /> Funil de Atendimento
          </button>
          <button
            onClick={() => navigate('agenda')}
            className="p-2.5 rounded-md bg-[#1E2022] hover:bg-white/[0.08] text-gray-200 hover:text-white border border-white/[0.06] hover:border-white/[0.15] text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <NavIcon name="calendar" size={14} /> Agenda de Prazos
          </button>
          <button
            onClick={() => navigate('fee-services', '&view=simulations')}
            className="p-2.5 rounded-md bg-[#1E2022] hover:bg-white/[0.08] text-gray-200 hover:text-white border border-white/[0.06] hover:border-white/[0.15] text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <NavIcon name="money" size={14} /> Simular Honorários
          </button>
        </div>
      </section>

      {/* Tarefas Juridicas */}
      <TasksQuickPanel />

      {/* Próximos prazos */}
      <section className="bg-[#1B1D1E] border border-white/[0.06] rounded-2xl shadow-lg p-5">
        <h2 className="font-bold text-sm text-white mb-4 flex items-center gap-2">
          <NavIcon name="monthly-calendar" size={16} className="text-white" /> Próximos Prazos
        </h2>
        {upcoming.length === 0 ? (
          <p className="text-sm text-gray-500 py-4 text-center">Nenhum prazo nos próximos 7 dias.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="text-left text-gray-400 border-b border-white/[0.06] pb-2">
                  <th className="py-2.5">Data</th>
                  <th>Caso</th>
                  <th className="hidden md:table-cell">Fase</th>
                  <th></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/80">
                {upcoming.map((c) => (
                  <tr key={c.id} className="hover:bg-white/[0.08]/40 transition">
                    <td className={`py-3 font-semibold ${compareDateOnly(c.deadline_date, todayDateOnly()) < 0 ? 'text-red-400' : 'text-white'}`}>
                      {shortDate(c.deadline_date)}
                    </td>
                    <td className="py-3 text-white font-medium">{c.title}</td>
                    <td className="py-3 hidden md:table-cell text-gray-400">{STEP_LABELS[c.procedural_step] || c.procedural_step || '-'}</td>
                    <td className="py-3 text-right">
                      <button
                        onClick={() => navigate('cases', `&caseId=${c.id}`)}
                        className="text-xs text-white hover:underline font-semibold"
                      >
                        Abrir →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      </>
      )}
    </div>
  );
}
