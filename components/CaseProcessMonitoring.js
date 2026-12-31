import { useState, useEffect, useMemo } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';
import { DATAJUD_COURTS, getCourtByCode } from '../lib/datajudCourts';
import CourtTag from '../lib/courtTag';
import CaseDecisionExtractorModal from './CaseDecisionExtractorModal';
import ConfirmModal from './ConfirmModal';

const FREQUENCY_OPTIONS = [
  { value: 'manual', label: 'Manual' },
  { value: 'diaria', label: 'Diária' },
  { value: 'semanal', label: 'Semanal' },
  { value: 'quinzenal', label: 'Quinzenal' },
  { value: 'mensal', label: 'Mensal' }
];

const CLIENT_ROLES = [
  'autor','reu','requerente','requerido','interessado','terceiro','outro'
];

const REVIEW_STATUS_LABEL = {
  nova: 'Nova',
  revisada: 'Revisada',
  ignorada: 'Ignorada',
  convertida_em_nota: 'Nota',
  convertida_em_agenda: 'Agenda'
};

function formatCNJ(number) {
  const n = String(number || '').replace(/\D/g, '');
  if (n.length !== 20) return number;
  return `${n.slice(0,7)}-${n.slice(7,9)}.${n.slice(9,13)}.${n.slice(13,14)}.${n.slice(14,16)}.${n.slice(16,20)}`;
}

