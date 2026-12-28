import { useState, useEffect } from 'react';
import NavIcon from './NavIcons';
import { supabase } from '../lib/supabaseClient';
import { apiJson } from '../lib/apiClient';
import { formatDateOnlyBR, daysUntilDateOnly } from '../lib/dateOnly';
import DocumentChecklist from './DocumentChecklist';
import FeeSimulator from './FeeSimulator';
import ConfirmModal from './ConfirmModal';

export default function CaseSidebar({ conversationId, userRole }) {
  const [cases, setCases] = useState([]);
  const [pendingDeleteCase, setPendingDeleteCase] = useState(null); // case id
  const [showForm, setShowForm] = useState(false);
  const [selectedCaseForChecklist, setSelectedCaseForChecklist] = useState(null);
  const [selectedCaseForFee, setSelectedCaseForFee] = useState(null);
  const [formData, setFormData] = useState({
    title: '',
    legal_area: '',
    case_type: '',
    municipality: '',
    agency: '',
    client_role: '',
    status: 'prospect',
    priority: 'media',
    deadline_date: '',
    deadline_type: '',
    notes: ''
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const canEdit = userRole === 'admin' || userRole === 'advogado';

  useEffect(() => {
    if (conversationId) {
      fetchCases();
    }
  }, [conversationId]);

  const fetchCases = async () => {
    try {
      const { data, error } = await supabase
        .from('cases')
        .select('*')
        .eq('conversation_id', conversationId);

      if (error) throw error;
      setCases(data || []);
    } catch (error) {
      console.error('[CASE_SIDEBAR] Erro ao buscar casos:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateCase = async () => {
    if (!canEdit) {
      setMessage({ type: 'error', text: 'Você não tem permissão para criar casos.' });
      return;
    }
    if (!formData.title) {
      setMessage({ type: 'error', text: 'Título é obrigatório.' });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      await apiJson('/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: conversationId,
          ...formData
        })
      });
      setShowForm(false);
      setFormData({
        title: '',
        legal_area: '',
        case_type: '',
        municipality: '',
        agency: '',
        client_role: '',
        status: 'prospect',
        priority: 'media',
        deadline_date: '',
        deadline_type: '',
        notes: ''
      });
      setMessage({ type: 'success', text: 'Caso criado com sucesso.' });
      fetchCases();
    } catch (error) {
      console.error('[CASE_SIDEBAR] Erro ao criar caso');
      setMessage({ type: 'error', text: 'Erro ao criar caso. Tente novamente.' });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateCase = async (caseId, updates) => {
    if (!caseId || !canEdit) return;
    try {
      await apiJson(`/api/cases?id=${caseId}`, {
        method: 'PATCH',
        body: JSON.stringify(updates)
      });
      fetchCases();
    } catch (error) {
      console.error('[CASE_SIDEBAR] Erro ao atualizar caso');
      setMessage({ type: 'error', text: error?.message || 'Erro ao atualizar caso. Tente novamente.' });
    }
  };

  const handleDeleteCase = (caseId) => {
    if (!canEdit) {
      setMessage({ type: 'error', text: 'Você não tem permissão para excluir casos.' });
      return;
    }
    setPendingDeleteCase(caseId);
  };

  const doDeleteCase = async (caseId) => {
    try {
      const { error } = await supabase
        .from('cases')
        .delete()
        .eq('id', caseId);

      if (error) throw error;
      fetchCases();
    } catch (error) {
      console.error('[CASE_SIDEBAR] Erro ao deletar caso');
      setMessage({ type: 'error', text: 'Erro ao excluir caso. Tente novamente.' });
    }
  };

  const getStatusColor = (status) => {
    const colors = {
      prospect: 'bg-[#181A1B] text-gray-300 border border-gray-700',
      em_analise: 'bg-blue-100 text-blue-800',
      proposta_enviada: 'bg-yellow-100 text-yellow-800',
      contrato_assinado: 'bg-purple-100 text-purple-800',
      acao_protocolada: 'bg-orange-100 text-orange-800',
      aguardando_decisao: 'bg-red-100 text-red-800',
      encerrado: 'bg-green-100 text-green-800'
    };
    return colors[status] || 'bg-[#181A1B] text-gray-300 border border-gray-700';
  };

  const formatDate = (date) => {
    if (!date) return '-';
    return formatDateOnlyBR(date);
  };

  const daysUntilDeadline = (date) => {
    if (!date) return null;
    return daysUntilDateOnly(date);
  };

  return (
    <div className="w-80 bg-[#181A1B] border-l border-gray-800 overflow-y-auto">
      {message && (
        <div className={`p-3 m-4 rounded text-sm ${message.type === 'error' ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
          {message.text}
        </div>
      )}

      <div className="p-4 border-b border-gray-800">
        <h3 className="font-bold text-base sm:text-lg mb-3">Casos</h3>
        <button
          onClick={() => setShowForm(!showForm)}
          disabled={!canEdit}
          title={canEdit ? '' : 'Criação de casos é restrita a administradores/advogados.'}
          className="w-full px-2.5 py-1.5 bg-blue-600 text-white rounded-md text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
        >
          {showForm ? 'Cancelar' : '+ Novo Caso'}
        </button>
      </div>

      {/* Formulário de Novo Caso */}
      {showForm && (
        <div className="p-4 border-b border-gray-800 bg-[#1B1D1E]">
          <div className="space-y-2 text-sm">
            <input
              type="text"
              placeholder="Título"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              className="w-full px-2 py-1 border rounded text-xs"
            />
            <input
              type="text"
              placeholder="Área jurídica"
              value={formData.legal_area}
              onChange={(e) => setFormData({ ...formData, legal_area: e.target.value })}
              className="w-full px-2 py-1 border rounded text-xs"
            />
            <select
              value={formData.status}
              onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              className="w-full px-2 py-1 border rounded text-xs"
            >
              <option value="prospect">Prospect</option>
              <option value="em_analise">Em Análise</option>
              <option value="proposta_enviada">Proposta Enviada</option>
              <option value="contrato_assinado">Contrato Assinado</option>
              <option value="acao_protocolada">Ação Protocolada</option>
              <option value="aguardando_decisao">Aguardando Decisão</option>
              <option value="encerrado" disabled>Encerrado (use a finalização)</option>
            </select>
            <select
              value={formData.priority}
              onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
              className="w-full px-2 py-1 border rounded text-xs"
            >
              <option value="baixa">Baixa</option>
              <option value="media">Média</option>
              <option value="alta">Alta</option>
            </select>
            <input
              type="date"
              value={formData.deadline_date}
              onChange={(e) => setFormData({ ...formData, deadline_date: e.target.value })}
              className="w-full px-2 py-1 border rounded text-xs"
            />
            <textarea
              placeholder="Notas"
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              className="w-full px-2 py-1 border rounded text-xs"
              rows="2"
            />
            <button
              onClick={handleCreateCase}
              disabled={saving}
              className="w-full px-2 py-1 bg-green-600 text-white rounded text-xs hover:bg-green-700 disabled:opacity-50"
            >
              {saving ? 'Criando...' : 'Criar Caso'}
            </button>
          </div>
        </div>
      )}

      {/* Lista de Casos */}
      <div className="p-4">
        {loading ? (
          <p className="text-xs text-gray-500">Carregando...</p>
        ) : cases.length === 0 ? (
          <p className="text-xs text-gray-500">Nenhum caso associado</p>
        ) : (
          <div className="space-y-3">
            {cases.map((caseItem) => {
              const daysLeft = daysUntilDeadline(caseItem.deadline_date);
              const isClosedCase = caseItem.status === 'encerrado' || caseItem.status === 'arquivado';
              return (
                <div key={caseItem.id} className="p-3 bg-[#1B1D1E] border rounded">
                  <div className="flex justify-between items-start mb-2">
                    <h4 className="font-semibold text-sm">{caseItem.title}</h4>
                    {canEdit && (
                      <button
                        onClick={() => handleDeleteCase(caseItem.id)}
                        title="Excluir caso"
                        className="text-red-500 hover:text-red-700 text-xs"
                      >
                        <NavIcon name="x" size={18} />
                      </button>
                    )}
                  </div>

                  <div className="space-y-1 text-xs">
                    {caseItem.legal_area && (
                      <p className="text-gray-400">Área: {caseItem.legal_area}</p>
                    )}

                    <div className="flex gap-2">
                      <span className={`px-2 py-1 rounded text-xs ${getStatusColor(caseItem.status)}`}>
                        {caseItem.status}
                      </span>
                      <span className={`px-2 py-1 rounded text-xs font-bold ${caseItem.priority === 'alta' ? 'bg-red-100 text-red-800' : caseItem.priority === 'media' ? 'bg-yellow-100 text-yellow-800' : 'bg-green-100 text-green-800'}`}>
                        {caseItem.priority}
                      </span>
                    </div>

                    {caseItem.deadline_date && (
                      <div className={`p-2 rounded ${isClosedCase ? 'bg-gray-800/60 text-gray-300' : daysLeft < 0 ? 'bg-red-50 text-red-700' : daysLeft < 7 ? 'bg-orange-50 text-orange-700' : 'bg-blue-50 text-blue-700'}`}>
                        <p className="font-semibold">{formatDate(caseItem.deadline_date)}</p>
                        {!isClosedCase && (
                          <p className="text-xs">
                            {daysLeft < 0 ? `${Math.abs(daysLeft)} dias atrasado` : `${daysLeft} dias`}
                          </p>
                        )}
                        {caseItem.deadline_type && (
                          <p className="text-xs mt-1">{caseItem.deadline_type}</p>
                        )}
                      </div>
                    )}

                    {caseItem.notes && (
                      <p className="text-gray-400 italic">{caseItem.notes}</p>
                    )}

                    <div className="flex gap-2 mt-2">
                      <button
                        onClick={() => setSelectedCaseForChecklist(caseItem)}
                        className="flex-1 px-2 py-1 bg-[#1B1D1E] border border-blue-300 text-blue-700 rounded text-xs hover:bg-blue-50"
                      >
                        <span className="inline-flex items-center gap-1.5"><NavIcon name="paperclip" size={14} /> Documentos</span>
                      </button>
                      <button
                        onClick={() => setSelectedCaseForFee(caseItem)}
                        className="flex-1 px-2 py-1 bg-[#1B1D1E] border border-green-300 text-green-700 rounded text-xs hover:bg-green-50"
                      >
                        <span className="inline-flex items-center gap-1.5"><NavIcon name="money" size={14} /> Honorários</span>
                      </button>
                    </div>

                    <select
                      value={caseItem.status}
                      onChange={(e) => handleUpdateCase(caseItem.id, { status: e.target.value })}
                      disabled={!canEdit}
                      className="w-full px-2 py-1 border rounded text-xs mt-2 disabled:bg-[#181A1B] text-gray-100 bg-[#1E2022] border-[#2A2D2F]"
                    >
                      <option value="prospect">Prospect</option>
                      <option value="em_analise">Em Análise</option>
                      <option value="proposta_enviada">Proposta Enviada</option>
                      <option value="contrato_assinado">Contrato Assinado</option>
                      <option value="acao_protocolada">Ação Protocolada</option>
                      <option value="aguardando_decisao">Aguardando Decisão</option>
                      <option value="encerrado" disabled>Encerrado (use a finalização)</option>
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {selectedCaseForChecklist && (
        <DocumentChecklist
          caseItem={selectedCaseForChecklist}
          onClose={() => setSelectedCaseForChecklist(null)}
        />
      )}

      {selectedCaseForFee && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#1B1D1E] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 border-b flex justify-between items-center">
              <h3 className="font-bold text-lg">Simulador de Honorários</h3>
              <button
                onClick={() => setSelectedCaseForFee(null)}
                className="text-gray-500 hover:text-gray-300"
              >
                <NavIcon name="x" size={18} />
              </button>
            </div>
            <FeeSimulator caseId={selectedCaseForFee.id} caseData={selectedCaseForFee} userRole={userRole} />
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!pendingDeleteCase}
        title="Excluir caso"
        confirmText="Excluir"
        onCancel={() => setPendingDeleteCase(null)}
        onConfirm={() => { const id = pendingDeleteCase; setPendingDeleteCase(null); doDeleteCase(id); }}
      >
        <p>Tem certeza que deseja excluir este caso? Esta ação não pode ser desfeita.</p>
      </ConfirmModal>
    </div>
  );
}
