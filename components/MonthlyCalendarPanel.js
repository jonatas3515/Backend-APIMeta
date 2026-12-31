import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { supabase } from '../lib/supabaseClient';
import { safeError } from '../lib/safeLogger';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import useAreaFilter from '../hooks/useAreaFilter';
import { normalizeLegalArea } from '../lib/legalAreas';
import AgendaPanel from './AgendaPanel';
import SchedulingSettingsPanel from './SchedulingSettingsPanel';
import { parseDateOnlyLocal } from '../lib/dateOnly';
import { buildBirthdayDefault } from '../lib/officeDefaults';
import { namedHolidaysForYear } from '../lib/legalDeadlineCalendar';
import NavIcon from './NavIcons';


const MONTH_NAMES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const WEEK_DAYS = ['DOM','SEG','TER','QUA','QUI','SEX','SÁB'];

export function formatSalutationName(fullName) {
  if (!fullName || typeof fullName !== 'string') return 'Cliente';
  const rawWords = fullName.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return 'Cliente';

  const toTitleCase = (str) => {
    if (!str) return '';
    return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
  };

  const words = rawWords.map(toTitleCase);
  if (words.length === 1) return words[0];

  const firstNormalized = words[0]
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // Prefixos comuns no Brasil que formam nomes compostos (ex.: João Pedro, João Lucas, Antonio Miguel, Ana Maria)
  const compoundStarters = new Set([
    'joao', 'jose', 'ana', 'maria', 'antonio', 'pedro',
    'luiz', 'luis', 'carlos', 'vitor', 'victor', 'paulo',
    'marcos', 'davi', 'david', 'lucas', 'arthur', 'artur', 'enzo'
  ]);

  const prepositions = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

  if (compoundStarters.has(firstNormalized) && words.length > 1) {
    const secondLower = words[1].toLowerCase();
    if (!prepositions.has(secondLower)) {
      return `${words[0]} ${words[1]}`;
    }
  }

  return words[0];
}

export function getWhatsAppSendUrl(phone, text) {
  const cleanPhone = (phone || '').replace(/\D/g, '');
  const encoded = encodeURIComponent(text);
  // No mobile, api.whatsapp.com dispara o app nativo diretamente.
  // No desktop, web.whatsapp.com evita o redirecionador do wa.me que corrompe emojis UTF-8 em .
  if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    return `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encoded}`;
  }
  return `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encoded}`;
}