export default function CaseProcessMonitoring({ caseId, userRole }) {
  const [processes, setProcesses] = useState([]);
  const [movements, setMovements] = useState([]);
  const [selectedProcess, setSelectedProcess] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null); // process id
  const [loading, setLoading] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [form, setForm] = useState({ process_number: '', court_code: '', client_role: 'outro', monitoring_frequency: 'manual', is_primary: false });
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [courtSearch, setCourtSearch] = useState('');
  const [noteText, setNoteText] = useState('');
  const [eventForm, setEventForm] = useState({ event_date: '', event_time: '', title: '', description: '', priority: 'media' });
  const [activeMovement, setActiveMovement] = useState(null);
  const [showManualMovementModal, setShowManualMovementModal] = useState(false);
  const [showExtractorModal, setShowExtractorModal] = useState(false);
  const [manualForm, setManualForm] = useState({
    movement_date: new Date().toISOString().slice(0, 10),
    movement_text: '',
    source: 'Projudi TJBA'
  });
  const [savingManual, setSavingManual] = useState(false);
  const [djenItems, setDjenItems] = useState([]);
  const [djenLoading, setDjenLoading] = useState(false);

  const isAdmin = userRole === 'admin';
  const isLawyer = userRole === 'admin' || userRole === 'advogado';

  const filteredByBranch = useMemo(() => {
    const s = courtSearch.toLowerCase().trim();
    const filtered = s
      ? DATAJUD_COURTS.filter((c) =>
          c.code.toLowerCase().includes(s) ||
          c.name.toLowerCase().includes(s) ||
          (c.uf || '').toLowerCase().includes(s)
        )
      : DATAJUD_COURTS;
    return filtered.reduce((acc, c) => {
      if (!acc[c.branch]) acc[c.branch] = [];
      acc[c.branch].push(c);
      return acc;
    }, {});
  }, [courtSearch]);

  useEffect(() => {
    if (caseId) { fetchProcesses(); fetchDjen(); }
  }, [caseId]);

  useEffect(() => {
    if (selectedProcess) fetchMovements(selectedProcess.id);
  }, [selectedProcess]);

  const fetchProcesses = async () => {
    setLoading(true);
    try {
      const data = await apiJson(`/api/case-processes?case_id=${caseId}`, { method: 'GET' });
      setProcesses(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e.message || 'Erro ao carregar processos');
    } finally {
      setLoading(false);
    }
  };

  const fetchMovements = async (processId) => {
    try {
      const data = await apiJson(`/api/case-processes/${processId}/movements?limit=50`, { method: 'GET' });
      setMovements((data && data.data) || (Array.isArray(data) ? data : []));
    } catch (e) {
      console.error('[PROCESS-MONITORING] Erro ao carregar movimentações:', e);
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    setError(null); setMessage(null);
    try {
      const data = await apiJson('/api/case-processes', {
        method: 'POST',
        body: JSON.stringify({ ...form, case_id: caseId })
      });
      setMessage('Processo cadastrado.');
      setForm({ process_number: '', court_code: '', client_role: 'outro', monitoring_frequency: 'manual', is_primary: false });
      setShowForm(false);
      fetchProcesses();
      setSelectedProcess(data);
    } catch (e) {
      setError(e.message || 'Erro ao cadastrar processo');
    }
  };

  const handleQuery = async (process) => {
    setQuerying(true); setError(null); setMessage(null);
    try {
      const data = await apiJson(`/api/case-processes/${process.id}/query`, {
        method: 'POST'
      });
      if (data.new_movements_count > 0) {
        setMessage(`${data.new_movements_count} nova(s) movimentação(ões) detectada(s) — aguardando revisão jurídica.`);
      } else if (data.status === 'success') {
        setMessage('Nenhuma movimentação nova desde a última consulta.');
      } else if (data.status === 'not_found') {
        setMessage('Processo não localizado na fonte consultada. Confira número e tribunal.');
      } else if (data.status === 'restricted') {
        setMessage('Dados não disponíveis pela fonte pública. Acompanhe pelo sistema oficial apropriado.');
      } else if (data.status === 'rate_limited') {
        setMessage('Consulta temporariamente indisponível (rate limit). Tente mais tarde.');
      } else {
        setMessage(data.message || 'Consulta concluída sem alterações.');
      }
      // refresh selected process movements
      await fetchProcesses();
      if (selectedProcess && selectedProcess.id === process.id) await fetchMovements(process.id);
    } catch (e) {
      setError(e.message || 'Erro na consulta ao DataJud.');
    } finally {
      setQuerying(false);
    }
  };

  const handleReview = async (movementId, status, notes = null) => {
    try {
      await apiJson(`/api/process-movements/${movementId}/review`, {
        method: 'POST',
        body: JSON.stringify({ review_status: status, review_notes: notes })
      });
      if (selectedProcess) fetchMovements(selectedProcess.id);
    } catch (e) {
      setError(e.message || 'Erro ao revisar movimentação');
    }
  };

  const handleCreateNote = async (movementId) => {
    if (!noteText.trim()) return;
    try {
      await apiJson(`/api/process-movements/${movementId}/create-note`, {
        method: 'POST',
        body: JSON.stringify({ note: noteText.trim() })
      });
      setNoteText(''); setActiveMovement(null);
      if (selectedProcess) fetchMovements(selectedProcess.id);
    } catch (e) {
      setError(e.message || 'Erro ao criar nota');
    }
  };

  const handleCreateAgenda = async (movementId) => {
    if (!eventForm.event_date || !eventForm.title) return;
    try {
      await apiJson(`/api/process-movements/${movementId}/create-agenda-event`, {
        method: 'POST',
        body: JSON.stringify(eventForm)
      });
      setEventForm({ event_date: '', event_time: '', title: '', description: '', priority: 'media' });
      setActiveMovement(null);
      if (selectedProcess) fetchMovements(selectedProcess.id);
    } catch (e) {
      setError(e.message || 'Erro ao criar evento');
    }
  };

  const handleSaveManualMovement = async (e) => {
    e.preventDefault();
    if (!selectedProcess || !manualForm.movement_text.trim() || savingManual) return;
    setSavingManual(true);
    setError(null);
    setMessage(null);
    try {
      await apiJson(`/api/case-processes/${selectedProcess.id}/movements`, {
        method: 'POST',
        body: JSON.stringify(manualForm)
      });
      setMessage('Movimentação registrada com sucesso no histórico do processo.');
      setManualForm({
        movement_date: new Date().toISOString().slice(0, 10),
        movement_text: '',
        source: 'Projudi TJBA'
      });
      setShowManualMovementModal(false);
      fetchMovements(selectedProcess.id);
    } catch (e) {
      setError(e.message || 'Erro ao salvar movimentação manual.');
    } finally {
      setSavingManual(false);
    }
  };

  const fetchDjen = async () => {
    setDjenLoading(true);
    try {
      const data = await apiJson(`/api/djen/comunicacoes?case_id=${caseId}&days=365&limit=50`, { method: 'GET' });
      setDjenItems((data && data.items) || []);
    } catch (e) {
      setDjenItems([]);
    } finally {
      setDjenLoading(false);
    }
  };

  const handleDelete = (id) => setPendingDelete(id);

  const doDelete = async (id) => {
    try {
      await apiJson(`/api/case-processes?id=${id}`, { method: 'DELETE' });
      setSelectedProcess(null);
      fetchProcesses();
    } catch (e) {
      setError(e.message || 'Erro ao remover processo');
    }
  };

  if (!caseId) return <p className="p-4 text-gray-500">Selecione um caso para monitorar processos.</p>;

  return (
    <div className="p-4">
      {error && <div className="mb-3 p-2 bg-red-100 text-red-700 rounded">{error}</div>}
      {message && <div className="mb-3 p-2 bg-blue-100 text-blue-800 rounded">{message}</div>}

      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-bold"><span className="inline-flex items-center gap-1.5"><NavIcon name="scale" size={18} /> Monitoramento Processual</span></h3>
        <button onClick={() => setShowForm(!showForm)} className="px-3.5 py-1.5 nc-btn-accent hover:brightness-110 font-bold rounded-lg text-xs transition">
          {showForm ? 'Cancelar' : '+ Adicionar processo'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleAdd} className="bg-[#1B1D1E] p-4 rounded shadow mb-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
            <div>
              <label className="block text-sm font-medium">Número CNJ</label>
              <input
                value={form.process_number}
                onChange={(e) => setForm({ ...form, process_number: e.target.value })}
                placeholder="0001234-56.2026.8.05.0123"
                className="w-full px-3 py-2 border rounded"
              />
            </div>
            <div>
              <label className="block text-sm font-medium">Tribunal</label>
              <input
                value={courtSearch}
                onChange={(e) => setCourtSearch(e.target.value)}
                placeholder="Buscar por sigla, nome ou UF"
                className="w-full px-3 py-2 border rounded mb-1"
              />
              <select
                value={form.court_code}
                onChange={(e) => setForm({ ...form, court_code: e.target.value })}
                className="w-full px-3 py-2 border rounded"
                required
              >
                <option value="">Selecione o tribunal...</option>
                {Object.entries(filteredByBranch).map(([branch, courts]) => (
                  <optgroup key={branch} label={branch}>
                    {courts.map((c) => (
                      <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {form.court_code && (
                <p className="text-xs text-green-700 mt-1">
                  Selecionado: {getCourtByCode(form.court_code)?.code} — {getCourtByCode(form.court_code)?.name}
                </p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium">Polo do cliente</label>
              <select
                value={form.client_role}
                onChange={(e) => setForm({ ...form, client_role: e.target.value })}
                className="w-full px-3 py-2 border rounded"
              >
                {CLIENT_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium">Frequência sugerida</label>
              <select
                value={form.monitoring_frequency}
                onChange={(e) => setForm({ ...form, monitoring_frequency: e.target.value })}
                className="w-full px-3 py-2 border rounded"
              >
                {FREQUENCY_OPTIONS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </div>
          </div>
          <div className="flex items-center gap-2 mb-3">
            <input
              id="is_primary"
              type="checkbox"
              checked={form.is_primary}
              onChange={(e) => setForm({ ...form, is_primary: e.target.checked })}
            />
            <label htmlFor="is_primary" className="text-sm">Processo principal deste caso</label>
          </div>
          <button type="submit" className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700">Salvar</button>
        </form>
      )}

      {loading ? <p>Carregando...</p> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <h4 className="font-semibold mb-2">Processos vinculados</h4>
            {processes.length === 0 && <p className="text-gray-500">Nenhum processo cadastrado.</p>}
            <div className="space-y-2">
              {processes.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setSelectedProcess(p)}
                  className={`p-3 border rounded-xl cursor-pointer transition ${selectedProcess?.id === p.id ? 'bg-[#1E2022] border-yellow-500/60 ring-1 ring-yellow-500/40 text-white' : 'bg-[#181A1B] border-gray-800 hover:border-gray-700'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="font-mono font-medium min-w-0 break-all">{formatCNJ(p.process_number)}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-[#2A2D2F] text-gray-300 border border-gray-700 max-w-full whitespace-normal break-words">{p.monitoring_status}</span>
                  </div>
                  <div className="text-sm text-gray-400 inline-flex items-center gap-1.5">{(p.court_name || p.court_code) && <CourtTag value={p.court_name || p.court_code?.toUpperCase()} />} {p.is_primary && '• Principal'}</div>
                  <div className="text-xs text-gray-500">Última consulta: {p.last_checked_at ? new Date(p.last_checked_at).toLocaleString('pt-BR') : '—'}</div>
                  <div className="mt-2 flex gap-2">
                    <button
                      onClick={(e) => { e.stopPropagation(); handleQuery(p); }}
                      disabled={querying}
                      className="text-xs px-2.5 py-1 nc-badge nc-badge-blue rounded-md hover:brightness-110 transition"
                    >
                      {querying ? 'Consultando...' : <span className="inline-flex items-center gap-1.5"><NavIcon name="refresh" size={13} /> Consultar agora</span>}
                    </button>
                    {isLawyer && (
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDelete(p.id); }}
                        className="text-xs px-2.5 py-1 bg-red-950/40 text-red-300 border border-red-800/60 rounded-md hover:bg-red-900/60 transition"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {selectedProcess && (
            <div className="bg-[#1B1D1E] p-4 border rounded">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h4 className="font-semibold flex items-center gap-1.5 text-white">
                  <NavIcon name="file" size={14} /> Movimentações
                </h4>
                {isLawyer && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowExtractorModal(true)}
                      className="px-2.5 py-1 text-xs nc-btn-accent rounded font-semibold transition inline-flex items-center gap-1"
                      title="Analisar despacho ou decisão do processo com IA"
                    >
                      <NavIcon name="bot" size={14} /> Analisar com IA
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowManualMovementModal(!showManualMovementModal)}
                      className="px-2.5 py-1 text-xs bg-[#1E2022] border border-[#2A2D2F] text-gray-200 hover:bg-[#2A2D2F] rounded font-semibold transition"
                    >
                      {showManualMovementModal ? <span className="inline-flex items-center gap-1"><NavIcon name="x" size={12} /> Cancelar</span> : '+ Andamento Manual (Projudi / PJe)'}
                    </button>
                  </div>
                )}
              </div>

              {showManualMovementModal && (
                <form onSubmit={handleSaveManualMovement} className="mb-4 p-3.5 bg-[#181A1B] border border-gray-800 rounded-lg space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-yellow-400">Registrar Andamento Recente</span>
                    <span className="text-[11px] text-gray-500">Ideal quando o DataJud atrasa ou está em timeout</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-gray-300 mb-0.5">Data da Decisão / Andamento</label>
                      <input
                        type="date"
                        required
                        value={manualForm.movement_date}
                        onChange={(e) => setManualForm({ ...manualForm, movement_date: e.target.value })}
                        className="w-full px-2 py-1 border rounded text-xs text-white bg-[#1B1D1E]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-gray-300 mb-0.5">Fonte (Tribunal / Sistema)</label>
                      <input
                        type="text"
                        placeholder="Ex: Projudi TJBA, PJe, DJE..."
                        value={manualForm.source}
                        onChange={(e) => setManualForm({ ...manualForm, source: e.target.value })}
                        className="w-full px-2 py-1 border rounded text-xs text-white bg-[#1B1D1E]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-gray-300 mb-0.5">Texto do Andamento / Decisão</label>
                    <textarea
                      required
                      rows={3}
                      placeholder="Cole o teor da decisão ou certidão (ex: Negado provimento ao recurso da TAM, mantida sentença, 20% honorários)..."
                      value={manualForm.movement_text}
                      onChange={(e) => setManualForm({ ...manualForm, movement_text: e.target.value })}
                      className="w-full px-2.5 py-1.5 border rounded text-xs text-white bg-[#1B1D1E]"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowManualMovementModal(false)}
                      className="px-3 py-1 text-xs border rounded text-gray-400 hover:bg-gray-100"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingManual}
                      className="px-3 py-1 text-xs bg-indigo-600 text-white rounded font-bold hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {savingManual ? 'Salvando...' : 'Salvar no Histórico'}
                    </button>
                  </div>
                </form>
              )}
              {movements.length === 0 && <p className="text-gray-500">Nenhuma movimentação registrada.</p>}
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {movements.map((m) => (
                  <div key={m.id} className={`p-3 rounded border ${m.review_status === 'nova' ? 'bg-yellow-50 border-yellow-300' : 'bg-[#181A1B]'}`}>
                    <div className="text-xs text-gray-500">
                      {m.movement_date ? new Date(m.movement_date).toLocaleString('pt-BR') : '—'} • {m.source}
                    </div>
                    <div className="text-sm mt-1">{m.movement_text}</div>
                    <div className="text-xs mt-1">
                      Status: <span className="font-medium">{REVIEW_STATUS_LABEL[m.review_status] || m.review_status}</span>
                    </div>
                    {isLawyer && m.review_status === 'nova' && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button onClick={() => handleReview(m.id, 'revisada')} className="text-xs px-2 py-1 nc-badge nc-badge-emerald rounded hover:brightness-110"><span className="inline-flex items-center gap-1"><NavIcon name="check" size={11} /> Revisada</span></button>
                        <button onClick={() => handleReview(m.id, 'ignorada')} className="text-xs px-2 py-1 nc-badge nc-badge-neutral rounded hover:brightness-110">Ignorar</button>
                        <button onClick={() => setActiveMovement({ ...m, mode: 'note' })} className="text-xs px-2 py-1 nc-badge nc-badge-blue rounded hover:brightness-110">Criar nota</button>
                        <button onClick={() => setActiveMovement({ ...m, mode: 'agenda' })} className="text-xs px-2 py-1 nc-badge nc-badge-purple rounded hover:brightness-110">Criar agenda</button>
                      </div>
                    )}
                    {activeMovement?.id === m.id && activeMovement.mode === 'note' && (
                      <div className="mt-2">
                        <textarea
                          value={noteText}
                          onChange={(e) => setNoteText(e.target.value)}
                          placeholder="Texto da nota interna"
                          className="w-full px-2 py-1 border rounded text-sm"
                          rows={2}
                        />
                        <div className="flex gap-2 mt-1">
                          <button onClick={() => handleCreateNote(m.id)} className="text-xs px-2 py-1 bg-green-600 text-white rounded">Salvar nota</button>
                          <button onClick={() => setActiveMovement(null)} className="text-xs px-2 py-1 bg-gray-300 rounded">Cancelar</button>
                        </div>
                      </div>
                    )}
                    {activeMovement?.id === m.id && activeMovement.mode === 'agenda' && (
                      <div className="mt-2 grid grid-cols-1 gap-2">
                        <input type="date" value={eventForm.event_date} onChange={(e) => setEventForm({ ...eventForm, event_date: e.target.value })} className="px-2 py-1 border rounded text-sm" />
                        <input type="time" value={eventForm.event_time} onChange={(e) => setEventForm({ ...eventForm, event_time: e.target.value })} className="px-2 py-1 border rounded text-sm" />
                        <input type="text" value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} placeholder="Título" className="px-2 py-1 border rounded text-sm" />
                        <input type="text" value={eventForm.description} onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })} placeholder="Descrição" className="px-2 py-1 border rounded text-sm" />
                        <select value={eventForm.priority} onChange={(e) => setEventForm({ ...eventForm, priority: e.target.value })} className="px-2 py-1 border rounded text-sm">
                          <option value="baixa">Baixa</option>
                          <option value="media">Média</option>
                          <option value="alta">Alta</option>
                        </select>
                        <div className="flex gap-2">
                          <button onClick={() => handleCreateAgenda(m.id)} className="text-xs px-2 py-1 bg-green-600 text-white rounded">Salvar evento</button>
                          <button onClick={() => setActiveMovement(null)} className="text-xs px-2 py-1 bg-gray-300 rounded">Cancelar</button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-6 border-t border-gray-800 pt-4">
        <h4 className="font-semibold mb-2 inline-flex items-center gap-1.5">
          <NavIcon name="file" size={15} /> Intimações publicadas no DJE
        </h4>
        <p className="text-xs text-gray-500 mb-3">
          Publicações oficiais do Diário de Justiça Eletrônico Nacional vinculadas aos processos deste caso (coletadas diariamente via API CNJ).
        </p>
        {djenLoading ? <p className="text-sm text-gray-500">Carregando intimações...</p> : (
          djenItems.length === 0
            ? <p className="text-sm text-gray-500">Nenhuma intimação encontrada para este caso.</p>
            : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {djenItems.map((c) => (
                  <div key={c.id} className={`p-3 rounded-xl border ${c.review_status === 'nova' ? 'bg-yellow-50 border-yellow-300' : 'bg-[#181A1B] border-gray-800'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-xs font-semibold text-yellow-500">{c.tipo_comunicacao || 'Comunicação'} <span className="text-gray-400 font-normal">— {c.sigla_tribunal}</span></span>
                      <span className="text-xs text-gray-500">{c.data_disponibilizacao ? c.data_disponibilizacao.split('-').reverse().join('/') : '—'}</span>
                    </div>
                    <div className="text-sm mt-1 text-gray-200 font-mono break-all">{c.numero_processo}</div>
                    {c.nome_orgao && <div className="text-xs text-gray-500 mt-0.5">{c.nome_orgao}</div>}
                    {c.texto && <div className="text-sm mt-1 text-gray-300 whitespace-pre-wrap">{c.texto.length > 400 ? `${c.texto.slice(0, 400)}…` : c.texto}</div>}
                    {c.link && (
                      <a href={c.link} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 underline">
                        <NavIcon name="link" size={11} /> Inteiro teor no DJE
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )
        )}
      </div>
      {showExtractorModal && (
        <CaseDecisionExtractorModal
          caseItem={{ id: caseId, process_number: selectedProcess?.process_number }}
          onClose={() => setShowExtractorModal(false)}
          onRefresh={() => {
            if (selectedProcess) fetchMovements(selectedProcess.id);
          }}
        />
      )}

      <ConfirmModal
        isOpen={!!pendingDelete}
        title="Remover do monitoramento"
        confirmText="Remover"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => { const id = pendingDelete; setPendingDelete(null); doDelete(id); }}
      >
        <p>Remover este processo do monitoramento? Novas movimentações não serão mais capturadas.</p>
      </ConfirmModal>
    </div>
  );
}


