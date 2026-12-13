import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { safeError } from '../lib/safeLogger';
import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import { daysUntilDateOnly, formatDateOnlyBR } from '../lib/dateOnly';
import NavIcon from './NavIcons';

const PRIORITY_BADGE = {
  alta: 'nc-badge nc-badge-red',
  media: 'nc-badge nc-badge-amber',
  baixa: 'nc-badge nc-badge-blue'
};

const STATUS_BADGE = {
  pendente: 'nc-badge nc-badge-blue',
  em_andamento: 'nc-badge nc-badge-amber',
  concluida: 'nc-badge nc-badge-emerald',
  cancelada: 'nc-badge nc-badge-neutral'
};

const STATUS_LABELS = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  concluida: 'Concluída',
  cancelada: 'Cancelada'
};

const EMPTY_FORM = { title: '', description: '', priority: 'media', due_date: '', case_id: '', client_name: '' };

function statusOf(task) {
  return task.status || (task.done ? 'concluida' : 'pendente');
}

export default function TarefasPanel() {
  const { profile, isMaster } = useAuth();
  const canDeleteTask = profile?.role === 'admin' || Boolean(isMaster?.());
  const [tasks, setTasks] = useState([]);
  const [clients, setClients] = useState([]);
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterPriority, setFilterPriority] = useState('todas');
  const [filterStatus, setFilterStatus] = useState('todas');
  const [filterClient, setFilterClient] = useState('');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null); // { mode: 'new' | 'edit', form, id }
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));

  const load = async () => {
    try {
      const tasksQuery = supabase.from('tasks').select('*').order('created_at', { ascending: false });
      const clientsQuery = supabase.from('conversations').select('id, client_name, client_phone').order('client_name', { ascending: true });
      if (profile?.office_id) {
        tasksQuery.eq('office_id', profile.office_id);
        clientsQuery.eq('office_id', profile.office_id);
      }
      const [tasksRes, clientsRes, casesList] = await Promise.all([
        tasksQuery,
        clientsQuery,
        apiJson('/api/cases').catch(() => [])
      ]);

      if (tasksRes.error) {
        safeError('tarefas_load_error', tasksRes.error, { component: 'TarefasPanel' });
      } else {
        setTasks(tasksRes.data || []);
      }
      setClients(clientsRes.data || []);
      setCases(Array.isArray(casesList) ? casesList : (casesList?.data || []));
    } catch (err) {
      safeError('tarefas_load_catch', err, { component: 'TarefasPanel' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [refreshKey]);

  const setStatus = async (task, status, cancellationReason = null) => {
    if (status === 'cancelada' && (!cancellationReason || !cancellationReason.trim())) {
      const input = window.prompt('Informe a justificativa para cancelar esta tarefa:');
      if (!input || !input.trim()) {
        setMsg({ type: 'error', text: 'Cancelamento cancelado: justificativa obrigatória.' });
        setTimeout(() => setMsg(null), 3000);
        return;
      }
      cancellationReason = input.trim();
    }
    const isDone = status === 'concluida';
    const patch = {
      status,
      done: isDone,
      ...(status === 'cancelada' ? { cancellation_reason: cancellationReason } : {}),
      updated_at: new Date().toISOString()
    };
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, ...patch } : t)));
    const { error } = await supabase.from('tasks').update(patch).eq('id', task.id);
    if (error) {
      safeError('tarefas_status_error', error, { component: 'TarefasPanel' });
      setMsg({ type: 'error', text: error.message || 'Erro ao atualizar status da tarefa.' });
      setTimeout(() => setMsg(null), 3000);
      load();
    }
  };

  const removeTask = async (task) => {
    if (!canDeleteTask) {
      setMsg({ type: 'error', text: 'Apenas administradores podem excluir tarefas. Use Cancelar com justificativa.' });
      setTimeout(() => setMsg(null), 4000);
      return;
    }
    if (!window.confirm(`Tem certeza que deseja excluir fisicamente a tarefa "${task.title}"? (Esta ação será auditada)`)) return;
    const { error } = await supabase.from('tasks').delete().eq('id', task.id);
    if (error) {
      safeError('tarefas_delete_error', error, { component: 'TarefasPanel' });
      setMsg({ type: 'error', text: 'Sem permissão ou falha ao excluir tarefa. Use Cancelar com justificativa.' });
      setTimeout(() => setMsg(null), 4000);
      return;
    }
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
  };

  const openNew = () => setModal({ mode: 'new', form: { ...EMPTY_FORM } });
  const openEdit = (task) => setModal({
    mode: 'edit',
    id: task.id,
    form: {
      title: task.title || '',
      description: task.description || '',
      priority: task.priority || 'media',
      due_date: task.due_date || '',
      case_id: task.case_id || '',
      client_name: task.client_name || ''
    }
  });

  const saveModal = async (e) => {
    e.preventDefault();
    if (!modal.form.title.trim() || saving) return;
    setSaving(true);
    const payload = {
      title: modal.form.title.trim(),
      description: modal.form.description.trim() || null,
      priority: modal.form.priority,
      due_date: modal.form.due_date || null,
      case_id: modal.form.case_id || null,
      updated_at: new Date().toISOString()
    };
    let error;
    if (modal.mode === 'new') {
      ({ error } = await supabase.from('tasks').insert({
        ...payload,
        ...(profile?.office_id ? { office_id: profile.office_id } : {}),
        status: 'pendente',
        done: false
      }));
    } else {
      ({ error } = await supabase.from('tasks').update(payload).eq('id', modal.id));
    }
    setSaving(false);
    if (error) {
      safeError('tarefas_save_error', error, { component: 'TarefasPanel' });
      setMsg({ type: 'error', text: 'Erro ao salvar tarefa.' });
      return;
    }
    setModal(null);
    setMsg({ type: 'success', text: modal.mode === 'new' ? 'Tarefa criada com sucesso!' : 'Tarefa atualizada com sucesso!' });
    setTimeout(() => setMsg(null), 3000);
    load();
  };

  // Classificação temporal
  const classificar = (task) => {
    if (!task.due_date) return 'outras';
    const diff = daysUntilDateOnly(task.due_date);
    if (diff == null) return 'outras';
    if (diff < 0) return 'atrasada';
    if (diff === 0) return 'hoje';
    if (diff <= 7) return 'proximos';
    return 'outras';
  };

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      const st = statusOf(t);
      if (filterStatus !== 'todas' && st !== filterStatus) return false;
      if (filterPriority !== 'todas' && (t.priority || 'media') !== filterPriority) return false;
      if (filterClient && t.case_id !== filterClient && !(t.title + (t.description || '')).toLowerCase().includes(filterClient.toLowerCase())) return false;
      const q = search.toLowerCase();
      if (q && !(`${t.title} ${t.description || ''}`.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [tasks, filterStatus, filterPriority, filterClient, search]);

  const pendentes = useMemo(() => filtered.filter((t) => statusOf(t) !== 'concluida' && statusOf(t) !== 'cancelada'), [filtered]);
  const concluidas = useMemo(() => filtered.filter((t) => statusOf(t) === 'concluida'), [filtered]);
  const atrasadas = useMemo(() => pendentes.filter((t) => classificar(t) === 'atrasada'), [pendentes]);
  const deHoje = useMemo(() => pendentes.filter((t) => classificar(t) === 'hoje'), [pendentes]);
  const proximos = useMemo(() => pendentes.filter((t) => classificar(t) === 'proximos'), [pendentes]);
  const outras = useMemo(() => pendentes.filter((t) => classificar(t) === 'outras'), [pendentes]);

  const renderCard = (t) => {
    const st = statusOf(t);
    const isAtrasada = classificar(t) === 'atrasada' && st !== 'concluida';
    const linkedCase = cases.find((c) => c.id === t.case_id);

    return (
      <div key={t.id} className={`p-4 rounded-xl border bg-[#1E2022] ${isAtrasada ? 'border-red-500/50' : 'border-[#2A2D2F]'} hover:border-nc-yellow/60 shadow-sm transition-colors`}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <h4 className={`font-semibold text-sm ${st === 'concluida' ? 'line-through text-gray-500' : 'text-white'}`}>
                {t.title}
              </h4>
              {isAtrasada && (
                <span className="nc-badge nc-badge-red px-2 py-0.5 text-[10px] font-bold uppercase">
                  Atrasado
                </span>
              )}
            </div>
            {t.description && (
              <p className="text-gray-400 text-xs mb-2 leading-relaxed">{t.description}</p>
            )}
            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400 mb-2">
              {linkedCase && (
                <span className="flex items-center gap-1 font-mono text-[11px] text-gray-300">
                  <NavIcon name="folder" size={11} /> {linkedCase.client_name || linkedCase.title} {linkedCase.process_number ? `(${linkedCase.process_number})` : ''}
                </span>
              )}
              {t.due_date && (
                <span className={`flex items-center gap-1 ${isAtrasada ? 'text-red-400 font-bold' : 'text-gray-300'}`}>
                  <NavIcon name="clock" size={11} /> Limite: {formatDateOnlyBR(t.due_date)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`px-2 py-0.5 text-[10px] font-bold ${PRIORITY_BADGE[t.priority] || PRIORITY_BADGE.media}`}>
                {(t.priority || 'media').toUpperCase()}
              </span>
              <span className={`px-2 py-0.5 text-[10px] font-bold ${STATUS_BADGE[st] || STATUS_BADGE.pendente}`}>
                {STATUS_LABELS[st] || 'Pendente'}
              </span>
              {st === 'cancelada' && t.cancellation_reason && (
                <span className="text-[11px] text-gray-400 italic">Motivo: {t.cancellation_reason}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center">
            {st === 'concluida' || st === 'cancelada' ? (
              <button
                type="button"
                onClick={() => setStatus(t, 'pendente')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded bg-[#1E2022] text-gray-300 hover:bg-[#2A2D2F] border border-[#2A2D2F] transition flex items-center gap-1"
                title="Reabrir tarefa como pendente"
              >
                <NavIcon name="refresh" size={11} /> Reabrir
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStatus(t, 'concluida')}
                className="px-2.5 py-1.5 text-xs font-bold rounded nc-badge nc-badge-emerald cursor-pointer transition hover:brightness-110 flex items-center gap-1"
                title="Marcar tarefa como cumprida / realizada"
              >
                <NavIcon name="check" size={11} /> Concluir
              </button>
            )}
            <select
              value={st}
              onChange={(e) => setStatus(t, e.target.value)}
              className="px-2.5 py-1.5 bg-[#1B1D1E] border border-[#2A2D2F] rounded text-gray-100 text-xs focus:outline-none focus:border-nc-yellow focus:ring-1 focus:ring-nc-yellow"
            >
              <option value="pendente">Pendente</option>
              <option value="em_andamento">Em andamento</option>
              <option value="concluida">Concluída</option>
              <option value="cancelada">Cancelada</option>
            </select>
            <button
              onClick={() => openEdit(t)}
              className="text-gray-400 hover:text-nc-yellow p-1.5 text-xs rounded hover:bg-[#2A2D2F] transition-colors"
              title="Editar tarefa"
            >
              <NavIcon name="pencil" size={13} />
            </button>
            {canDeleteTask && (
              <button
                onClick={() => removeTask(t)}
                className="nc-btn-danger p-1.5 text-xs rounded transition-colors inline-flex items-center"
                title="Excluir tarefa (somente administrador)"
              >
                <NavIcon name="trash" size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-full bg-[#181A1B] text-gray-100 p-4 md:p-6" data-testid="tarefas-panel">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2">
              <NavIcon name="tasks" size={22} /> Tarefas Jurídicas
            </h1>
            <p className="text-gray-400 text-xs">Gerencie prazos internos, diligências e rotinas do escritório</p>
          </div>
          <button
            onClick={openNew}
            className="nc-btn-accent px-2.5 py-1.5 rounded-md font-semibold text-xs transition shadow-sm inline-flex items-center gap-1"
            data-testid="task-new-btn"
          >
            <NavIcon name="plus" size={12} /> Nova Tarefa
          </button>
        </div>

        {msg && (
          <div className={`p-3 rounded-lg text-sm border ${msg.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-700'}`}>
            {msg.text}
          </div>
        )}

        {/* Resumo Rápido */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
            <div className="text-3xl font-bold text-blue-400">{pendentes.length}</div>
            <div className="text-xs text-gray-400 mt-1 font-medium">Tarefas Pendentes</div>
          </div>
          <div className={`rounded-xl p-4 text-center shadow-sm border ${atrasadas.length > 0 ? 'bg-red-950/20 border-red-800/40' : 'bg-[#1B1D1E] border-gray-800'}`}>
            <div className={`text-3xl font-bold ${atrasadas.length > 0 ? 'text-red-400' : 'text-gray-300'}`}>{atrasadas.length}</div>
            <div className="text-xs text-gray-400 mt-1 font-medium">Atrasadas</div>
          </div>
          <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
            <div className="text-3xl font-bold text-emerald-400">{concluidas.length}</div>
            <div className="text-xs text-gray-400 mt-1 font-medium">Tarefas Concluídas</div>
          </div>
          <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl p-4 text-center shadow-sm">
            <div className="text-3xl font-bold text-gray-200">{filtered.length}</div>
            <div className="text-xs text-gray-400 mt-1 font-medium">Total Filtradas</div>
          </div>
        </div>

        {/* Barra de Filtros */}
        <div className="bg-[#1B1D1E] rounded-xl p-4 border border-gray-800 shadow-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1">Buscar</label>
              <input
                type="text"
                placeholder="Título ou descrição..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full px-3 py-1.5 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-200 text-xs focus:outline-none focus:border-nc-yellow"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1">Prioridade</label>
              <select
                value={filterPriority}
                onChange={(e) => setFilterPriority(e.target.value)}
                className="w-full px-3 py-1.5 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-200 text-xs focus:outline-none focus:border-nc-yellow"
              >
                <option value="todas">Todas</option>
                <option value="alta">Alta</option>
                <option value="media">Média</option>
                <option value="baixa">Baixa</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1">Status</label>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full px-3 py-1.5 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-200 text-xs focus:outline-none focus:border-nc-yellow"
              >
                <option value="todas">Todos</option>
                <option value="pendente">Pendente</option>
                <option value="em_andamento">Em andamento</option>
                <option value="concluida">Concluída</option>
                <option value="cancelada">Cancelada</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1">Cliente / Caso</label>
              <select
                value={filterClient}
                onChange={(e) => setFilterClient(e.target.value)}
                className="w-full px-3 py-1.5 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-200 text-xs focus:outline-none focus:border-nc-yellow"
              >
                <option value="">Todos os clientes</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.client_name || c.id}>
                    {c.client_name || c.phone}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Seções agrupadas por urgência */}
        {loading ? (
          <p className="text-center py-8 text-gray-500 text-sm">Carregando tarefas...</p>
        ) : (
          <div className="space-y-6">
            {atrasadas.length > 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-red-900/40 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-red-400 mb-3 flex items-center gap-2">
                  <NavIcon name="clock" size={14} /> Atrasadas ({atrasadas.length})
                </h3>
                <div className="space-y-3">{atrasadas.map(renderCard)}</div>
              </div>
            )}

            {deHoje.length > 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-amber-900/40 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-amber-400 mb-3 flex items-center gap-2">
                  <NavIcon name="pin" size={14} /> Para Hoje ({deHoje.length})
                </h3>
                <div className="space-y-3">{deHoje.map(renderCard)}</div>
              </div>
            )}

            {proximos.length > 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-blue-900/40 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-blue-400 mb-3 flex items-center gap-2">
                  <NavIcon name="calendar" size={14} /> Próximos 7 Dias ({proximos.length})
                </h3>
                <div className="space-y-3">{proximos.map(renderCard)}</div>
              </div>
            )}

            {outras.length > 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-gray-800 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-gray-300 mb-3 flex items-center gap-2">
                  <NavIcon name="tasks" size={14} /> Outras / Sem Prazo ({outras.length})
                </h3>
                <div className="space-y-3">{outras.map(renderCard)}</div>
              </div>
            )}

            {pendentes.length === 0 && concluidas.length === 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-dashed border-[#2A2D2F] p-8 text-center text-gray-500 shadow-sm">
                <div className="w-12 h-12 nc-badge nc-badge-neutral rounded-full flex items-center justify-center mx-auto mb-3">
                  <NavIcon name="note" size={20} />
                </div>
                <h4 className="font-semibold text-gray-100 text-sm mb-1">Nenhuma tarefa cadastrada ainda</h4>
                <p className="text-xs text-gray-500 mb-4 max-w-md mx-auto">
                  Organize diligências, protocolos, contatos com clientes e tarefas internas do escritório vinculadas aos casos ou avulsas.
                </p>
                <button
                  type="button"
                  onClick={openNew}
                  className="nc-btn-accent px-4 py-2 font-bold rounded-lg text-xs shadow inline-flex items-center gap-1.5 transition-colors"
                >
                  <NavIcon name="plus" size={12} /> Criar Primeira Tarefa
                </button>
              </div>
            )}

            {pendentes.length === 0 && concluidas.length > 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-gray-800 p-8 text-center text-gray-500 shadow-sm">
                <p>Nenhuma tarefa pendente com os filtros atuais (todas as tarefas estão concluídas!).</p>
              </div>
            )}

            {concluidas.length > 0 && (
              <div className="bg-[#1B1D1E] rounded-xl border border-gray-800 p-4 shadow-sm">
                <h3 className="text-sm font-bold text-emerald-400 mb-3 flex items-center gap-2">
                  <NavIcon name="check" size={14} /> Concluídas ({concluidas.length})
                </h3>
                <div className="space-y-3">{concluidas.map(renderCard)}</div>
              </div>
            )}
          </div>
        )}

        {/* Modal criar/editar */}
        {modal && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => setModal(null)}>
            <div className="bg-[#1B1D1E] border border-gray-800 rounded-xl shadow-2xl w-full max-w-lg text-gray-100" onClick={(e) => e.stopPropagation()}>
              <div className="p-4 border-b border-gray-800 flex justify-between items-center">
                <h3 className="font-bold text-base text-white">{modal.mode === 'new' ? '+ Nova Tarefa Jurídica' : 'Editar Tarefa'}</h3>
                <button onClick={() => setModal(null)} className="text-gray-400 hover:text-gray-200 text-lg" aria-label="Fechar"><NavIcon name="x" size={16} /></button>
              </div>
              <form onSubmit={saveModal} className="p-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-gray-300 mb-1">Título *</label>
                  <input
                    required
                    type="text"
                    placeholder="Ex: Protocolar contestação, Ligar para cliente..."
                    value={modal.form.title}
                    onChange={(e) => setModal({ ...modal, form: { ...modal.form, title: e.target.value } })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-100 text-sm focus:outline-none focus:border-nc-yellow"
                    data-testid="task-modal-title"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-300 mb-1">Descrição</label>
                  <textarea
                    rows={3}
                    placeholder="Detalhes da diligência..."
                    value={modal.form.description}
                    onChange={(e) => setModal({ ...modal, form: { ...modal.form, description: e.target.value } })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-100 text-sm focus:outline-none focus:border-nc-yellow"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-300 mb-1">Prioridade</label>
                    <select
                      value={modal.form.priority}
                      onChange={(e) => setModal({ ...modal, form: { ...modal.form, priority: e.target.value } })}
                      className="w-full px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-100 text-sm focus:outline-none focus:border-nc-yellow"
                    >
                      <option value="alta">Alta</option>
                      <option value="media">Média</option>
                      <option value="baixa">Baixa</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-300 mb-1">Data Limite</label>
                    <input
                      type="date"
                      value={modal.form.due_date}
                      onChange={(e) => setModal({ ...modal, form: { ...modal.form, due_date: e.target.value } })}
                      className="w-full px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-100 text-sm focus:outline-none focus:border-nc-yellow"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-300 mb-1">Vincular a Processo / Caso</label>
                  <select
                    value={modal.form.case_id || ''}
                    onChange={(e) => setModal({ ...modal, form: { ...modal.form, case_id: e.target.value } })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded-lg text-gray-100 text-sm focus:outline-none focus:border-nc-yellow"
                  >
                    <option value="">Sem vínculo</option>
                    {cases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.client_name || c.title} {c.process_number ? `(${c.process_number})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 rounded-lg nc-btn-accent text-sm font-bold disabled:opacity-60 transition shadow-sm"
                >
                  {saving ? 'Salvando...' : modal.mode === 'new' ? 'Criar Tarefa' : 'Salvar Alterações'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