export default function MonthlyCalendarPanel({ initialView = 'unificado' }) {
  // Modo de exibição: 'unificado' (ambos na mesma tela), 'calendar' (só grade), 'agenda' (só lista)
  const [viewMode, setViewMode] = useState(() => {
    if (initialView === 'agenda') return 'agenda';
    if (initialView === 'calendar') return 'calendar';
    return 'unificado';
  });

  const [cursor, setCursor] = useState(() => new Date());
  const { selectedArea } = useAreaFilter();
  const [cases, setCases] = useState([]);
  const [birthdays, setBirthdays] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [availBlocks, setAvailBlocks] = useState([]);
  const [office, setOffice] = useState(null);
  const [birthdayTemplate, setBirthdayTemplate] = useState(null);
  const [selectedDay, setSelectedDay] = useState(() => new Date());
  const [feedbackMsg, setFeedbackMsg] = useState(null);
  const [isMobile, setIsMobile] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      setIsMobile(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const rangeStart = `${year}-${String(month + 1).padStart(2, '0')}-01T00:00:00-03:00`;
    const rangeEnd = `${year}-${String(month + 1).padStart(2, '0')}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, '0')}T23:59:59-03:00`;
    Promise.allSettled([
      apiJson('/api/cases'),
      apiJson('/api/conversations').catch(() => []),
      apiJson('/api/office/current').catch(() => null),
      apiJson(`/api/appointments?start=${encodeURIComponent(rangeStart)}&end=${encodeURIComponent(rangeEnd)}`).catch(() => null),
      apiJson('/api/availability/blocks').catch(() => null)
    ]).then(([casesR, convsR, officeR, apptsR, blocksR]) => {
      if (!mounted) return;
      if (casesR.status === 'fulfilled') setCases(casesR.value || []);
      const convList = convsR.status === 'fulfilled' && Array.isArray(convsR.value) ? convsR.value : [];
      const convBdays = convList
        .filter((c) => Boolean(c.birth_or_foundation_date))
        .map((c) => ({ ...c, phone: c.client_phone || c.phone }));
      const allBdays = convBdays;
      const seen = new Set();
      const uniqueBdays = [];
      for (const b of allBdays) {
        const normPhone = (b.phone || b.client_phone || '').replace(/\D/g, '');
        const normName = (b.client_name || b.name || '').trim().toLowerCase();
        const dateKey = (b.birth_or_foundation_date || '').slice(0, 10);
        const uniqueKey = normPhone ? `${normPhone}_${dateKey}` : `${normName}_${dateKey}`;
        if (!uniqueKey || seen.has(uniqueKey)) continue;
        seen.add(uniqueKey);
        uniqueBdays.push(b);
      }
      setBirthdays(uniqueBdays);
      const officeData = officeR.status === 'fulfilled' ? (officeR.value?.data || officeR.value) : null;
      if (officeData) {
        setOffice(officeData);
        const tpl = officeData.birthday_message || officeData.birthday_message_template;
        if (tpl) setBirthdayTemplate(tpl);
      }
      if (apptsR.status === 'fulfilled') setAppointments(apptsR.value?.appointments || []);
      if (blocksR.status === 'fulfilled') setAvailBlocks(blocksR.value?.blocks || []);
      [casesR, convsR, officeR].filter((r) => r.status === 'rejected')
        .forEach((r) => safeError('calendar_load_error', r.reason, { component: 'MonthlyCalendarPanel' }));
    });
    return () => { mounted = false; };
  }, [refreshKey, year, month]);

  const parseLocalDate = (dateStr) => parseDateOnlyLocal(dateStr);

  const cells = useMemo(() => {
    const first = new Date(year, month, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const grid = [];
    for (let i = 0; i < startOffset; i++) grid.push(null);
    for (let d = 1; d <= daysInMonth; d++) grid.push(new Date(year, month, d));
    return grid;
  }, [year, month]);

  const deadlinesByDay = useMemo(() => {
    const map = {};
    const wantedArea = normalizeLegalArea(selectedArea);
    cases.forEach((c) => {
      if (!c.deadline_date || c.status === 'encerrado' || c.status === 'arquivado') return;
      if (wantedArea && normalizeLegalArea(c.legal_area) !== wantedArea) return;
      const d = parseLocalDate(c.deadline_date);
      if (!d || isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      (map[key] = map[key] || []).push(c);
    });
    return map;
  }, [cases, selectedArea]);

  const birthdaysByDay = useMemo(() => {
    const map = {};
    birthdays.forEach((b) => {
      if (!b.birth_or_foundation_date) return;
      try {
        const parts = b.birth_or_foundation_date.split('-');
        if (parts.length >= 3) {
          const m = parseInt(parts[1], 10) - 1;
          const day = parseInt(parts[2].slice(0, 2), 10);
          const key = `${m}-${day}`;
          (map[key] = map[key] || []).push(b);
        }
      } catch (_) {}
    });
    return map;
  }, [birthdays]);

  // Agendamentos por dia civil em America/Sao_Paulo
  const appointmentsByDay = useMemo(() => {
    const map = {};
    appointments.forEach((a) => {
      if (!a.starts_at) return;
      const parts = new Date(a.starts_at)
        .toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
        .split('-');
      const key = `${Number(parts[0])}-${Number(parts[1]) - 1}-${Number(parts[2])}`;
      (map[key] = map[key] || []).push(a);
    });
    return map;
  }, [appointments]);

  // Dias com bloqueio de agenda (inclui feriados locais recorrentes por mes/dia)
  const blockedDayKeys = useMemo(() => {
    const keys = new Set();
    const markRange = (start, end) => {
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
      let guard = 0;
      while (cur <= last && guard < 370) {
        keys.add(`${cur.getFullYear()}-${cur.getMonth()}-${cur.getDate()}`);
        cur.setDate(cur.getDate() + 1);
        guard += 1;
      }
    };
    availBlocks.forEach((b) => {
      const s = new Date(b.starts_at);
      const e = new Date(b.ends_at);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return;
      markRange(s, e);
      if (b.recurs_yearly) {
        // Mesma faixa de mes/dia no ano exibido
        const ys = new Date(year, s.getMonth(), s.getDate(), s.getHours(), s.getMinutes());
        const ye = new Date(year, e.getMonth(), e.getDate(), e.getHours(), e.getMinutes());
        markRange(ys, ye);
      }
    });
    return keys;
  }, [availBlocks, year]);

  const prev = () => setCursor(new Date(year, month - 1, 1));
  const next = () => setCursor(new Date(year, month + 1, 1));
  const goToday = () => {
    const now = new Date();
    setCursor(now);
    setSelectedDay(now);
  };

  const today = new Date();
  const todayKey = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
  const selectedKey = `${selectedDay.getFullYear()}-${selectedDay.getMonth()}-${selectedDay.getDate()}`;
  const selectedBdayKey = `${selectedDay.getMonth()}-${selectedDay.getDate()}`;

  const selectedDeadlines = deadlinesByDay[selectedKey] || [];
  const selectedBirthdays = birthdaysByDay[selectedBdayKey] || [];
  const selectedAppointments = appointmentsByDay[selectedKey] || [];
  const selectedBlocked = blockedDayKeys.has(selectedKey);

  const feriadosAno = useMemo(() => namedHolidaysForYear(year), [year]);

  const monthFeriados = useMemo(() => {
    const list = [];
    Object.entries(feriadosAno).forEach(([iso, name]) => {
      const [, m, d] = iso.split('-').map(Number);
      if (m - 1 === month) {
        list.push({ day: d, name });
      }
    });
    return list.sort((a, b) => a.day - b.day);
  }, [feriadosAno, month]);

  const handleMarcarCumprido = async (caseItem) => {
    try {
      const data = await apiJson(`/api/cases?id=${caseItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          deadline_date: null,
          deadline_type: null,
          expected_deadline_date: caseItem.deadline_date || null,
          expected_deadline_type: caseItem.deadline_type || null
        })
      }).catch((error) => null);

      if (!data || data.deadline_date !== null) {
        setFeedbackMsg({ type: 'error', text: 'Não foi possível confirmar a baixa (o prazo pode ter sido alterado por outro usuário).' });
        setTimeout(() => setFeedbackMsg(null), 5000);
        return;
      }

      setCases((prev) => prev.map((c) => (c.id === caseItem.id ? { ...c, deadline_date: null, deadline_type: null } : c)));
      setFeedbackMsg({ type: 'success', text: `Audiência/prazo de "${caseItem.title}" marcado como cumprido! O processo permanece ativo.` });
      setTimeout(() => setFeedbackMsg(null), 4000);
    } catch (e) {
      safeError('calendar_cumprir_error', e, { component: 'MonthlyCalendarPanel' });
      setFeedbackMsg({ type: 'error', text: 'Erro ao confirmar a baixa do prazo no banco. A pendência foi mantida.' });
      setTimeout(() => setFeedbackMsg(null), 5000);
    }
  };

  return (
    <div className="p-4 md:p-6 bg-[#181A1B] text-gray-100 min-h-full" data-testid="monthly-calendar-panel">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header Unificado & Seletor de Modo */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-800">
          <div>
            <h1 className="text-xl md:text-2xl font-bold flex items-center gap-2 text-white">
              <NavIcon name="calendar" size={20} /> Calendário & Agenda de Prazos
            </h1>
            <p className="text-xs text-gray-400 mt-0.5">
              Visualização integrada da grade mensal, aniversariantes do escritório e prazos da agenda detalhada
            </p>
          </div>

          <div className="flex items-center gap-1.5 bg-[#1B1D1E] p-1 rounded-xl border border-gray-800 text-xs">
            <button
              onClick={() => setViewMode('unificado')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                viewMode === 'unificado'
                  ? 'nc-btn-accent shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800/40'
              }`}
              title="Exibe o calendário mensal em cima e a lista da agenda logo abaixo"
              data-testid="cal-view-unificado"
            >
              <NavIcon name="sparkles" size={12} /> Visão Unificada
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                viewMode === 'calendar'
                  ? 'nc-btn-accent shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800/40'
              }`}
              data-testid="cal-view-calendar"
            >
              <NavIcon name="calendar" size={12} /> Grade Mensal
            </button>
            <button
              onClick={() => setViewMode('agenda')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                viewMode === 'agenda'
                  ? 'nc-btn-accent shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800/40'
              }`}
              data-testid="cal-view-agenda"
            >
              <NavIcon name="tasks" size={12} /> Agenda & Prazos
            </button>
            <button
              onClick={() => setViewMode('horarios')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                viewMode === 'horarios'
                  ? 'nc-btn-accent shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800/40'
              }`}
              title="Grade semanal de atendimento, bloqueios e agendamentos"
              data-testid="cal-view-horarios"
            >
              <NavIcon name="clock" size={12} /> Horários & Agendamentos
            </button>
          </div>
        </div>

        {/* FEEDBACK DE AÇÃO */}
        {feedbackMsg && (
          <div className={`p-3 rounded-lg text-sm font-medium animate-fadeIn border ${feedbackMsg.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-700'}`}>
            {feedbackMsg.text}
          </div>
        )}

        {/* 1. SEÇÃO DO CALENDÁRIO MENSAL (exibido no modo unificado ou no modo calendar) */}
        {(viewMode === 'unificado' || viewMode === 'calendar') && (
          <section id="grade-mensal" className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
              {/* Grade mensal */}
              <div className="lg:col-span-3 bg-[#1B1D1E] rounded-xl border border-gray-800 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4 bg-[#1E2022] border-b border-gray-800 text-gray-100 rounded-t-lg -m-5 mb-5 px-5 py-3">
                  <h2 className="text-lg font-bold capitalize text-white flex items-center gap-2">
                    <NavIcon name="calendar" size={16} /> {MONTH_NAMES[month]} {year}
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => setCursor(new Date(year - 1, month, 1))} className="px-2.5 py-1 rounded nc-btn text-xs font-bold" title="Ano anterior">«</button>
                    <button onClick={prev} className="px-2.5 py-1 rounded nc-btn text-xs font-bold" title="Mês anterior">‹</button>
                    <button onClick={goToday} className="px-2.5 py-1 rounded nc-btn-accent text-xs font-bold shadow-sm">Hoje</button>
                    <button onClick={next} className="px-2.5 py-1 rounded nc-btn text-xs font-bold" title="Próximo mês">›</button>
                    <button onClick={() => setCursor(new Date(year + 1, month, 1))} className="px-2.5 py-1 rounded nc-btn text-xs font-bold" title="Próximo ano">»</button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-bold text-gray-400 mb-2 uppercase">
                  {WEEK_DAYS.map((d) => <div key={d}>{d}</div>)}
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {cells.map((day, idx) => {
                    if (!day) return <div key={`e-${idx}`} className="min-h-[46px] sm:min-h-[85px] bg-gray-800/20 rounded-lg border border-transparent" />;
                    const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
                    const bdayKey = `${day.getMonth()}-${day.getDate()}`;
                    const feriado = feriadosAno[`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`];
                    const dayCases = deadlinesByDay[key] || [];
                    const dayBdays = birthdaysByDay[bdayKey] || [];
                    const dayAppts = appointmentsByDay[key] || [];
                    const dayBlocked = blockedDayKeys.has(key);
                    const isToday = key === todayKey;
                    const isSelected = key === selectedKey;
                    const isSunday = day.getDay() === 0;

                    return (
                      <div
                        key={key}
                        onClick={() => setSelectedDay(day)}
                        className={`min-h-[46px] sm:min-h-[85px] p-1 sm:p-1.5 rounded-lg border text-xs cursor-pointer transition-all ${
                          isSelected
                            ? 'border-yellow-500 bg-yellow-950/40 ring-1 ring-yellow-400'
                            : isToday
                            ? 'border-yellow-500/80 bg-yellow-950/20'
                            : dayBlocked
                            ? 'border-orange-900/60 bg-orange-950/20'
                            : feriado
                            ? 'border-red-900/50 bg-red-950/20'
                            : isSunday
                            ? 'border-red-900/50 bg-[#1E2022] hover:border-red-800/80'
                            : 'border-[#2A2D2F] bg-[#1E2022] hover:border-gray-700'
                        }`}
                        data-testid={isToday ? 'calendar-today' : undefined}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className={`text-[11px] font-bold ${
                            isToday
                              ? 'text-yellow-400 font-extrabold'
                              : feriado
                              ? 'text-red-400 font-extrabold'
                              : 'text-gray-300 font-bold'
                          }`}>
                            {day.getDate()}
                          </span>
                          <span className="flex items-center gap-0.5">
                            {dayAppts.length > 0 && (
                              <span className="text-[9px] font-bold nc-badge nc-badge-blue px-1 py-0.5 rounded inline-flex items-center gap-0.5" title={`${dayAppts.length} atendimento(s)`}>
                                ({dayAppts.length}) <NavIcon name="user" size={9} />
                              </span>
                            )}
                            {dayBdays.length > 0 && (
                              <span className="text-[9px] font-bold nc-badge nc-badge-emerald px-1 py-0.5 rounded inline-flex items-center gap-0.5">
                                ({dayBdays.length}) <NavIcon name="cake" size={9} />
                              </span>
                            )}
                          </span>
                        </div>

                        {feriado && (
                          <p className="hidden sm:block text-[9px] text-red-400 font-semibold leading-tight line-clamp-1 mb-0.5" title={feriado}>
                            {feriado}
                          </p>
                        )}
                        {dayBlocked && !feriado && (
                          <p className="hidden sm:block text-[9px] text-orange-400 font-semibold leading-tight line-clamp-1 mb-0.5">
                            Bloqueado
                          </p>
                        )}

                        {/* Chips do dia (desktop) — no mobile viram pontos indicadores */}
                        <div className="hidden sm:block space-y-0.5">
                          {dayAppts.slice(0, 1).map((a) => (
                            <p key={a.id} className="text-[9px] rounded px-1 truncate nc-badge nc-badge-blue" title={`Atendimento: ${a.client_name}`}>
                              <NavIcon name="user" size={9} className="inline-block align-[-1px]" /> {new Date(a.starts_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })} {a.client_name}
                            </p>
                          ))}
                          {dayCases.slice(0, dayAppts.length > 0 ? 1 : 2).map((c) => (
                            <p
                              key={c.id}
                              className={`text-[9px] rounded px-1 truncate nc-badge ${
                                Number(c.case_value) > 0
                                  ? 'nc-badge-emerald'
                                  : 'nc-badge-neutral'
                              }`}
                              title={c.title}
                            >
                              <NavIcon name={Number(c.case_value) > 0 ? 'money' : 'clock'} size={9} className="inline-block align-[-1px]" /> {c.title}
                            </p>
                          ))}
                          {(dayCases.length + dayAppts.length) > 2 && (
                            <p className="text-[8px] text-gray-500 text-center font-medium">+{(dayCases.length + dayAppts.length) - 2} mais</p>
                          )}
                        </div>
                        {(dayCases.length > 0 || dayBdays.length > 0 || dayAppts.length > 0) && (
                          <div className="flex sm:hidden items-center gap-1 mt-1">
                            {dayCases.length > 0 && (
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-400" title={`${dayCases.length} prazo(s)`} />
                            )}
                            {dayAppts.length > 0 && (
                              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" title={`${dayAppts.length} atendimento(s)`} />
                            )}
                            {dayBdays.length > 0 && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title={`${dayBdays.length} aniversário(s)`} />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Legenda */}
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-gray-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded border border-yellow-500 bg-yellow-950/40 inline-block" /> Hoje / Selecionado
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded border border-red-900/50 bg-red-950/20 inline-block" /> Feriado / Domingo
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-400 inline-block" /> Prazo
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-indigo-400 inline-block" /> Atendimento
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded border border-orange-900/60 bg-orange-950/20 inline-block" /> Dia bloqueado
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Aniversariante
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="nc-badge nc-badge-emerald px-1 rounded inline-flex items-center"><NavIcon name="money" size={8} /></span> Prazo com valor
                  </span>
                </div>

                {/* Feriados do mês */}
                {monthFeriados.length > 0 && (
                  <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg">
                    <h4 className="text-xs font-bold text-red-800 mb-1 flex items-center gap-1">
                      <NavIcon name="flag" size={12} /> Feriados Nacionais do Mês
                    </h4>
                    <ul className="text-[11px] text-red-700 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1">
                      {monthFeriados.map((f) => (
                        <li key={f.day} className="flex items-center gap-1.5">
                          <span className="font-bold text-red-800">{f.day}:</span> {f.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Painel lateral: Agenda do dia selecionado */}
              <div className="space-y-4">
                {/* Aniversariantes */}
                <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl shadow-sm p-4">
                  <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                    <NavIcon name="cake" size={14} /> Aniversariantes - {selectedDay.toLocaleDateString('pt-BR')}
                  </h3>
                  {selectedBirthdays.length === 0 ? (
                    <p className="text-xs text-gray-500 text-center py-3">Nenhum aniversariante neste dia.</p>
                  ) : (
                    <ul className="space-y-2.5">
                      {selectedBirthdays.map((b) => {
                        const cleanPhone = (b.phone || '').replace(/\D/g, '');
                        const salutationName = formatSalutationName(b.client_name);
                        const formattedText = (birthdayTemplate || buildBirthdayDefault(office))
                          .replace(/\{nome\}/g, salutationName)
                          .replace(/\{escritorio\}/g, office?.name || 'nosso escritório');
                        const msg = encodeURIComponent(formattedText);
                        const appUrl = isMobile
                          ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${msg}`
                          : `whatsapp://send?phone=${cleanPhone}&text=${msg}`;
                        const webUrl = `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${msg}`;
                        return (
                          <li key={b.id} className="text-xs text-gray-200 bg-[#1E2022] p-2.5 rounded-lg border border-[#2A2D2F] space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-white">{b.client_name || 'Cliente'}</span>
                              <span className="nc-badge nc-badge-amber px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center gap-1"><NavIcon name="cake" size={10} /> Aniversário</span>
                            </div>
                            {cleanPhone && (
                              <div className="space-y-1.5 pt-1">
                                <a
                                  href={appUrl}
                                  target={isMobile ? '_blank' : undefined}
                                  rel="noopener noreferrer"
                                  className="w-full text-center flex items-center justify-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded nc-btn-excel font-bold transition shadow-sm"
                                  data-testid={`whatsapp-btn-${b.id}`}
                                >
                                  <NavIcon name="chat" size={11} /> Enviar no WhatsApp ({isMobile ? 'WhatsApp' : 'App'})
                                </a>
                                {!isMobile && (
                                  <a
                                    href={webUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="w-full text-center block text-[10px] text-gray-400 hover:text-emerald-400 hover:underline transition py-0.5"
                                    data-testid={`whatsapp-web-btn-${b.id}`}
                                  >
                                    ou abrir via WhatsApp Web
                                  </a>
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Atendimentos do dia selecionado */}
                {(selectedAppointments.length > 0 || selectedBlocked) && (
                  <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl shadow-sm p-4">
                    <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                      <NavIcon name="user" size={14} /> Atendimentos - {selectedDay.toLocaleDateString('pt-BR')}
                    </h3>
                    {selectedBlocked && (
                      <p className="text-[11px] text-orange-400 font-semibold mb-2 flex items-center gap-1">
                        <NavIcon name="ban" size={11} /> Dia com bloqueio na agenda
                      </p>
                    )}
                    {selectedAppointments.length > 0 && (
                      <ul className="space-y-2">
                        {selectedAppointments.map((a) => (
                          <li key={a.id} className="text-xs text-gray-200 bg-[#1E2022] p-2.5 rounded-lg border border-[#2A2D2F]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-white">{a.client_name}</span>
                              <span className="nc-badge nc-badge-blue px-1.5 py-0.5 text-[10px] font-bold">
                                {new Date(a.starts_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            {a.client_phone && <p className="text-[11px] text-gray-400 mt-0.5">{a.client_phone}</p>}
                            {a.origin === 'assistant' && (
                              <p className="text-[10px] text-gray-500 mt-0.5 inline-flex items-center gap-1">
                                <NavIcon name="bot" size={9} /> Agendado pelo assistente
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Prazos do dia selecionado */}
                <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl shadow-sm p-4">
                  <h3 className="font-bold text-sm text-white mb-3 flex items-center gap-2">
                    <NavIcon name="clock" size={14} /> Prazos de {selectedDay.toLocaleDateString('pt-BR')}
                  </h3>
                  {selectedDeadlines.length === 0 ? (
                    <p className="text-xs text-gray-500 text-center py-3">Nenhum prazo neste dia.</p>
                  ) : (
                    <ul className="space-y-2">
                      {selectedDeadlines.map((c) => (
                        <li key={c.id} className="text-xs text-gray-200 bg-[#1E2022] p-2.5 rounded-lg border border-[#2A2D2F] flex items-start justify-between gap-2">
                          <div>
                            <p className="font-medium text-white">{c.title}</p>
                            {c.client_name && <p className="text-[11px] text-gray-400">Cliente: {c.client_name}</p>}
                            {Number(c.case_value) > 0 && (
                              <p className="text-[11px] font-bold text-emerald-400 mt-0.5">
                                <NavIcon name="money" size={11} className="inline-block align-[-1px]" /> {Number(c.case_value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                              </p>
                            )}
                          </div>
                          <button
                            onClick={() => handleMarcarCumprido(c)}
                            className="text-[10px] px-2 py-1 rounded nc-btn-accent font-bold whitespace-nowrap shadow-sm inline-flex items-center gap-1"
                            title="Marcar como cumprido"
                          >
                            <NavIcon name="check" size={10} /> Cumprir
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 2. SEÇÃO DA AGENDA & PRAZOS (exibido no modo unificado ou no modo agenda) */}
        {(viewMode === 'unificado' || viewMode === 'agenda') && (
          <section id="agenda-prazos" className="pt-2">
            {viewMode === 'unificado' && (
              <div className="flex items-center gap-3 mb-4 pt-2">
                <div className="h-px bg-gray-800 flex-1" />
                <span className="text-xs font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
                  <NavIcon name="tasks" size={12} /> Detalhamento da Agenda & Prazos
                </span>
                <div className="h-px bg-gray-800 flex-1" />
              </div>
            )}
            <div className="bg-[#1B1D1E] rounded-xl border border-gray-800 shadow-sm p-2 overflow-hidden">
              <AgendaPanel />
            </div>
          </section>
        )}

        {/* 3. SEÇÃO HORÁRIOS & AGENDAMENTOS */}
        {viewMode === 'horarios' && (
          <section id="horarios-agendamentos" className="pt-2">
            <SchedulingSettingsPanel onChanged={() => setRefreshKey((k) => k + 1)} />
          </section>
        )}
      </div>
    </div>
  );
}
