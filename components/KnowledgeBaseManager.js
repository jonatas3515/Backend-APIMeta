import { useState, useEffect } from 'react';
import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import { useToast } from '../lib/useToast';
import ConfirmModal from './ConfirmModal';
import NavIcon from './NavIcons';

const DOC_TYPES = ['modelo_peca', 'clausula', 'tese', 'checklist', 'jurisprudencia'];

export default function KnowledgeBaseManager() {
  const { addToast } = useToast();
  const { profile } = useAuth();
  const canWrite = profile?.role === 'admin' || profile?.role === 'advogado' || profile?.role === 'master';
  const [documents, setDocuments] = useState([]);
  const [pendingStatus, setPendingStatus] = useState(null); // { id, status }
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    title: '',
    type: 'modelo_peca',
    area: '',
    tribunal: '',
    tags: '',
    version: 'v1.0',
    content: ''
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchDocuments();
  }, [statusFilter]);

  const fetchDocuments = async () => {
    setLoading(true);
    try {
      const status = statusFilter === 'all' ? 'all' : statusFilter;
      const data = await apiJson(`/api/knowledge/documents?status=${status}`, { method: 'GET' });
      setDocuments((data && data.documents) || (Array.isArray(data) ? data : []));
    } catch (error) {
      console.error('[KNOWLEDGE] Erro ao listar documentos:', error);
      addToast('Erro ao carregar documentos', 'error');
    } finally {
      setLoading(false);
    }
  };

  const openCreate = () => {
    setEditing(null);
    setForm({
      title: '',
      type: 'modelo_peca',
      area: '',
      tribunal: '',
      tags: '',
      version: 'v1.0',
      content: ''
    });
    setShowForm(true);
  };

  const openEdit = async (doc) => {
    try {
      const data = await apiJson(`/api/knowledge/documents?id=${doc.id}`);
      const full = (data && data.document) || doc;
      setEditing(full);
      setForm({
        title: full.title || '',
        type: full.type || 'modelo_peca',
        area: full.area || '',
        tribunal: full.tribunal || '',
        tags: Array.isArray(full.tags) ? full.tags.join(', ') : '',
        version: full.version || 'v1.0',
        content: full.content || ''
      });
      setShowForm(true);
    } catch (error) {
      console.error('[KNOWLEDGE] Erro ao abrir documento:', error);
      addToast('Erro ao carregar documento para revisão', 'error');
    }
  };

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
  };

  const handleSave = async () => {
    if (!form.title || !form.type || !form.content) {
      addToast('Título, tipo e conteúdo são obrigatórios.', 'error');
      return;
    }

    const payload = {
      ...form,
      area: form.area || null,
      tribunal: form.tribunal || null,
      tags: form.tags.split(',').map(t => t.trim()).filter(Boolean)
    };

    setSaving(true);
    try {
      if (editing) {
        await apiJson('/api/knowledge/documents', {
          method: 'PUT',
          body: JSON.stringify({ ...payload, id: editing.id })
        });
      } else {
        await apiJson('/api/knowledge/documents', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      }
      closeForm();
      fetchDocuments();
    } catch (error) {
      console.error('[KNOWLEDGE] Erro ao salvar:', error);
      addToast(error.message || 'Erro ao salvar documento', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = (id, newStatus) => {
    setPendingStatus({ id, status: newStatus });
  };

  const confirmStatusChange = async () => {
    const { id, status: newStatus } = pendingStatus;
    setPendingStatus(null);
    try {
      await apiJson('/api/knowledge/documents', {
        method: 'PATCH',
        body: JSON.stringify({ id, status: newStatus })
      });
      fetchDocuments();
    } catch (error) {
      console.error('[KNOWLEDGE] Erro ao alterar status:', error);
      addToast(error.message || 'Erro ao alterar status', 'error');
    }
  };

  const filteredDocs = documents.filter(d =>
    !search ||
    (d.title || '').toLowerCase().includes(search.toLowerCase()) ||
    (d.preview || '').toLowerCase().includes(search.toLowerCase())
  );

  const statusBadge = (status) => {
    const colors = {
      rascunho: 'nc-badge nc-badge-neutral',
      revisado: 'nc-badge nc-badge-amber',
      aprovado: 'nc-badge nc-badge-emerald'
    };
    return (
      <span className={`text-xs px-2 py-1 rounded ${colors[status] || colors.rascunho}`}>
        {status}
      </span>
    );
  };

  return (
    <div className="w-full min-w-0 max-w-full overflow-x-hidden p-3 sm:p-6 bg-nc-surface min-h-full max-h-screen overflow-y-auto pb-24 md:pb-6">
      <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2"><NavIcon name="knowledge" size={22} /> Base de Conhecimento (RAG)</h2>
          <p className="mt-2 rounded-lg border px-3 py-2 text-xs nc-notice-amber inline-flex items-center gap-1.5 break-words">
            <NavIcon name="warning" size={12} /> Revise anonimização, artigos e jurisprudência antes de aprovar.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full md:w-auto">
          <input
            type="text"
            placeholder="Buscar documento..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:w-64 px-3 py-2 border border-gray-800 rounded-lg text-sm bg-[#1B1D1E] text-white focus:border-nc-yellow focus:outline-none"
          />
          <div className="flex gap-2 w-full sm:w-auto">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="flex-1 sm:flex-none px-3 py-2 border border-gray-800 rounded-lg text-sm bg-[#1B1D1E] text-white focus:border-nc-yellow focus:outline-none"
            >
              <option value="all">Todos</option>
              <option value="rascunho">Rascunho</option>
              <option value="revisado">Revisado</option>
              <option value="aprovado">Aprovado</option>
            </select>
            {canWrite && (
              <button
                onClick={openCreate}
                className="flex-1 sm:flex-none px-2.5 py-1.5 nc-btn-accent font-semibold rounded-md text-xs whitespace-nowrap transition inline-flex items-center gap-1"
              >
                <NavIcon name="plus" size={12} /> Novo
              </button>
            )}
          </div>
        </div>
      </div>

      {showForm && (
        <div className="mb-6 p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] text-white shadow-sm">
          <h3 className="text-lg font-bold mb-4">
            {editing ? 'Revisar versão anonimizada' : 'Novo Documento (será salvo como rascunho)'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <input
              type="text"
              placeholder="Título"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
            />
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
            >
              {DOC_TYPES.map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Área (opcional)"
              value={form.area}
              onChange={(e) => setForm({ ...form, area: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
            />
            <input
              type="text"
              placeholder="Tribunal (opcional)"
              value={form.tribunal}
              onChange={(e) => setForm({ ...form, tribunal: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
            />
            <input
              type="text"
              placeholder="Tags (separadas por vírgula)"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
            />
            <input
              type="text"
              placeholder="Versão"
              value={form.version}
              onChange={(e) => setForm({ ...form, version: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
            />
          </div>
          <div className="mb-4">
            <textarea
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              className="w-full max-w-full min-w-0 px-3 py-2 bg-[#1E2022] border border-[#2A2D2F] rounded text-gray-100 placeholder-gray-500 font-mono text-sm focus:outline-none focus:border-nc-yellow"
              rows="12"
              placeholder="Conteúdo do documento (será anonimizado e dividido em chunks automaticamente)"
            />
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 nc-btn-accent rounded font-bold disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <NavIcon name="save" size={13} /> {saving ? 'Salvando...' : 'Salvar'}
            </button>
            <button
              onClick={closeForm}
              className="px-4 py-2 bg-[#1E2022] text-gray-300 border border-[#2A2D2F] rounded hover:bg-[#2A2D2F] transition"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-center text-gray-500">Carregando documentos...</p>
      ) : filteredDocs.length === 0 ? (
        <p className="text-center text-gray-500">Nenhum documento encontrado</p>
      ) : (
        <div className="space-y-4">
          {filteredDocs.map(doc => (
            <div key={doc.id} className="p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] text-white shadow-sm">
              <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-2 mb-2">
                <div>
                  <h4 className="font-bold text-base sm:text-lg text-gray-100 break-words">{doc.title}</h4>
                  <div className="flex flex-wrap gap-2 mt-1 text-sm text-gray-400">
                    <span>{doc.type}</span>
                    {doc.area && <span>· {doc.area}</span>}
                    {doc.tribunal && <span>· {doc.tribunal}</span>}
                    {doc.version && <span>· {doc.version}</span>}
                    {doc.chunk_count !== undefined && <span>· {doc.chunk_count} chunks</span>}
                  </div>
                </div>
                {canWrite && (
                  <div className="flex flex-wrap gap-1.5 mt-2 md:mt-0">
                    {doc.status === 'rascunho' && (
                      <button
                        onClick={() => handleStatusChange(doc.id, 'revisado')}
                        className="text-xs px-2.5 py-1.5 nc-btn rounded font-semibold inline-flex items-center gap-1"
                      >
                        <NavIcon name="check" size={11} /> Marcar revisado
                      </button>
                    )}
                    {doc.status !== 'aprovado' && (
                      <button
                        onClick={() => handleStatusChange(doc.id, 'aprovado')}
                        className="text-xs px-2.5 py-1.5 nc-btn-accent rounded font-semibold inline-flex items-center gap-1"
                      >
                        <NavIcon name="check" size={11} /> Aprovar
                      </button>
                    )}
                    {doc.status !== 'rascunho' && (
                      <button
                        onClick={() => handleStatusChange(doc.id, 'rascunho')}
                        className="text-xs px-2.5 py-1.5 nc-btn rounded font-semibold inline-flex items-center gap-1"
                      >
                        <NavIcon name="back" size={11} /> Voltar a rascunho
                      </button>
                    )}
                    <button
                      onClick={() => openEdit(doc)}
                      className="text-xs px-2.5 py-1.5 nc-btn rounded font-semibold inline-flex items-center gap-1"
                    >
                      <NavIcon name="pencil" size={11} /> Editar
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-1 max-w-full overflow-hidden mb-2">
                {statusBadge(doc.status)}
                {Array.isArray(doc.tags) && doc.tags.map(tag => (
                  <span key={tag} className="nc-badge nc-badge-neutral text-xs px-2 py-1 rounded">
                    {tag}
                  </span>
                ))}
              </div>

              <p className="text-sm text-gray-500 mb-2">
                Última atualização: {new Date(doc.updated_at).toLocaleString('pt-BR')}
              </p>

              <div className="bg-[#181A1B] p-2.5 sm:p-3 rounded border border-gray-800 text-xs sm:text-sm text-gray-300 max-h-32 overflow-y-auto whitespace-pre-line break-words break-all">
                {doc.preview || 'Sem prévia'}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmModal
        isOpen={!!pendingStatus}
        title={pendingStatus?.status === 'aprovado' ? 'Aprovar documento' : 'Alterar status'}
        confirmText={pendingStatus?.status === 'aprovado' ? 'Aprovar' : 'Confirmar'}
        onCancel={() => setPendingStatus(null)}
        onConfirm={confirmStatusChange}
      >
        {pendingStatus?.status === 'aprovado' ? (
          <>
            <p>Aprovar este documento?</p>
            <p className="text-xs text-gray-400">Revise anonimização, artigos e jurisprudência antes de aprovar. Após a aprovação, ele passará a ser utilizado pelo Assistente IA.</p>
          </>
        ) : (
          <p>Alterar status para <strong className="text-white">{pendingStatus?.status}</strong>?</p>
        )}
      </ConfirmModal>
    </div>
  );
}



