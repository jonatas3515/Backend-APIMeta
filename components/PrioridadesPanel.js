import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { supabase } from '../lib/supabaseClient';
import CourtTag from '../lib/courtTag';
import { safeError } from '../lib/safeLogger';
import { useAuth } from '../lib/useAuth';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import useAreaFilter from '../hooks/useAreaFilter';
import { normalizeLegalArea } from '../lib/legalAreas';
import NavIcon from './NavIcons';
import { compareDateOnly, daysUntilDateOnly, formatDateOnlyBR } from '../lib/dateOnly';

const TIPO_BADGE = {
  'Audiência': 'nc-badge nc-badge-neutral',
  'Honorário': 'nc-badge nc-badge-neutral',
  'Tarefa': 'nc-badge nc-badge-neutral',
  'Prazo': 'nc-badge nc-badge-neutral'
};

export default function PrioridadesPanel() {
  const { profile } = useAuth();
  const { selectedArea } = useAreaFilter();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [feedbackMsg, setFeedbackMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const officeId = profile?.office_id || profile?.office?.id;
  // Refresh silencioso: mantém os itens na tela enquanto recarrega em background
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  useEffect(() => {
    let mounted = true;

    // Somente as colunas necessárias: casos ativos com prazo definido
    let caseQuery = supabase
      .from('cases')
      .select('id,title,case_type,legal_area,process_number,court,case_value,deadline_date,deadline_type,status,conversations(client_name)')
      .not('deadline_date', 'is', null)
      .neq('status', 'encerrado')
      .neq('status', 'arquivado');
    if (officeId) caseQuery = caseQuery.eq('office_id', officeId);

    // Tarefas pendentes/em andamento com data definida
    let taskQuery = supabase
      .from('tasks')
      .select('id,title,due_date,status')
      .in('status', ['pendente', 'em_andamento'])
      .not('due_date', 'is', null);
    if (officeId) taskQuery = taskQuery.eq('office_id', officeId);

    Promise.allSettled([caseQuery, taskQuery]).then(([casesR, tasksR]) => {
      if (!mounted) return;
      const caseItems = casesR.status === 'fulfilled' && !casesR.value?.error ? (casesR.value.data || []) : [];
      const taskItems = tasksR.status === 'fulfilled' && !tasksR.value?.error ? (tasksR.value.data || []) : [];
      const merged = [
        ...caseItems.map((c) => {
          const haystack = `${c.deadline_type || ''} ${c.title || ''} ${c.case_type || ''}`.toLowerCase();
          const isHearing = haystack.includes('audiência') || haystack.includes('audiencia');
          const isFee = (c.deadline_type || '').toLowerCase().includes('honorar');
          return {
            id: `case-${c.id}`,
            rawId: c.id,
            origin: 'case',
            tipo: isHearing ? 'Audiência' : (isFee ? 'Honorário' : 'Prazo'),
            cliente: c.conversations?.client_name || c.title,
            titulo: c.title,
            legal_area: c.legal_area,
            processo: c.process_number,
            tribunal: c.court,
            valor: Number(c.case_value) || null,
            data: c.deadline_date,
            deadline_type: c.deadline_type || null
          };
        }),
        ...taskItems.map((t) => ({
          id: `task-${t.id}`,
          rawId: t.id,
          origin: 'task',
          tipo: 'Tarefa',
          cliente: t.title,
          titulo: t.title,
          data: t.due_date
        }))
      ];
      setItems(merged);
      [casesR, tasksR].filter((r) => r.status === 'rejected')
        .forEach((r) => safeError('priorities_load_error', r.reason, { component: 'PrioridadesPanel' }));
      if (casesR.status === 'fulfilled' && casesR.value?.error) {
        safeError('priorities_cases_error', casesR.value.error, { component: 'PrioridadesPanel' });
      }
      if (tasksR.status === 'fulfilled' && tasksR.value?.error) {
        safeError('priorities_tasks_error', tasksR.value.error, { component: 'PrioridadesPanel' });
      }
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [refreshKey, officeId]);

  const handleMarcarComoCumprido = async (item) => {
    if (updatingId) return;
    setErrorMsg(null);
    setUpdatingId(item.id);
    try {
      if (item.origin === 'task') {
        const { data, error } = await supabase
          .from('tasks')
          .update({ done: true, status: 'concluida', updated_at: new Date().toISOString() })
          .eq('id', item.rawId)
          .select('id, status, done')
          .maybeSingle();
        if (error || !data || data.status !== 'concluida') {
          throw new Error(error?.message || 'A tarefa não pôde ser atualizada.');
        }
      } else if (item.origin === 'case') {
        const updatePayload = {
          deadline_date: null,
          deadline_type: null,
          expected_deadline_date: item.data,
          expected_deadline_type: item.deadline_type || null,
          updated_at: new Date().toISOString()
        };
        const updatedCase = await apiJson(`/api/cases?id=${item.rawId}`, {
          method: 'PATCH',
          body: JSON.stringify(updatePayload)
        });
        if (!updatedCase || updatedCase.deadline_date !== null) {
          throw new Error('O prazo não foi limpo no servidor.');
        }
      }

      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setFeedbackMsg(`"${item.tipo || 'Prazo'}: ${item.titulo}" cumprido(a) com sucesso! O processo continua ativo.`);
      setTimeout(() => setFeedbackMsg(null), 4000);
    } catch (e) {
      safeError('prioridade_cumprir_error', e, { component: 'PrioridadesPanel' });
      setErrorMsg(e?.message || 'Não foi possível confirmar a baixa no banco. A pendência foi mantida.');
    } finally {
      setUpdatingId(null);
    }
  };

  const groups = useMemo(() => {
    const g = { overdue: [], today: [], week: [] };
    const wantedArea = normalizeLegalArea(selectedArea);
    items
      .filter((i) => i.origin !== 'case' || !wantedArea || normalizeLegalArea(i.legal_area) === wantedArea)
      .forEach((i) => {
      if (!i.data) return;
      const diff = daysUntilDateOnly(i.data);
      if (diff < 0) g.overdue.push(i);
      else if (diff === 0) g.today.push(i);
      else if (diff <= 7) g.week.push(i);
      });
    Object.values(g).forEach((arr) => arr.sort((a, b) => compareDateOnly(a.data, b.data)));
    return g;
  }, [items, selectedArea]);

  const resumo = [
    { key: 'overdue', titulo: 'Itens Atrasados', count: groups.overdue.length, card: groups.overdue.length > 0 ? 'nc-card-overdue' : 'nc-card', label: groups.overdue.length > 0 ? 'text-red-300' : 'text-gray-400', countClass: groups.overdue.length > 0 ? 'text-red-400' : 'text-gray-300', icon: 'warning' },
    { key: 'today', titulo: 'Para Hoje', count: groups.today.length, card: 'nc-card', label: 'text-gray-400', countClass: 'text-gray-100', icon: 'sun' },
    { key: 'week', titulo: 'Próximos 7 Dias', count: groups.week.length, card: 'nc-card', label: 'text-gray-400', countClass: 'text-gray-100', icon: 'calendar' }
  ];

  const renderItem = (i) => (
    <li key={i.id} className="bg-[#1E2022] border border-[#2A2D2F] rounded-lg p-4 hover:border-[var(--office-accent-border)] shadow-sm transition-colors">
      <div className="flex items-start justify-between gap-2 mb-2">
        <p className="text-sm font-semibold text-white truncate flex-1" title={i.titulo}>{i.titulo}</p>
        <div className="flex items-center gap-2">
          <span className={`${TIPO_BADGE[i.tipo] || 'nc-badge nc-badge-neutral'} text-[10px] px-2 py-0.5 rounded font-bold`}>
            {i.tipo}
          </span>
          <button
            onClick={() => handleMarcarComoCumprido(i)}
            disabled={updatingId === i.id}
            className="p-1 rounded text-gray-400 hover:text-gray-100 transition-colors disabled:opacity-50"
            title="Marcar como cumprido"
          >
            <NavIcon name="check" size={16} />
          </button>
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs text-gray-400 mb-1">
        <NavIcon name="calendar" size={14} />
        {formatDateOnlyBR(i.data)}
      </div>
      <div className="flex items-center gap-2 text-xs text-gray-400 mb-1">
        <NavIcon name="user" size={14} />
        {i.cliente}
      </div>
      {i.processo && (
        <div className="flex items-center gap-2 text-[10px] font-mono text-gray-500">
          <NavIcon name="file" size={14} />
          {i.processo}
        </div>
      )}
      {i.valor && (
        <div className="flex items-center gap-1.5 text-xs font-bold text-gray-300 mt-1">
          <NavIcon name="money" size={14} />
          <span>{i.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
        </div>
      )}
      {i.tribunal && <CourtTag value={i.tribunal} className="mt-2" />}
    </li>
  );

  const renderColumn = (titulo, list, accent, testid, icon) => (
    <section className="nc-card rounded-xl p-4 shadow-sm" data-testid={testid}>
      <h3 className={`font-bold text-sm mb-4 flex items-center gap-2 ${accent}`}>
        <NavIcon name={icon} size={15} />
        {titulo} <span className="text-xs text-gray-500 font-normal">({list.length})</span>
      </h3>
      {list.length === 0 ? (
        <p className="text-sm text-gray-400 py-4 text-center">Nenhum item pendente.</p>
      ) : (
        <ul className="space-y-3">{list.map(renderItem)}</ul>
      )}
    </section>
  );

  return (
    <div className="min-h-full bg-[#181A1B] text-gray-100 p-4 md:p-6" data-testid="prioridades-panel">
      <div className="max-w-7xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Prioridades</h1>
          <p className="text-xs text-gray-400 mt-0.5">Gestão automatizada por urgência de prazos e audiências</p>
        </div>

        {/* Banner explicativo */}
        <div className="nc-card rounded-xl p-4 text-xs md:text-sm text-gray-300 flex items-start gap-2">
          <NavIcon name="pin" size={15} className="flex-shrink-0 mt-0.5" />
          <p><span className="font-bold">Como funciona:</span> Os itens são organizados automaticamente por urgência.
          Primeiro aparecem os <span className="text-red-400 font-bold">atrasados</span>, depois os de <span className="font-bold">hoje</span> e por fim os dos <span className="font-bold">próximos 7 dias</span>. Eventos com honorários têm destaque financeiro.</p>
        </div>

        {errorMsg && (
          <div className="nc-alert-danger p-3 rounded-lg text-sm" role="alert">
            {errorMsg}
          </div>
        )}

        {feedbackMsg && (
          <div className="nc-alert-success p-3 rounded-lg text-sm flex items-center gap-2">
            <NavIcon name="check" size={15} className="flex-shrink-0" /> {feedbackMsg}
          </div>
        )}

        {loading ? (
          <div className="space-y-6 animate-pulse">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-5 h-24"></div>
              ))}
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 h-64 space-y-3">
                  <div className="h-4 bg-gray-800 rounded w-1/3"></div>
                  <div className="h-20 bg-[#141516] border border-gray-800/80 rounded-lg"></div>
                  <div className="h-20 bg-[#141516] border border-gray-800/80 rounded-lg"></div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Cards de resumo */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {resumo.map((r) => (
                <div key={r.key} className={`${r.card} rounded-xl p-5 shadow-sm`} data-testid={`summary-${r.key}`}>
                  <div className={`text-3xl font-extrabold ${r.countClass} mb-1`}>{r.count}</div>
                  <div className={`text-xs font-bold ${r.label} flex items-center gap-1.5`}>
                    <NavIcon name={r.icon} size={13} /> {r.titulo}
                  </div>
                </div>
              ))}
            </div>

            {/* Grade de 3 colunas */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {renderColumn('Atrasos', groups.overdue, 'text-red-400', 'group-overdue', 'warning')}
              {renderColumn('Hoje', groups.today, 'text-gray-300', 'group-today', 'pin')}
              {renderColumn('Próximos 7 Dias', groups.week, 'text-gray-300', 'group-week', 'calendar')}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
