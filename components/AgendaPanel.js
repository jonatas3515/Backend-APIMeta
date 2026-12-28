import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import { askGemini } from '../lib/ai';
import { apiJson } from '../lib/apiClient';
import { supabase } from '../lib/supabaseClient';
import useAreaFilter from '../hooks/useAreaFilter';
import { LEGAL_AREAS } from '../lib/legalAreas';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { buildInternalUrl } from '../lib/router';
import { validateInternalNotificationRoute } from '../lib/notificationHelpers';
import ExportButtons from './ExportButtons';
import { useAuth } from '../lib/useAuth';
import { useToast } from '../lib/useToast';
import ConfirmModal from './ConfirmModal';
import { exportAgendaPdf, exportAgendaExcel } from '../lib/export';
import CaseCalendarSync from './CaseCalendarSync';
import CalendarConnectionNotice from './CalendarConnectionNotice';
import NavIcon from './NavIcons';

export default function AgendaPanel() {
  const { office } = useAuth();
  const { addToast } = useToast();
  const router = useRouter();
  const [confirmRegenIcal, setConfirmRegenIcal] = useState(false);
  const [activeTab, setActiveTab] = useState('today');
  const [agenda, setAgenda] = useState({});
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [icalUrl, setIcalUrl] = useState(null);
  const [showIcal, setShowIcal] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [batchSyncing, setBatchSyncing] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [apiError, setApiError] = useState(null);
  const [selectedItems, setSelectedItems] = useState(new Set());
  const { selectedArea, setSelectedArea } = useAreaFilter();
  const [filters, setFilters] = useState({
    legal_area: '',
    municipality: '',
    agency: '',
    priority: ''
  });

  useEffect(() => {
    setFilters((prev) => ({ ...prev, legal_area: selectedArea }));
  }, [selectedArea]);

  useKeyboardShortcuts([
    { keys: ['p'], handler: () => setActiveTab('past') },
    { keys: ['h'], handler: () => setActiveTab('today') },
    { keys: ['7'], handler: () => setActiveTab('week') },
    { keys: ['3', '0'], handler: () => setActiveTab('month') },
    { keys: ['9', '0'], handler: () => setActiveTab('quarter') }
  ]);

  useEffect(() => {
    fetchAgenda();
  }, [activeTab, filters]);

  useEffect(() => {
    if (showIcal && !icalUrl) {
      fetchIcalUrl();
    }
    if (showIcal) {
      fetchIntegrations();
    }
  }, [showIcal]);

  const fetchAgenda = async () => {
    setLoading(true);
    setApiError(null);
    setSelectedItems(new Set());
    try {
      const params = new URLSearchParams();
      params.append('range', activeTab);
      if (filters.legal_area) params.append('legal_area', filters.legal_area);
      if (filters.municipality) params.append('municipality', filters.municipality);
      if (filters.agency) params.append('agency', filters.agency);
      if (filters.priority) params.append('priority', filters.priority);

      const data = await apiJson(`/api/agenda?${params.toString()}`);
      setAgenda(data || []);
    } catch (error) {
      console.error('[AGENDA] Erro ao buscar:', error);
      setApiError('Erro de conexão ao carregar agenda');
    } finally {
      setLoading(false);
    }
  };

  const generateSummary = async () => {
    setGeneratingSummary(true);
    try {
      const data = await apiJson('/api/agenda', {
        method: 'POST',
        body: JSON.stringify({
          action: 'summary',
          range: activeTab,
          legal_area: filters.legal_area
        })
      });

      setSummary((data && data.summary) || '');
    } catch (error) {
      console.error('[AGENDA] Erro ao gerar resumo:', error);
      addToast('Erro ao gerar resumo', 'error');
    } finally {
      setGeneratingSummary(false);
    }
  };

  const copyToClipboard = () => {
    if (summary) {
      navigator.clipboard.writeText(summary);
      addToast('Resumo copiado!', 'success');
    }
  };

  const fetchIntegrations = async () => {
    try {
      const data = await apiJson('/api/calendar-integrations');
      const google = (data?.integrations || []).find(i => i.provider === 'google' && i.is_active);
      setGoogleConnected(!!google);
    } catch (error) {
      setGoogleConnected(false);
    }
  };

  const handleSyncAll = async () => {
    setBatchSyncing(true);
    setApiError(null);
    try {
      const data = await apiJson('/api/calendar-integrations/sync-batch', {
        method: 'POST',
        body: JSON.stringify({ provider: 'google', days: 60 })
      });
      const failedNote = data.failedCount > 0 ? ` (${data.failedCount} falha(s))` : '';
      addToast(`${data.syncedCount || 0} prazo(s)/evento(s) sincronizados com o Google Calendar${failedNote}.`, data.failedCount > 0 ? 'error' : 'success');
    } catch (error) {
      console.error('[AGENDA] Erro na sincronização em lote:', error);
      setApiError('Erro na sincronização em lote. Verifique a conexão com o Google Calendar.');
    } finally {
      setBatchSyncing(false);
    }
  };

  const fetchIcalUrl = async () => {
    try {
      const data = await apiJson('/api/calendar-integrations/ical-token');
      setIcalUrl((data && data.icalUrl) || '');
    } catch (error) {
      console.error('[AGENDA] Erro ao buscar iCal:', error);
    }
  };

  const handleCopyIcal = () => {
    if (icalUrl) {
      navigator.clipboard.writeText(icalUrl).then(() => addToast('Link iCal copiado!', 'success'));
    }
  };

  const handleRegenerateIcal = () => setConfirmRegenIcal(true);

  const doRegenerateIcal = async () => {
    try {
      const data = await apiJson('/api/calendar-integrations/ical-token', {
        method: 'POST'
      });

      setIcalUrl((data && data.icalUrl) || '');
    } catch (error) {
      console.error('[AGENDA] Erro ao gerar iCal:', error);
      addToast('Erro ao gerar link iCal', 'error');
    }
  };

  const isSafeId = (id) => typeof id === 'string' && id.trim() && id.length <= 100;

  const handleItemClick = (item) => {
    const itemType = item.item_type;
    const conversationId = item.conversation_id;
    const caseId = item.case_id;
    const eventId = item.event_id;

    let url = null;
    if (itemType === 'reminder' && isSafeId(conversationId)) {
      url = buildInternalUrl({ tab: 'chat', conversationId, reminderId: item.id });
    } else if ((itemType === 'case_deadline' || (itemType === 'reminder' && isSafeId(caseId))) && isSafeId(caseId)) {
      url = buildInternalUrl({ tab: 'cases', caseId, reminderId: item.id });
    } else if ((itemType === 'case_event' || (itemType === 'reminder' && isSafeId(eventId))) && isSafeId(eventId)) {
      url = buildInternalUrl({ tab: 'agenda', eventId, reminderId: item.id });
    }

    if (url && validateInternalNotificationRoute(url)) {
      router.push(url);
    }
  };

  const toggleSelectedItem = (item) => {
    const key = `${item.item_type}:${item.case_id}`;
    setSelectedItems((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSyncSelected = async () => {
    if (selectedItems.size === 0) return;

    // Coleta itens selecionados
    const selected = [];
    Object.values(agenda.by_day || {}).forEach((dayItems) => {
      dayItems.forEach((item) => {
        const key = `${item.item_type}:${item.case_id}`;
        if (selectedItems.has(key) && item.item_type === 'case_deadline') {
          selected.push({ eventId: item.case_id, table: 'cases', title: item.title });
        }
      });
    });

    if (selected.length === 0) {
      setApiError('Selecione apenas prazos de casos para sincronização em lote.');
      return;
    }

    setSyncing(true);
    setApiError(null);
    let success = 0;
    let failed = 0;

    for (const { eventId, table, title } of selected) {
      try {
        await apiJson('/api/calendar-integrations/sync-event', {
          method: 'POST',
          body: JSON.stringify({
            event_id: eventId,
            internal_table: table,
            provider: 'google',
            action: 'sync'
          })
        });

        success++;
      } catch (error) {
        failed++;
        console.error(`[AGENDA] Erro ao sincronizar ${title}:`, error);
      }
    }

    setSyncing(false);
    setSelectedItems(new Set());

    if (failed > 0) {
      setApiError(`${success} sincronizado(s), ${failed} falha(s). Verifique a conexão com o Google Calendar.`);
    } else {
      setApiError(null);
      addToast(`${success} prazo(s) sincronizado(s) com sucesso.`, 'success');
    }
  };

  const getPriorityColor = (priority) => {
    switch (priority) {
      case 'alta':
        return 'border-l-4 border-l-red-500 bg-[#1E2022] text-gray-100 border border-[#2A2D2F]';
      case 'media':
        return 'border-l-4 border-l-amber-500 bg-[#1E2022] text-gray-100 border border-[#2A2D2F]';
      case 'baixa':
        return 'border-l-4 border-l-blue-500 bg-[#1E2022] text-gray-100 border border-[#2A2D2F]';
      default:
        return 'border-l-4 border-l-slate-600 bg-[#1E2022] text-gray-100 border border-[#2A2D2F]';
    }
  };

  const getPriorityDot = (priority) => {
    switch (priority) {
      case 'alta':
        return 'bg-red-500';
      case 'media':
        return 'bg-amber-500';
      case 'baixa':
        return 'bg-blue-500';
      default:
        return 'bg-slate-500';
    }
  };

  const getItemTypeIcon = (itemType) => {
    switch (itemType) {
      case 'case_deadline':
        return 'gavel';
      case 'reminder':
        return 'bell';
      case 'case_event':
        return 'calendar';
      default:
        return 'pin';
    }
  };

  const formatDate = (dateStr) => {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('pt-BR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };

  return (
    <div className="w-full bg-[#1B1D1E] rounded-xl border border-gray-800 text-gray-100 shadow-sm">
      {/* Header */}
      <div className="border-b border-gray-800 p-4">
        <h2 className="text-xl sm:text-2xl font-bold mb-2 sm:mb-4 text-white flex items-center gap-2"><NavIcon name="calendar" size={20} /> Agenda</h2>
        <div className="flex gap-2 flex-wrap mb-4">
          <button
            onClick={() => setActiveTab('past')}
            className={`px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-bold transition flex items-center gap-1.5 ${
              activeTab === 'past'
                ? 'nc-btn-accent shadow-sm'
                : 'bg-[#1E2022] text-gray-300 hover:text-white border border-[#2A2D2F]'
            }`}
            title="Mostrar prazos e compromissos que já passaram ou estão vencidos (Atalho: P)"
          >
            <NavIcon name="back" size={13} /> Já Passados
          </button>
          <button
            onClick={() => setActiveTab('today')}
            className={`px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-bold transition flex items-center gap-1.5 ${
              activeTab === 'today'
                ? 'nc-btn-accent shadow-sm font-bold'
                : 'bg-[#1E2022] text-gray-300 hover:text-white border border-[#2A2D2F]'
            }`}
            title="Prazos e compromissos de hoje (Atalho: H)"
          >
            <NavIcon name="clock" size={13} /> Hoje
          </button>
          <button
            onClick={() => setActiveTab('week')}
            className={`px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-bold transition flex items-center gap-1.5 ${
              activeTab === 'week'
                ? 'nc-btn-accent shadow-sm font-bold'
                : 'bg-[#1E2022] text-gray-300 hover:text-white border border-[#2A2D2F]'
            }`}
            title="Prazos para os próximos 7 dias (Atalho: 7)"
          >
            <NavIcon name="calendar" size={13} /> Próximos 7 dias
          </button>
          <button
            onClick={() => setActiveTab('month')}
            className={`px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-bold transition flex items-center gap-1.5 ${
              activeTab === 'month'
                ? 'nc-btn-accent shadow-sm font-bold'
                : 'bg-[#1E2022] text-gray-300 hover:text-white border border-[#2A2D2F]'
            }`}
            title="Prazos para os próximos 30 dias (Atalho: 3 0)"
          >
            <NavIcon name="chart" size={13} /> Próximos 30 dias
          </button>
          <button
            onClick={() => setActiveTab('quarter')}
            className={`px-3.5 py-1.5 rounded-lg text-xs md:text-sm font-bold transition flex items-center gap-1.5 ${
              activeTab === 'quarter'
                ? 'nc-btn-accent shadow-sm font-bold'
                : 'bg-[#1E2022] text-gray-300 hover:text-white border border-[#2A2D2F]'
            }`}
            title="Prazos para os próximos 90 dias (Atalho: 9 0)"
          >
            <NavIcon name="tasks" size={13} /> Próximos 90 dias
          </button>
        </div>

        {apiError && (
          <div className="mb-4 p-3 bg-red-100 border border-red-300 rounded text-red-800 text-sm">
            {apiError}
          </div>
        )}

        {/* Filtros */}
        <div className="grid grid-cols-2 gap-2 mb-4">
          <select
            value={filters.legal_area}
            onChange={(e) => setSelectedArea(e.target.value)}
            className="px-3 py-1.5 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-sm text-gray-200 focus:outline-none focus:border-nc-yellow"
          >
            <option value="">Todas as áreas</option>
            {LEGAL_AREAS.map((area) => (
              <option key={area.value} value={area.value}>{area.label}</option>
            ))}
          </select>
          <select
            value={filters.priority}
            onChange={(e) => setFilters({ ...filters, priority: e.target.value })}
            className="px-3 py-1.5 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-sm text-gray-200 focus:outline-none focus:border-nc-yellow"
          >
            <option value="">Todas as prioridades</option>
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa</option>
          </select>
        </div>

        {/* Botões de resumo e exportação */}
        <div className="flex flex-wrap gap-3 items-center">
          <button
            onClick={generateSummary}
            disabled={generatingSummary}
            className="px-4 py-2 nc-btn-accent rounded-lg disabled:opacity-50 text-sm font-bold shadow-sm transition inline-flex items-center gap-1.5"
          >
            <NavIcon name={generatingSummary ? 'hourglass' : 'sparkles'} size={14} />
            {generatingSummary ? 'Gerando...' : 'Gerar Resumo com IA'}
          </button>

          <ExportButtons
            disabled={loading}
            onPdf={() => {
              if ((agenda.total_items || 0) === 0) {
                setApiError('Não há eventos para exportar neste período');
                return;
              }
              setApiError(null);
              exportAgendaPdf({ agenda, filters, officeName: office?.name });
            }}
            onExcel={() => {
              if ((agenda.total_items || 0) === 0) {
                setApiError('Não há eventos para exportar neste período');
                return;
              }
              setApiError(null);
              exportAgendaExcel({ agenda, filters });
            }}
          />

          <div className="flex items-center gap-2 ml-auto">
            <label className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showIcal}
                onChange={(e) => setShowIcal(e.target.checked)}
                className="rounded border-[#2A2D2F]"
              />
              Mostrar opções de calendário externo (iCal e Google)
            </label>
          </div>
        </div>

        {showIcal && (
          <div className="mt-4 p-3 bg-[#1E2022] border border-[#2A2D2F] rounded">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between">
              <div className="text-sm text-gray-200">
                <strong>Assinatura iCal</strong>
                {icalUrl && (
                  <p className="break-all text-xs text-gray-400 mt-1">{icalUrl}</p>
                )}
              </div>
              <div className="flex gap-2 flex-wrap">
                <button
                  onClick={handleCopyIcal}
                  disabled={!icalUrl}
                    className="px-3 py-1.5 text-sm nc-btn-accent rounded disabled:opacity-50 font-semibold"
                >
                  Copiar link iCal
                </button>
                <button
                  onClick={handleRegenerateIcal}
                  className="px-3 py-1.5 text-sm nc-btn rounded font-semibold transition"
                >
                  Novo link
                </button>
                <button
                  onClick={handleSyncSelected}
                  disabled={syncing || selectedItems.size === 0}
                  className="px-3 py-1.5 text-sm nc-btn-accent rounded disabled:opacity-50 font-semibold"
                >
                  {syncing ? 'Sincronizando...' : `Sincronizar selecionados (${selectedItems.size})`}
                </button>
                {googleConnected && (
                  <button
                    onClick={handleSyncAll}
                    disabled={batchSyncing}
                    className="px-3 py-1.5 text-sm nc-btn-accent rounded disabled:opacity-50 font-semibold"
                  >
                    {batchSyncing ? 'Sincronizando...' : 'Sincronizar Todos os Prazos'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Resumo */}
      {summary && (
        <div className="p-4 bg-[#1E2022] border-b border-[#2A2D2F]">
          <div className="flex justify-between items-start mb-2">
            <h3 className="font-bold text-gray-100 flex items-center gap-1.5"><NavIcon name="note" size={14} /> Resumo da Agenda</h3>
            <button
              onClick={copyToClipboard}
              className="text-xs nc-btn px-2 py-1 rounded inline-flex items-center gap-1 font-semibold"
            >
              <NavIcon name="copy" size={11} /> Copiar
            </button>
          </div>
          <p className="text-sm text-gray-300">{summary}</p>
        </div>
      )}

      {/* Conteúdo */}
      <div className="p-4">
        {loading ? (
          <p className="text-center text-gray-500">Carregando agenda...</p>
        ) : Object.keys(agenda.by_day || {}).length === 0 ? (
          <p className="text-center text-gray-500">Nenhum prazo ou lembrete para este período</p>
        ) : (
          <div className="space-y-6">
            <CalendarConnectionNotice />
            {Object.entries(agenda.by_day || {})
              .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
              .map(([date, items]) => (
                <div key={date} className="border border-gray-800 rounded-xl p-3 sm:p-4 bg-[#181A1B]">
                  <h3 className="font-bold text-base sm:text-lg mb-3 text-white flex items-center justify-between flex-wrap gap-2">
                    <span>{formatDate(date)}</span>
                    <span className="text-xs sm:text-sm text-gray-400 font-normal">
                      ({items.length} {items.length === 1 ? 'item' : 'itens'})
                    </span>
                  </h3>

                  <div className="space-y-3">
                    {items.map((item, idx) => (
                      <div
                        key={idx}
                        className={`p-3 sm:p-4 rounded-lg flex flex-col md:flex-row justify-between items-start gap-3 w-full ${getPriorityColor(item.priority)}`}
                      >
                        <div className="w-full flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1.5" data-testid="agenda-item" data-item-type={item.item_type} data-item-id={item.case_id || item.event_id || item.conversation_id || item.id}>
                            <span className="text-base flex-shrink-0 text-gray-300"><NavIcon name={getItemTypeIcon(item.item_type)} size={15} /></span>
                            <span
                              className="font-semibold cursor-pointer hover:underline text-white text-sm sm:text-base break-words"
                              onClick={() => handleItemClick(item)}
                              data-testid="agenda-item-title"
                            >
                              {item.title}
                            </span>
                            {item.event_type && (
                              <span className="text-xs bg-gray-800/80 border border-gray-700 text-gray-300 px-2 py-0.5 rounded break-words">
                                {item.event_type}
                              </span>
                            )}
                          </div>

                          <div className="text-xs space-y-1 text-gray-400 mt-2">
                            {item.legal_area && (
                              <p>
                                <strong className="text-gray-300">Área:</strong> {item.legal_area}
                              </p>
                            )}
                            {item.case_type && (
                              <p>
                                <strong className="text-gray-300">Tipo:</strong> {item.case_type}
                              </p>
                            )}
                            {item.municipality && (
                              <p>
                                <strong className="text-gray-300">Município:</strong> {item.municipality}
                              </p>
                            )}
                            {item.event_time && (
                              <p>
                                <strong className="text-gray-300">Horário:</strong> {item.event_time}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="w-full md:w-auto md:min-w-[220px] md:max-w-xs flex flex-col md:items-end justify-between pt-2.5 md:pt-0 border-t md:border-t-0 border-gray-800/80 text-left md:text-right">
                          <div className="flex items-center justify-between md:justify-end gap-2 w-full mb-1">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs text-gray-400 hover:text-gray-200">
                              <input
                                type="checkbox"
                                checked={selectedItems.has(`${item.item_type}:${item.case_id}`)}
                                onChange={() => toggleSelectedItem(item)}
                                className="h-4 w-4 rounded border-[#2A2D2F] accent-[var(--office-accent)]"
                                title="Selecionar para sincronização em lote"
                              />
                              <span className="md:hidden">Selecionar</span>
                            </label>
                            <div className="flex items-center gap-1">
                              <span className={`w-2.5 h-2.5 rounded-full inline-block ${getPriorityDot(item.priority)}`} />
                              <span className="text-xs font-semibold capitalize text-gray-300">{item.priority}</span>
                            </div>
                          </div>
                          <div className="w-full mt-1.5">
                            <CaseCalendarSync
                              eventId={item.internal_id || item.case_id}
                              table={
                                item.item_type === 'case_deadline'
                                  ? 'cases'
                                  : item.item_type === 'reminder'
                                  ? 'chat_reminders'
                                  : 'case_events'
                              }
                              deadlineDate={item.event_date}
                              title={item.title}
                              internalUpdatedAt={item.internal_updated_at}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* Estatísticas */}
      {agenda.total_items > 0 && (
        <div className="p-4 border-t border-gray-800 bg-[#181A1B]">
          <p className="text-sm text-gray-400">
            <strong>Total:</strong> {agenda.total_items} {agenda.total_items === 1 ? 'item' : 'itens'} no período
          </p>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmRegenIcal}
        title="Gerar novo link iCal"
        confirmText="Gerar novo link"
        onCancel={() => setConfirmRegenIcal(false)}
        onConfirm={() => { setConfirmRegenIcal(false); doRegenerateIcal(); }}
      >
        <p>O link iCal atual será <strong>invalidado</strong>. Calendários que o utilizam precisarão ser atualizados com o novo link.</p>
      </ConfirmModal>
    </div>
  );
}
