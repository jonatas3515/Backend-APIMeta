import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { safeError } from '../lib/safeLogger';
import { useAuth } from '../lib/useAuth';
import NavIcon from './NavIcons';

const WEEK_LABELS = [
  { key: '1', label: 'Segunda' },
  { key: '2', label: 'Terça' },
  { key: '3', label: 'Quarta' },
  { key: '4', label: 'Quinta' },
  { key: '5', label: 'Sexta' },
  { key: '6', label: 'Sábado' },
  { key: '0', label: 'Domingo' }
];

const BLOCK_KINDS = [
  { value: 'block', label: 'Bloqueio de horário' },
  { value: 'holiday_municipal', label: 'Feriado municipal' },
  { value: 'holiday_state', label: 'Feriado estadual' },
  { value: 'holiday_local', label: 'Feriado local' },
  { value: 'vacation', label: 'Férias / recesso' },
  { value: 'personal', label: 'Contratempo / pessoal' }
];

const STATUS_LABELS = {
  confirmed: { label: 'Confirmado', badge: 'nc-badge-blue' },
  completed: { label: 'Concluído', badge: 'nc-badge-emerald' },
  cancelled: { label: 'Cancelado', badge: 'nc-badge-neutral' },
  no_show: { label: 'Não compareceu', badge: 'nc-badge-amber' }
};

const WEEKDAY_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function fmtInstant(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  } catch { return iso; }
}

function fmtDate(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  } catch { return iso; }
}

