import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { safeError } from '../lib/safeLogger';
import { compareDateOnly, formatDateOnlyBR, todayDateOnly } from '../lib/dateOnly';
import { useAuth } from '../lib/useAuth';
import NavIcon from './NavIcons';

const PRIORITIES = {
  alta: { label: 'Alta', dot: 'bg-red-500', badge: 'bg-red-500/20 text-red-400 border-red-500/30' },
  media: { label: 'Média', dot: 'bg-[var(--office-accent)]', badge: 'bg-[var(--office-accent-soft)] text-[var(--office-accent-fg)] border-[var(--office-accent-border)]' },
  baixa: { label: 'Baixa', dot: 'bg-neutral-500', badge: 'bg-neutral-800/80 text-neutral-300 border-white/[0.10]' }
};

export default function TasksQuickPanel() {
  const { profile } = useAuth();
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('media');
  const [dueDate, setDueDate] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [undoTask, setUndoTask] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  const load = async () => {
    try {
      const { data, error } = await supabase
        .from('tasks')
        .select('*')
        .in('status', ['pendente', 'em_andamento'])
        .order('due_date', { ascending: true, nullsFirst: false })
        .limit(20);
      if (error) throw error;
      setTasks(data || []);
    } catch (err) {
      safeError('tasks_load_error', err, { component: 'TasksQuickPanel' });
      setUnavailable(true);
    }
  };

  useEffect(() => { load(); }, []);

  const toggleDone = async (task) => {
    if (togglingId) return;
    setErrorMsg(null);
    setTogglingId(task.id);
    const nextStatus = task.status === 'concluida' ? 'pendente' : 'concluida';
    const nextDone = nextStatus === 'concluida';

    const { error } = await supabase
      .from('tasks')
      .update({ status: nextStatus, done: nextDone, updated_at: new Date().toISOString() })
      .eq('id', task.id);

    setTogglingId(null);

    if (error) {
      safeError('tasks_toggle_error', error, { component: 'TasksQuickPanel' });
      setErrorMsg('Não foi possível atualizar a tarefa. Ela foi mantida aberta.');
      return;
    }

    if (nextDone) {
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      setUndoTask(task);
      setTimeout(() => {
        setUndoTask((curr) => (curr && curr.id === task.id ? null : curr));
      }, 6000);
    } else {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus, done: nextDone } : t)));
    }
  };

  const handleUndo = async () => {
    if (!undoTask || togglingId) return;
    setErrorMsg(null);
    const taskToReopen = undoTask;
    setTogglingId(taskToReopen.id);
    const { error } = await supabase
      .from('tasks')
      .update({ status: 'pendente', done: false, updated_at: new Date().toISOString() })
      .eq('id', taskToReopen.id);
    setTogglingId(null);

    if (error) {
      safeError('tasks_undo_error', error, { component: 'TasksQuickPanel' });
      setErrorMsg('Não foi possível desfazer a conclusão da tarefa. Tente novamente pela aba Tarefas.');
      return;
    }

    setUndoTask(null);
    load();
  };

  const addTask = async (e) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const { data, error } = await supabase
        .from('tasks')
        .insert({
          title: title.trim(),
          priority,
          due_date: dueDate || null,
          ...(profile?.office_id ? { office_id: profile.office_id } : {}),
          status: 'pendente',
          done: false
        })
        .select()
        .single();
      if (error) throw error;
      if (data) setTasks((prev) => [...prev, data]);
      setTitle('');
      setPriority('media');
      setDueDate('');
      setShowForm(false);
    } catch (err) {
      safeError('tasks_add_error', err, { component: 'TasksQuickPanel' });
    } finally {
      setSaving(false);
    }
  };

  const pending = tasks.filter((t) => (t.status ? ['pendente', 'em_andamento'].includes(t.status) : !t.done)).length;

  return (
    <section className="bg-[#1B1D1E] border border-white/[0.06] rounded-2xl shadow-lg p-5" data-testid="tasks-quick-panel">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-bold text-sm text-white flex items-center gap-2">
          <NavIcon name="tasks" size={16} className="text-white" /> Tarefas Jurídicas
          {pending > 0 && (
            <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-[var(--office-accent-soft)] text-[var(--office-accent-fg)] border border-[var(--office-accent-border)] font-bold" data-testid="tasks-pending-count">
              {pending} pendente(s)
            </span>
          )}
        </h2>
        <button
          onClick={() => setShowForm(!showForm)}
          className={`text-xs px-2.5 py-1.5 rounded-md font-semibold transition shadow-sm ${
            showForm
              ? 'bg-gray-800 text-gray-300 hover:text-white border border-white/[0.10]'
              : 'bg-[var(--office-accent)] text-[var(--office-accent-text,#000)] hover:brightness-110'
          }`}
          data-testid="tasks-add-btn"
        >
          {showForm ? 'Cancelar' : '+ Nova Tarefa'}
        </button>
      </div>

      {errorMsg && (
        <div className="mb-3 px-3 py-2 rounded-lg bg-red-950/50 border border-red-800/60 text-red-300 text-xs" role="alert">
          {errorMsg}
        </div>
      )}

      {undoTask && (
        <div className="mb-3 px-3 py-2 rounded-lg bg-neutral-800/70 border border-white/[0.10] text-neutral-200 text-xs flex items-center justify-between gap-2">
          <span>Tarefa &quot;{undoTask.title}&quot; concluída.</span>
          <button
            type="button"
            onClick={handleUndo}
            className="font-bold text-[var(--office-accent-fg)] hover:underline shrink-0"
          >
            Desfazer
          </button>
        </div>
      )}

      {showForm && (
        <form onSubmit={addTask} className="mb-4 p-4 bg-[#1E2022] rounded-xl border border-white/[0.06] space-y-3">
          <input
            type="text"
            required
            placeholder="Título da tarefa (ex: Protocolar contestação)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2 bg-gray-900 border border-white/[0.10] rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-nc-yellow"
            data-testid="task-title-input"
          />
          <div className="flex gap-2 flex-wrap sm:flex-nowrap">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="px-2.5 py-2 bg-gray-900 border border-white/[0.10] text-gray-200 rounded-lg text-xs sm:text-sm flex-1 focus:outline-none focus:ring-1 focus:ring-nc-yellow"
            >
              <option value="alta">Prioridade Alta</option>
              <option value="media">Prioridade Média</option>
              <option value="baixa">Prioridade Baixa</option>
            </select>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-2.5 py-2 bg-gray-900 border border-white/[0.10] text-gray-200 rounded-lg text-xs sm:text-sm flex-1 focus:outline-none focus:ring-1 focus:ring-nc-yellow"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 rounded-xl bg-[var(--office-accent)] hover:brightness-110 text-[var(--office-accent-text,#000)] font-extrabold text-xs sm:text-sm transition shadow disabled:brightness-75 disabled:opacity-60"
          >
            {saving ? 'Salvando...' : 'Adicionar Tarefa'}
          </button>
        </form>
      )}

      {unavailable ? (
        <p className="text-sm text-gray-400 py-3 text-center">Tarefas indisponíveis.</p>
      ) : tasks.length === 0 ? (
        <p className="text-sm text-gray-500 py-4 text-center">Nenhuma tarefa. Clique em "+ Nova Tarefa" para criar.</p>
      ) : (
        <ul className="space-y-2">
          {tasks.map((task) => {
            const p = PRIORITIES[task.priority] || PRIORITIES.media;
            const overdue = task.due_date && !task.done && compareDateOnly(task.due_date, todayDateOnly()) < 0;
            return (
              <li
                key={task.id}
                className={`flex items-center gap-3 p-3 rounded-xl border text-xs sm:text-sm transition ${
                  task.done
                    ? 'bg-gray-900/40 border-white/[0.06] opacity-50'
                    : 'bg-[#1E2022] border-white/[0.06] hover:border-white/[0.15] text-gray-200'
                }`}
              >
                <input
                  type="checkbox"
                  checked={!!task.done}
                  disabled={togglingId === task.id}
                  onChange={() => toggleDone(task)}
                  className="h-4 w-4 accent-[#E6B21A] cursor-pointer rounded disabled:opacity-50"
                  data-testid={`task-check-${task.id}`}
                />
                <span className={`w-2 h-2 rounded-full shrink-0 ${p.dot}`} title={p.label} />
                <span className={`flex-1 font-medium ${task.done ? 'line-through text-gray-500' : 'text-gray-200'}`}>
                  {task.title}
                </span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${p.badge}`}>{p.label}</span>
                {task.due_date && (
                  <span className={`text-[10px] ${overdue ? 'text-red-400 font-bold' : 'text-gray-400'}`}>
                    {formatDateOnlyBR(task.due_date)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
