import { useEffect, useMemo, useState } from 'react';

import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import { safeError } from '../lib/safeLogger';
import { addDaysDateOnly, compareDateOnly, todayDateOnly } from '../lib/dateOnly';
import MetricsDashboard from './MetricsDashboard';
import UserRoleBadge from './UserRoleBadge';
import NavIcon from './NavIcons';
import useAreaFilter from '../hooks/useAreaFilter';
import { normalizeLegalArea } from '../lib/legalAreas';

export default function ExecutiveDashboard({ onNavigateTab }) {
  const navigate = (tab, extra = '') => {
    if (onNavigateTab) return onNavigateTab(tab, extra);
    if (typeof window !== 'undefined') window.location.href = `/?tab=${tab}${extra}`;
  };
  const { profile } = useAuth();
  const { selectedArea } = useAreaFilter();
  const [cases, setCases] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  useEffect(() => {
    let mounted = true;
    const areaQuery = selectedArea ? `legal_area=${encodeURIComponent(selectedArea)}` : '';
    Promise.allSettled([
      apiJson(`/api/cases${areaQuery ? `?${areaQuery}` : ''}`),
      apiJson('/api/conversations')
    ]).then(([casesR, convsR]) => {
      if (!mounted) return;
      if (casesR.status === 'fulfilled') setCases(casesR.value || []);
      if (convsR.status === 'fulfilled') setConversations(convsR.value || []);
      [casesR, convsR]
        .filter((r) => r.status === 'rejected')
        .forEach((r) => safeError('dashboard_load_error', r.reason, { component: 'ExecutiveDashboard' }));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [refreshKey, selectedArea]);

  const urgentDeadlines = useMemo(
    () => cases
      .filter((c) => c.deadline_date && compareDateOnly(c.deadline_date, addDaysDateOnly(todayDateOnly(), 7)) <= 0 && c.status !== 'encerrado')
      .sort((a, b) => compareDateOnly(a.deadline_date, b.deadline_date)),
    [cases]
  );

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

      {/* Ações rápidas */}
      <section className="bg-[#1B1D1E] border border-white/[0.06] rounded-2xl shadow-lg p-5">
        <h2 className="font-bold text-sm text-white mb-4 flex items-center gap-2">
          <NavIcon name="bolt" size={16} className="text-white" /> Ações Rápidas
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <button
            onClick={() => navigate('cases', '&new=1')}
            className="p-2.5 rounded-md nc-btn-quiet text-xs font-medium transition flex items-center justify-center gap-1.5"
            data-testid="action-new-case"
          >
            <NavIcon name="plus" size={14} /> Novo Caso
          </button>
          <button
            onClick={() => navigate('funnel')}
            className="p-2.5 rounded-md nc-btn-quiet text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <NavIcon name="shuffle" size={14} /> Funil de Atendimento
          </button>
          <button
            onClick={() => navigate('agenda')}
            className="p-2.5 rounded-md nc-btn-quiet text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <NavIcon name="calendar" size={14} /> Agenda de Prazos
          </button>
          <button
            onClick={() => navigate('fee-services', '&view=simulations')}
            className="p-2.5 rounded-md nc-btn-quiet text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <NavIcon name="money" size={14} /> Simular Honorários
          </button>
        </div>
      </section>

      {/* Atendimento & Funil — direto na dashboard, sem sub-aba */}
      <MetricsDashboard conversations={conversations} />
    </div>
  );
}