/** Converte data civil + hora em ISO UTC assumindo UTC-3 (America/Sao_Paulo). */
function civilToIso(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const d = new Date(`${dateStr}T${timeStr}:00-03:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export default function SchedulingSettingsPanel({ onChanged }) {
  const { profile } = useAuth();
  const canEdit = profile?.role === 'admin' || profile?.role === 'advogado';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [weeklyHours, setWeeklyHours] = useState({});
  const [slotDuration, setSlotDuration] = useState(60);
  const [minNotice, setMinNotice] = useState(2);
  const [windowDays, setWindowDays] = useState(14);
  const [assistantEnabled, setAssistantEnabled] = useState(false);

  const [blocks, setBlocks] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [previewDays, setPreviewDays] = useState([]);

  const [blockForm, setBlockForm] = useState({ kind: 'block', label: '', start_date: '', end_date: '', all_day: true, start_time: '08:00', end_time: '18:00', recurs_yearly: false });
  const [apptForm, setApptForm] = useState({ client_name: '', client_phone: '', date: '', time: '' });
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [showApptForm, setShowApptForm] = useState(false);

  const flash = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const load = async () => {
    try {
      const [cfgR, blocksR, apptsR] = await Promise.allSettled([
        apiJson('/api/availability?preview_days=14'),
        apiJson('/api/availability/blocks'),
        apiJson(`/api/appointments?start=${encodeURIComponent(new Date().toISOString())}`)
      ]);
      if (cfgR.status === 'fulfilled' && cfgR.value?.config) {
        const c = cfgR.value.config;
        setWeeklyHours(c.weekly_hours || {});
        setSlotDuration(c.slot_duration_minutes || 60);
        setMinNotice(c.min_notice_hours ?? 2);
        setWindowDays(c.booking_window_days || 14);
        setAssistantEnabled(!!c.assistant_booking_enabled);
      }
      if (cfgR.status === 'fulfilled') setPreviewDays(cfgR.value?.preview_days || []);
      if (blocksR.status === 'fulfilled') setBlocks(blocksR.value?.blocks || []);
      if (apptsR.status === 'fulfilled') setAppointments(apptsR.value?.appointments || []);
    } catch (e) {
      safeError('scheduling_panel_load', e, { component: 'SchedulingSettingsPanel' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const hasSchedule = useMemo(() => Object.keys(weeklyHours).some((k) => (weeklyHours[k] || []).length > 0), [weeklyHours]);

  const toggleWeekday = (key) => {
    if (!canEdit) return;
    setWeeklyHours((prev) => {
      const next = { ...prev };
      if ((next[key] || []).length) delete next[key];
      else next[key] = [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '18:00' }];
      return next;
    });
  };

  const updateRange = (key, idx, field, value) => {
    if (!canEdit) return;
    setWeeklyHours((prev) => {
      const ranges = (prev[key] || []).map((r, i) => (i === idx ? { ...r, [field]: value } : r));
      return { ...prev, [key]: ranges };
    });
  };

  const addRange = (key) => {
    if (!canEdit) return;
    setWeeklyHours((prev) => ({ ...prev, [key]: [...(prev[key] || []), { start: '14:00', end: '18:00' }] }));
  };

  const removeRange = (key, idx) => {
    if (!canEdit) return;
    setWeeklyHours((prev) => {
      const ranges = (prev[key] || []).filter((_, i) => i !== idx);
      const next = { ...prev };
      if (ranges.length) next[key] = ranges; else delete next[key];
      return next;
    });
  };

  const saveConfig = async () => {
    setSaving(true);
    try {
      const res = await apiJson('/api/availability', {
        method: 'PUT',
        body: JSON.stringify({
          weekly_hours: weeklyHours,
          slot_duration_minutes: slotDuration,
          min_notice_hours: minNotice,
          booking_window_days: windowDays,
          assistant_booking_enabled: assistantEnabled
        })
      });
      if (res?.error) {
        flash('error', res.error);
      } else {
        flash('success', 'Grade de atendimento salva.');
        const prev = await apiJson('/api/availability?preview_days=14');
        setPreviewDays(prev?.preview_days || []);
        onChanged?.();
      }
    } catch (e) {
      safeError('scheduling_save', e, { component: 'SchedulingSettingsPanel' });
      flash('error', 'Erro ao salvar a grade.');
    } finally {
      setSaving(false);
    }
  };

  const addBlock = async () => {
    const { kind, label, start_date, end_date, all_day, start_time, end_time, recurs_yearly } = blockForm;
    if (!label.trim() || !start_date) {
      flash('error', 'Preencha a descrição e a data do bloqueio.');
      return;
    }
    const startsIso = civilToIso(start_date, all_day ? '00:00' : start_time);
    const endsIso = all_day
      ? civilToIso(end_date || start_date, '23:59')
      : civilToIso(start_date, end_time);
    if (!startsIso || !endsIso) {
      flash('error', 'Datas/horários inválidos.');
      return;
    }
    try {
      const res = await apiJson('/api/availability/blocks', {
        method: 'POST',
        body: JSON.stringify({ kind, label: label.trim(), starts_at: startsIso, ends_at: endsIso, recurs_yearly })
      });
      if (res?.error) {
        flash('error', res.error);
      } else {
        flash('success', 'Bloqueio adicionado.');
        setBlockForm({ kind: 'block', label: '', start_date: '', end_date: '', all_day: true, start_time: '08:00', end_time: '18:00', recurs_yearly: false });
        setShowBlockForm(false);
        load();
        onChanged?.();
      }
    } catch (e) {
      safeError('scheduling_block_add', e, { component: 'SchedulingSettingsPanel' });
      flash('error', 'Erro ao adicionar bloqueio.');
    }
  };

  const removeBlock = async (id) => {
    try {
      const res = await apiJson(`/api/availability/blocks?id=${id}`, { method: 'DELETE' });
      if (res?.error) flash('error', res.error);
      else { setBlocks((prev) => prev.filter((b) => b.id !== id)); flash('success', 'Bloqueio removido.'); onChanged?.(); }
    } catch (e) {
      safeError('scheduling_block_del', e, { component: 'SchedulingSettingsPanel' });
      flash('error', 'Erro ao remover bloqueio.');
    }
  };

  const addAppointment = async () => {
    const { client_name, client_phone, date, time } = apptForm;
    if (!client_name.trim() || !date || !time) {
      flash('error', 'Preencha nome do cliente, data e horário.');
      return;
    }
    const startsIso = civilToIso(date, time);
    const endDate = new Date(new Date(`${date}T${time}:00-03:00`).getTime() + slotDuration * 60000);
    if (!startsIso) { flash('error', 'Data/horário inválidos.'); return; }
    try {
      const res = await apiJson('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          client_name: client_name.trim(),
          client_phone: client_phone.trim() || null,
          starts_at: startsIso,
          ends_at: endDate.toISOString()
        })
      });
      if (res?.error) {
        flash('error', res.error);
      } else {
        flash('success', 'Atendimento agendado.');
        setApptForm({ client_name: '', client_phone: '', date: '', time: '' });
        setShowApptForm(false);
        load();
        onChanged?.();
      }
    } catch (e) {
      safeError('scheduling_appt_add', e, { component: 'SchedulingSettingsPanel' });
      flash('error', 'Erro ao agendar atendimento.');
    }
  };

  const patchAppointment = async (id, action) => {
    try {
      const res = await apiJson('/api/appointments', {
        method: 'PATCH',
        body: JSON.stringify({ id, action })
      });
      if (res?.error) flash('error', res.error);
      else {
        flash('success', action === 'cancel' ? 'Agendamento cancelado.' : 'Agendamento atualizado.');
        load();
        onChanged?.();
      }
    } catch (e) {
      safeError('scheduling_appt_patch', e, { component: 'SchedulingSettingsPanel' });
      flash('error', 'Erro ao atualizar agendamento.');
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-gray-400" data-testid="scheduling-loading">Carregando configurações de atendimento…</div>;
  }

  return (
    <div className="space-y-5" data-testid="scheduling-panel">
      {feedback && (
        <div className={`p-3 rounded-lg text-sm font-medium border ${feedback.type === 'error' ? 'bg-red-950/40 border-red-800 text-red-300' : 'bg-emerald-950/40 border-emerald-800 text-emerald-300'}`}>
          {feedback.text}
        </div>
      )}

      {/* Grade semanal */}
      <section className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 md:p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <NavIcon name="clock" size={14} /> Grade semanal de atendimento
            </h3>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Dias e faixas de horário em que o escritório atende. O assistente oferece apenas horários dentro desta grade.
            </p>
          </div>
          {!canEdit && (
            <span className="nc-badge nc-badge-neutral px-2 py-1 rounded text-[10px] font-bold">Somente leitura</span>
          )}
        </div>

        <div className="space-y-2">
          {WEEK_LABELS.map(({ key, label }) => {
            const ranges = weeklyHours[key] || [];
            const active = ranges.length > 0;
            return (
              <div key={key} className={`flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-lg border ${active ? 'border-[#2A2D2F] bg-[#1E2022]' : 'border-transparent bg-transparent'}`}>
                <button
                  type="button"
                  onClick={() => toggleWeekday(key)}
                  disabled={!canEdit}
                  className={`w-24 text-left text-xs font-bold px-2.5 py-1.5 rounded-lg transition inline-flex items-center gap-1.5 ${
                    active ? 'nc-btn-accent' : 'nc-btn text-gray-400'
                  } ${!canEdit ? 'opacity-60 cursor-not-allowed' : ''}`}
                  data-testid={`weekday-${key}`}
                >
                  <NavIcon name={active ? 'check' : 'x'} size={10} /> {label}
                </button>
                {active ? (
                  <div className="flex flex-wrap items-center gap-2 flex-1">
                    {ranges.map((r, idx) => (
                      <div key={idx} className="flex items-center gap-1 text-xs">
                        <input
                          type="time"
                          value={r.start}
                          disabled={!canEdit}
                          onChange={(e) => updateRange(key, idx, 'start', e.target.value)}
                          className="bg-[#232629] border border-[#2A2D2F] rounded px-1.5 py-1 text-gray-200 text-xs"
                        />
                        <span className="text-gray-500">às</span>
                        <input
                          type="time"
                          value={r.end}
                          disabled={!canEdit}
                          onChange={(e) => updateRange(key, idx, 'end', e.target.value)}
                          className="bg-[#232629] border border-[#2A2D2F] rounded px-1.5 py-1 text-gray-200 text-xs"
                        />
                        {canEdit && (
                          <button type="button" onClick={() => removeRange(key, idx)} className="text-gray-500 hover:text-red-400 p-0.5" title="Remover faixa">
                            <NavIcon name="x" size={10} />
                          </button>
                        )}
                      </div>
                    ))}
                    {canEdit && ranges.length < 4 && (
                      <button type="button" onClick={() => addRange(key)} className="text-[10px] nc-btn px-2 py-1 rounded font-bold inline-flex items-center gap-1">
                        <NavIcon name="plus" size={9} /> faixa
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] text-gray-600">Fechado</span>
                )}
              </div>
            );
          })}
        </div>

        {/* Parâmetros */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
          <label className="text-[11px] text-gray-400 space-y-1">
            <span className="font-semibold block">Duração do atendimento</span>
            <select
              value={slotDuration}
              disabled={!canEdit}
              onChange={(e) => setSlotDuration(Number(e.target.value))}
              className="w-full bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-xs text-gray-200"
            >
              {[30, 45, 60, 90, 120].map((v) => <option key={v} value={v}>{v} min</option>)}
            </select>
          </label>
          <label className="text-[11px] text-gray-400 space-y-1">
            <span className="font-semibold block">Antecedência mínima</span>
            <select
              value={minNotice}
              disabled={!canEdit}
              onChange={(e) => setMinNotice(Number(e.target.value))}
              className="w-full bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-xs text-gray-200"
            >
              {[0, 1, 2, 4, 12, 24, 48].map((v) => <option key={v} value={v}>{v === 0 ? 'Sem mínimo' : `${v}h`}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-gray-400 space-y-1">
            <span className="font-semibold block">Agendar até</span>
            <select
              value={windowDays}
              disabled={!canEdit}
              onChange={(e) => setWindowDays(Number(e.target.value))}
              className="w-full bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-xs text-gray-200"
            >
              {[7, 14, 21, 30, 45, 60, 90].map((v) => <option key={v} value={v}>{v} dias</option>)}
            </select>
          </label>
          <label className={`text-[11px] text-gray-400 space-y-1 ${!hasSchedule ? 'opacity-50' : ''}`}>
            <span className="font-semibold block">Assistente agenda no WhatsApp</span>
            <button
              type="button"
              disabled={!canEdit || !hasSchedule}
              onClick={() => setAssistantEnabled((v) => !v)}
              className={`w-full px-2 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center justify-center gap-1.5 ${
                assistantEnabled ? 'nc-btn-accent' : 'nc-btn text-gray-400'
              } ${(!canEdit || !hasSchedule) ? 'cursor-not-allowed' : ''}`}
              title={!hasSchedule ? 'Configure a grade semanal antes' : 'Quando ligado, o assistente oferece e marca horários pelo WhatsApp'}
              data-testid="assistant-booking-toggle"
            >
              <NavIcon name="bot" size={11} /> {assistantEnabled ? 'Ativado' : 'Desativado'}
            </button>
          </label>
        </div>

        {canEdit && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={saveConfig}
              disabled={saving}
              className="nc-btn-accent px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
              data-testid="save-schedule"
            >
              <NavIcon name="save" size={12} /> {saving ? 'Salvando…' : 'Salvar grade'}
            </button>
          </div>
        )}
      </section>

      {/* Bloqueios */}
      <section className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 md:p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <NavIcon name="ban" size={14} /> Bloqueios e feriados locais
            </h3>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Feriados municipais/estaduais, férias e contratempos — esses horários nunca são oferecidos.
            </p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setShowBlockForm((v) => !v)} className="nc-btn px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1">
              <NavIcon name="plus" size={10} /> Novo bloqueio
            </button>
          )}
        </div>

        {showBlockForm && canEdit && (
          <div className="mb-4 p-3 rounded-lg border border-[#2A2D2F] bg-[#1E2022] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <select value={blockForm.kind} onChange={(e) => setBlockForm((p) => ({ ...p, kind: e.target.value }))} className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200">
              {BLOCK_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
            <input type="text" value={blockForm.label} onChange={(e) => setBlockForm((p) => ({ ...p, label: e.target.value }))} placeholder="Descrição (ex.: Aniversário da cidade)" className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200 sm:col-span-2 lg:col-span-1" />
            <input type="date" value={blockForm.start_date} onChange={(e) => setBlockForm((p) => ({ ...p, start_date: e.target.value }))} className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200" />
            <input type="date" value={blockForm.end_date} onChange={(e) => setBlockForm((p) => ({ ...p, end_date: e.target.value }))} disabled={!blockForm.all_day} title="Data fim (para períodos)" className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200 disabled:opacity-50" />
            {!blockForm.all_day && (
              <>
                <input type="time" value={blockForm.start_time} onChange={(e) => setBlockForm((p) => ({ ...p, start_time: e.target.value }))} className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200" />
                <input type="time" value={blockForm.end_time} onChange={(e) => setBlockForm((p) => ({ ...p, end_time: e.target.value }))} className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200" />
              </>
            )}
            <label className="flex items-center gap-1.5 text-gray-300">
              <input type="checkbox" checked={!blockForm.all_day} onChange={(e) => setBlockForm((p) => ({ ...p, all_day: !e.target.checked }))} />
              Só um horário do dia
            </label>
            <label className="flex items-center gap-1.5 text-gray-300" title="Repete todo ano no mesmo dia (feriados fixos)">
              <input type="checkbox" checked={blockForm.recurs_yearly} onChange={(e) => setBlockForm((p) => ({ ...p, recurs_yearly: e.target.checked }))} />
              Repete todo ano
            </label>
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowBlockForm(false)} className="nc-btn px-3 py-1.5 rounded-lg font-bold">Cancelar</button>
              <button type="button" onClick={addBlock} className="nc-btn-accent px-3 py-1.5 rounded-lg font-bold" data-testid="add-block">Adicionar</button>
            </div>
          </div>
        )}

        {blocks.length === 0 ? (
          <p className="text-xs text-gray-500 text-center py-3">Nenhum bloqueio cadastrado.</p>
        ) : (
          <ul className="space-y-1.5">
            {blocks.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2 text-xs bg-[#1E2022] border border-[#2A2D2F] rounded-lg px-3 py-2">
                <div className="min-w-0">
                  <span className="font-semibold text-gray-200">{b.label}</span>
                  <span className="text-gray-500 ml-2">
                    {fmtDate(b.starts_at)}{b.ends_at && fmtDate(b.ends_at) !== fmtDate(b.starts_at) ? ` → ${fmtDate(b.ends_at)}` : ` ${new Date(b.starts_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}–${new Date(b.ends_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="nc-badge nc-badge-indigo px-1.5 py-0.5 rounded text-[9px] font-bold">
                    {BLOCK_KINDS.find((k) => k.value === b.kind)?.label || b.kind}{b.recurs_yearly ? ' · anual' : ''}
                  </span>
                  {canEdit && (
                    <button type="button" onClick={() => removeBlock(b.id)} className="text-gray-500 hover:text-red-400 p-1" title="Remover bloqueio">
                      <NavIcon name="trash" size={11} />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Agendamentos */}
      <section className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 md:p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <NavIcon name="calendar" size={14} /> Próximos atendimentos
            </h3>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Atendimentos marcados — pelo painel ou pelo assistente no WhatsApp.
            </p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setShowApptForm((v) => !v)} className="nc-btn px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1">
              <NavIcon name="plus" size={10} /> Agendar
            </button>
          )}
        </div>

        {showApptForm && canEdit && (
          <div className="mb-4 p-3 rounded-lg border border-[#2A2D2F] bg-[#1E2022] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
            <input type="text" value={apptForm.client_name} onChange={(e) => setApptForm((p) => ({ ...p, client_name: e.target.value }))} placeholder="Nome do cliente *" className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200 lg:col-span-2" />
            <input type="text" value={apptForm.client_phone} onChange={(e) => setApptForm((p) => ({ ...p, client_phone: e.target.value }))} placeholder="WhatsApp (opcional)" className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200" />
            <input type="date" value={apptForm.date} onChange={(e) => setApptForm((p) => ({ ...p, date: e.target.value }))} className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200" />
            <input type="time" value={apptForm.time} onChange={(e) => setApptForm((p) => ({ ...p, time: e.target.value }))} className="bg-[#232629] border border-[#2A2D2F] rounded-lg px-2 py-1.5 text-gray-200" />
            <div className="sm:col-span-2 lg:col-span-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowApptForm(false)} className="nc-btn px-3 py-1.5 rounded-lg font-bold">Cancelar</button>
              <button type="button" onClick={addAppointment} className="nc-btn-accent px-3 py-1.5 rounded-lg font-bold" data-testid="add-appointment">Agendar ({slotDuration}min)</button>
            </div>
          </div>
        )}

        {appointments.length === 0 ? (
          <p className="text-xs text-gray-500 text-center py-3">Nenhum atendimento futuro agendado.</p>
        ) : (
          <ul className="space-y-1.5">
            {appointments.map((a) => {
              const st = STATUS_LABELS[a.status] || STATUS_LABELS.confirmed;
              return (
                <li key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-[#1E2022] border border-[#2A2D2F] rounded-lg px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-white">{a.client_name}</span>
                    <span className="text-gray-400 ml-2">{fmtInstant(a.starts_at)}–{new Date(a.ends_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}</span>
                    {a.client_phone && <span className="text-gray-500 ml-2">{a.client_phone}</span>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    <span className={`nc-badge ${st.badge} px-1.5 py-0.5 rounded text-[9px] font-bold`}>{st.label}</span>
                    {a.origin === 'assistant' && (
                      <span className="nc-badge nc-badge-indigo px-1.5 py-0.5 rounded text-[9px] font-bold inline-flex items-center gap-0.5">
                        <NavIcon name="bot" size={8} /> Assistente
                      </span>
                    )}
                    {canEdit && a.status === 'confirmed' && (
                      <>
                        <button type="button" onClick={() => patchAppointment(a.id, 'complete')} className="nc-btn px-2 py-1 rounded text-[10px] font-bold" title="Marcar como realizado">Concluir</button>
                        <button type="button" onClick={() => patchAppointment(a.id, 'no_show')} className="nc-btn px-2 py-1 rounded text-[10px] font-bold" title="Cliente não compareceu">Faltou</button>
                        <button type="button" onClick={() => patchAppointment(a.id, 'cancel')} className="nc-btn-danger px-2 py-1 rounded text-[10px] font-bold">Cancelar</button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Previa dos horarios livres */}
      <section className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 md:p-5">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 mb-1">
          <NavIcon name="sparkles" size={14} /> Horários livres que o assistente pode oferecer
        </h3>
        <p className="text-[11px] text-gray-500 mb-3">Prévia dos próximos 14 dias já descontando bloqueios, feriados e horários ocupados.</p>
        {previewDays.length === 0 ? (
          <p className="text-xs text-gray-500 text-center py-3">
            {hasSchedule ? 'Nenhum horário livre nos próximos 14 dias.' : 'Configure a grade semanal acima para gerar horários.'}
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {previewDays.slice(0, 8).map((d) => {
              const [, m, day] = d.date.split('-');
              return (
                <div key={d.date} className="bg-[#1E2022] border border-[#2A2D2F] rounded-lg p-2.5">
                  <p className="text-[10px] font-bold text-gray-400 uppercase mb-1">
                    {WEEKDAY_SHORT[d.weekday]} {day}/{m}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {d.slots.slice(0, 6).map((s) => (
                      <span key={s.startsAt} className="nc-badge nc-badge-blue px-1.5 py-0.5 rounded text-[9px] font-bold">
                        {new Date(s.startsAt).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    ))}
                    {d.slots.length > 6 && <span className="text-[9px] text-gray-500">+{d.slots.length - 6}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
