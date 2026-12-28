import { useState, useEffect } from 'react';
import NavIcon from './NavIcons';
import { useAuth } from '../lib/useAuth';
import { apiJson } from '../lib/apiClient';
import { useToast } from '../lib/useToast';
import ConfirmModal from './ConfirmModal';
import { DOCUMENT_STATUS_LABELS, DOCUMENT_STATUS_COLORS } from '../lib/documentChecklists';

const ALL_STATUSES = Object.keys(DOCUMENT_STATUS_LABELS);

export default function DocumentChecklist({ caseItem, onClose }) {
  const { profile } = useAuth();
  const { addToast } = useToast();
  const isPrivileged = profile?.role === 'admin' || profile?.role === 'advogado';

  const [pendingDelete, setPendingDelete] = useState(null); // { kind: 'item'|'template', id }
  const [obsPrompt, setObsPrompt] = useState(null); // { itemId, value }

  const [items, setItems] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState({});
  const [adminOpen, setAdminOpen] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [newItemName, setNewItemName] = useState('');

  useEffect(() => {
    fetchChecklist();
    if (isPrivileged) {
      fetchTemplates();
    }
  }, [caseItem.id, isPrivileged]);

  const fetchChecklist = async () => {
    try {
      setLoading(true);
      const data = await apiJson(
        `/api/document-checklists?case_id=${caseItem.id}&sync=true`,
        { method: 'GET' }
      );
      setItems(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao carregar checklist:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchTemplates = async () => {
    try {
      const data = await apiJson(
        `/api/document-checklist-templates?case_type=${encodeURIComponent(caseItem.case_type || '')}`,
        { method: 'GET' }
      );
      setTemplates(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao carregar templates:', error);
    }
  };

  const handleStatusChange = async (itemId, newStatus) => {
    try {
      setSaving(prev => ({ ...prev, [itemId]: true }));
      await apiJson(
        `/api/document-checklists?id=${itemId}`,
        { method: 'PATCH', body: JSON.stringify({ status: newStatus }) }
      );
      await fetchChecklist();
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao atualizar status:', error);
      addToast(error.message || 'Erro ao atualizar status', 'error');
    } finally {
      setSaving(prev => ({ ...prev, [itemId]: false }));
    }
  };

  const handleObservacaoChange = async (itemId, observacao) => {
    try {
      await apiJson(
        `/api/document-checklists?id=${itemId}`,
        { method: 'PATCH', body: JSON.stringify({ observacao }) }
      );
      await fetchChecklist();
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao salvar observacao:', error);
    }
  };

  const handleAddTemplate = async () => {
    if (!newTemplateName.trim()) return;
    try {
      await apiJson(
        '/api/document-checklist-templates',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            case_type: caseItem.case_type,
            document_name: newTemplateName.trim(),
            title: newTemplateName.trim()
          })
        }
      );
      setNewTemplateName('');
      await fetchTemplates();
      await fetchChecklist();
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao adicionar template:', error);
      addToast('Erro ao adicionar template', 'error');
    }
  };

  const handleAddItem = async () => {
    if (!newItemName.trim()) return;
    try {
      await apiJson(
        '/api/document-checklists',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            case_id: caseItem.id,
            document_name: newItemName.trim(),
            title: newItemName.trim(),
            status: 'pendente'
          })
        }
      );
      setNewItemName('');
      await fetchChecklist();
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao adicionar item:', error);
      addToast('Erro ao adicionar item', 'error');
    }
  };

  const handleDeleteItem = (itemId) => setPendingDelete({ kind: 'item', id: itemId });

  const doDeleteItem = async (itemId) => {
    try {
      await apiJson(`/api/document-checklists?id=${itemId}`, { method: 'DELETE' });
      await fetchChecklist();
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao remover item:', error);
      addToast('Erro ao remover item', 'error');
    }
  };

  const handleDeleteTemplate = (templateId) => setPendingDelete({ kind: 'template', id: templateId });

  const doDeleteTemplate = async (templateId) => {
    try {
      await apiJson(`/api/document-checklist-templates?id=${templateId}`, { method: 'DELETE' });
      await fetchTemplates();
    } catch (error) {
      console.error('[DOCUMENT_CHECKLIST] Erro ao desativar template:', error);
      addToast('Erro ao desativar template', 'error');
    }
  };

  const total = items.length;
  const done = items.filter(i => i.status === 'revisado' || i.status === 'dispensado').length;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-[#1B1D1E] rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="p-4 border-b flex justify-between items-center">
          <div>
            <h3 className="text-lg font-bold">Checklist de Documentos</h3>
            <p className="text-sm text-gray-500">{caseItem.title}</p>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300 text-xl">&times;</button>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          {caseItem.case_type ? (
            <p className="text-sm text-gray-400 mb-4">Tipo: <span className="font-medium">{caseItem.case_type}</span></p>
          ) : (
            <p className="text-sm text-red-600 mb-4">Caso sem tipo definido. O checklist nao pode ser sincronizado automaticamente.</p>
          )}

          <div className="mb-6">
            <div className="flex justify-between text-sm mb-1">
              <span className="font-medium">{done} de {total} documentos concluidos</span>
              <span className="font-bold">{percent}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-3">
              <div
                className={`h-3 rounded-full transition-all duration-300 ${
                  percent === 100 ? 'bg-green-500' : percent >= 50 ? 'bg-yellow-500' : 'bg-red-500'
                }`}
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>

          {loading ? (
            <p className="text-center text-gray-500">Carregando checklist...</p>
          ) : (
            <div className="space-y-3">
              {items.length === 0 ? (
                <p className="text-center text-gray-500">Nenhum documento configurado para este tipo de caso.</p>
              ) : (
                items.map((item) => (
                  <div key={item.id} className="border rounded p-3 bg-[#181A1B]">
                    <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-2">
                      <div className="flex-1">
                        <p className="font-medium text-sm">{item.title || item.document_name}</p>
                        {item.description && (
                          <p className="text-xs text-gray-400 mt-1">{item.description}</p>
                        )}
                        {item.is_sensitive && (
                          <span className="text-xs text-red-600 font-bold">SENSIVEL</span>
                        )}
                        {item.observacao && (
                          <p className="text-xs text-gray-500 mt-1">Obs: {item.observacao}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2 py-1 rounded text-xs border ${DOCUMENT_STATUS_COLORS[item.status] || 'bg-gray-100'}`}>
                          {DOCUMENT_STATUS_LABELS[item.status] || item.status}
                        </span>

                        <select
                          value={item.status}
                          onChange={(e) => handleStatusChange(item.id, e.target.value)}
                          disabled={saving[item.id]}
                          className="text-xs border rounded px-2 py-1"
                        >
                          {ALL_STATUSES.map(s => (
                            <option key={s} value={s}>{DOCUMENT_STATUS_LABELS[s]}</option>
                          ))}
                        </select>

                        {isPrivileged && (
                          <button
                            onClick={() => setObsPrompt({ itemId: item.id, value: item.observacao || '' })}
                            className="text-blue-600 hover:text-blue-800 text-xs"
                          >
                            Obs
                          </button>
                        )}

                        {isPrivileged && (
                          <button
                            onClick={() => handleDeleteItem(item.id)}
                            className="text-red-500 hover:text-red-700 text-xs"
                            aria-label="Remover item"
                          >
                            <NavIcon name="x" size={18} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}

              {isPrivileged && (
                <div className="flex gap-2 pt-2">
                  <input
                    type="text"
                    placeholder="Novo documento..."
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    className="flex-1 px-3 py-2 border rounded text-sm"
                  />
                  <button
                    onClick={handleAddItem}
                    className="px-3 py-2 bg-blue-600 text-white rounded text-sm hover:bg-blue-700"
                  >
                    + Adicionar
                  </button>
                </div>
              )}
            </div>
          )}

          {isPrivileged && (
            <div className="mt-6 border-t pt-4">
              <button
                onClick={() => setAdminOpen(!adminOpen)}
                className="text-sm text-blue-600 hover:underline font-medium"
              >
                {adminOpen ? 'Ocultar' : 'Gerenciar templates'} ({templates.length})
              </button>

              {adminOpen && (
                <div className="mt-3 space-y-3">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Nome do documento padrao..."
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      className="flex-1 px-3 py-2 border rounded text-sm"
                    />
                    <button
                      onClick={handleAddTemplate}
                      className="px-3 py-2 bg-green-600 text-white rounded text-sm hover:bg-green-700"
                    >
                      + Template
                    </button>
                  </div>

                  {templates.length > 0 && (
                    <ul className="space-y-2">
                      {templates.map((t) => (
                        <li key={t.id} className="flex justify-between items-center text-sm border rounded p-2 bg-[#1B1D1E]">
                          <span>{t.title || t.document_name}</span>
                          <button
                            onClick={() => handleDeleteTemplate(t.id)}
                            className="text-red-500 hover:text-red-700 text-xs"
                          >
                            desativar
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        isOpen={!!pendingDelete}
        title={pendingDelete?.kind === 'item' ? 'Remover item' : 'Desativar template'}
        confirmText={pendingDelete?.kind === 'item' ? 'Remover' : 'Desativar'}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const { kind, id } = pendingDelete;
          setPendingDelete(null);
          if (kind === 'item') doDeleteItem(id);
          else doDeleteTemplate(id);
        }}
      >
        <p>{pendingDelete?.kind === 'item'
          ? 'Remover este item do checklist do caso?'
          : 'Desativar este template? Novos casos não o receberão mais automaticamente.'}</p>
      </ConfirmModal>

      <ConfirmModal
        isOpen={!!obsPrompt}
        title="Observação interna"
        confirmText="Salvar"
        onCancel={() => setObsPrompt(null)}
        onConfirm={() => {
          handleObservacaoChange(obsPrompt.itemId, obsPrompt.value);
          setObsPrompt(null);
        }}
      >
        <textarea
          value={obsPrompt?.value || ''}
          onChange={(e) => setObsPrompt(prev => ({ ...prev, value: e.target.value }))}
          rows={4}
          placeholder="Anotação visível apenas para a equipe..."
          className="w-full px-3 py-2 bg-[#1B1D1E] border border-[#2A2D2F] rounded text-sm text-gray-200 focus:outline-none focus:border-nc-yellow resize-none"
        />
      </ConfirmModal>
    </div>
  );
}

