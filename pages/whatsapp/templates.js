import { useEffect, useState } from 'react';
import { apiJson } from '../../lib/apiClient';
import ConfirmModal from '../../components/ConfirmModal';
import WhatsAppTemplateList from '../../components/WhatsAppTemplateList';
import WhatsAppTemplateForm from '../../components/WhatsAppTemplateForm';

export default function WhatsAppTemplatesPage() {
  const [templates, setTemplates] = useState([]);
  const [pendingDelete, setPendingDelete] = useState(null); // template id
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);

  async function fetchTemplates() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson('/api/whatsapp/templates');
      setTemplates(data || []);
    } catch (err) {
      setError('Erro ao carregar templates');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchTemplates();
  }, []);

  function handleDelete(id) {
    setPendingDelete(id);
  }

  async function doDelete(id) {
    try {
      await apiJson(`/api/whatsapp/templates/${id}`, { method: 'DELETE' });
      fetchTemplates();
    } catch (err) {
      setError('Erro ao excluir template');
    }
  }

  return (
    <div className="p-4 max-w-3xl mx-auto">
      <div className="flex items-start justify-between mb-4">
        <h1 className="text-xl font-bold text-nc-text-title">Templates de WhatsApp</h1>
        <button
          type="button"
          onClick={() => setShowForm(!showForm)}
          className="nc-btn-primary text-xs py-1.5"
        >
          {showForm ? 'Cancelar' : 'Novo Template'}
        </button>
      </div>

      {showForm && (
        <div className="mb-4">
          <WhatsAppTemplateForm
            onSuccess={() => {
              setShowForm(false);
              fetchTemplates();
            }}
            onCancel={() => setShowForm(false)}
          />
        </div>
      )}

      {error && (
        <div className="p-2 bg-red-50 border border-red-200 text-red-700 rounded text-xs mb-3" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-nc-text-muted">Carregando...</p>
      ) : (
        <WhatsAppTemplateList templates={templates} onDelete={handleDelete} />
      )}

      <ConfirmModal
        isOpen={!!pendingDelete}
        title="Excluir template"
        confirmText="Excluir"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => { const id = pendingDelete; setPendingDelete(null); doDelete(id); }}
      >
        <p>Confirma a exclusão deste template de WhatsApp? Esta ação não pode ser desfeita.</p>
      </ConfirmModal>
    </div>
  );
}
