import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { formatPhone, formatDocument } from '../lib/formatters';
import LgpdExportButton from './LgpdExportButton';
import LgpdDeletionRequestButton from './LgpdDeletionRequestButton';
import ConsentManager from './ConsentManager';

const LEGAL_AREA_ICONS = {
  'Direito Trabalhista': '⚖️',
  'Trabalhista': '⚖️',
  'Direito Previdenciário': '👴',
  'Previdenciário': '👴',
  'Direito Civil': '🏠',
  'Civil': '🏠',
  'Direito do Consumidor': '🛒',
  'Consumidor': '🛒',
  'Direito Administrativo': '🏛️',
  'Administrativo': '🏛️'
};

const PRIORITY_COLORS = {
  alta: 'bg-red-950/50 text-red-300 border-red-800/60',
  media: 'bg-yellow-950/50 text-yellow-300 border-yellow-800/60',
  baixa: 'bg-blue-950/50 text-blue-300 border-blue-800/60'
};

const STATUS_BADGES = {
  open: { text: 'Conversa Ativa', class: 'bg-emerald-950/50 text-emerald-300 border-emerald-800/60' },
  closed: { text: 'Conversa Encerrada', class: 'bg-gray-800 text-gray-400 border-gray-700' },
  lead: { text: 'Lead', class: 'bg-blue-950/50 text-blue-300 border-blue-800/60' },
  client: { text: 'Cliente Ativo', class: 'bg-emerald-950/50 text-emerald-300 border-emerald-800/60' },
  prospect: { text: 'Prospect', class: 'bg-blue-950/50 text-blue-300 border-blue-800/60' }
};

const getConsentStatus = (consents) => {
  if (!consents || consents.length === 0) return { text: 'Pendente', class: 'bg-yellow-950/50 text-yellow-300 border border-yellow-800/60' };
  const latest = consents[0];
  if (latest.value) return { text: 'Ativo', class: 'bg-emerald-950/50 text-emerald-300 border border-emerald-800/60' };
  return { text: 'Revogado', class: 'bg-red-950/50 text-red-300 border border-red-800/60' };
};

function formatDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function shortDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('pt-BR');
}

export default function CustomerProfilePanel({ conversation, isOpen, onClose, onConversationUpdate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [caseSearch, setCaseSearch] = useState('');
  const [caseStatusFilter, setCaseStatusFilter] = useState('todos');

  const [showNewCase, setShowNewCase] = useState(false);
  const [newCase, setNewCase] = useState({ title: '', legal_area: '', case_type: '', priority: 'media' });
  const [creatingCase, setCreatingCase] = useState(false);

  const [showEdit, setShowEdit] = useState(false);
  const [editData, setEditData] = useState({
    client_name: '',
    municipality: '',
    state: '',
    person_type: 'fisica',
    document_number: '',
    company_contact_name: '',
    email: '',
    birth_or_foundation_date: ''
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [requestingConsent, setRequestingConsent] = useState(false);
  const [copiedFollowUp, setCopiedFollowUp] = useState(false);

  const conversationId = conversation?.id;

  const followUpInfo = useMemo(() => {
    if (!data?.customer) return null;
    const lastDate = data.recent_messages?.[0]?.created_at || data.customer.last_contact_at || data.customer.first_contact_at;
    const daysSince = lastDate ? Math.floor((Date.now() - new Date(lastDate).getTime()) / (1000 * 60 * 60 * 24)) : 0;
    const clientName = data.customer.name || 'Cliente';
    const suggestedMessage = `Olá ${clientName}, tudo bem? Sou da Neves & Costa Advogados. Gostaria de saber como você está e se tem alguma dúvida sobre o andamento do seu atendimento.`;
    return {
      daysSince,
      isNeeded: daysSince >= 7,
      suggestedMessage
    };
  }, [data]);

  const fetchProfile = async () => {
    if (!conversationId) return;
    setLoading(true);
    setError(null);
    try {
      
      const result = await apiJson(
        `/api/customer-profile?conversation_id=${encodeURIComponent(conversationId)}`
      );
      setData(result);
      setEditData({
        client_name: result.customer?.name || '',
        municipality: result.customer?.municipality || '',
        state: result.customer?.state || '',
        person_type: result.customer?.person_type || 'fisica',
        document_number: result.customer?.document_number || '',
        company_contact_name: result.customer?.company_contact_name || '',
        email: result.customer?.email || '',
        birth_or_foundation_date: result.customer?.birth_or_foundation_date || ''
      });
    } catch (err) {
      console.error('[CUSTOMER-PROFILE] Erro:', err);
      setError('Não foi possível carregar o perfil do cliente.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchProfile();
    } else {
      setData(null);
    }
  }, [isOpen, conversationId]);

  const allCases = useMemo(() => {
    if (!data) return [];
    const list = [...data.active_cases, ...data.closed_cases];
    if (caseStatusFilter === 'ativos') return data.active_cases;
    if (caseStatusFilter === 'encerrados') return data.closed_cases;
    return list;
  }, [data, caseStatusFilter]);

  const filteredCases = useMemo(() => {
    if (!caseSearch) return allCases;
    const term = caseSearch.toLowerCase();
    return allCases.filter(c =>
      (c.title?.toLowerCase().includes(term)) ||
      (c.legal_area?.toLowerCase().includes(term)) ||
      (c.case_type?.toLowerCase().includes(term))
    );
  }, [allCases, caseSearch]);

  const handleCreateCase = async (e) => {
    e.preventDefault();
    if (!newCase.title) return;
    setCreatingCase(true);
    try {
      
      await apiJson('/api/cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversationId,
          title: newCase.title,
          legal_area: newCase.legal_area || null,
          case_type: newCase.case_type || null,
          priority: newCase.priority || 'media'
        })
      });
      setNewCase({ title: '', legal_area: '', case_type: '', priority: 'media' });
      setShowNewCase(false);
      fetchProfile();
    } catch (err) {
      console.error('[CUSTOMER-PROFILE] Erro ao criar caso:', err);
      alert('Erro ao criar caso');
    } finally {
      setCreatingCase(false);
    }
  };

  const handleUpdateCustomer = async (e) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      await apiJson(`/api/customer-profile?conversation_id=${encodeURIComponent(conversationId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: editData.client_name,
          municipality: editData.municipality,
          state: editData.state,
          person_type: editData.person_type,
          document_number: editData.document_number,
          company_contact_name: editData.person_type === 'juridica' ? editData.company_contact_name : '',
          email: editData.email,
          birth_or_foundation_date: editData.birth_or_foundation_date
        })
      });

      setShowEdit(false);
      fetchProfile();
      if (onConversationUpdate) onConversationUpdate();
    } catch (err) {
      console.error('[CUSTOMER-PROFILE] Erro ao atualizar dados:', err);
      alert(err?.message || 'Erro ao atualizar dados');
    } finally {
      setSavingEdit(false);
    }
  };


  if (!isOpen) return null;

  const customer = data?.customer || {};
  const statusBadge = STATUS_BADGES[customer.client_status] || STATUS_BADGES[customer.status] || { text: 'Conversa', class: 'bg-[#181A1B] text-gray-300 border border-gray-700' };

  return (
    <>
      {/* Backdrop mobile */}
      <div
        className="fixed inset-0 bg-black/30 z-30 md:hidden"
        onClick={onClose}
      />
      <div className="fixed inset-y-0 right-0 z-40 w-full md:w-[30%] min-w-[320px] bg-[#1B1D1E] border-l border-gray-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-gray-800 bg-nc-surface">
          <div>
            <h2 className="text-lg font-bold text-white">👤 Perfil do Cliente</h2>
            <p className="text-xs text-gray-400">Dados consolidados do atendimento</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-[#1E2022] text-gray-400 transition"
            title="Fechar"
          >
            ✕
          </button>
        </div>

        {/* Conteúdo */}
        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {loading && (
            <div className="flex flex-col items-center justify-center h-32 text-gray-400">
              <span className="text-2xl animate-spin">⏳</span>
              <p className="text-sm mt-2">Carregando perfil...</p>
            </div>
          )}

          {error && (
            <div className="bg-red-950/60 border border-red-800/80 text-red-300 rounded-lg p-3 text-sm">
              {error}
            </div>
          )}

          {data?.anonymized && (
            <div className="bg-[#181A1B] border border-[#2A2D2F] rounded p-3 text-sm text-gray-300">
              Cliente anonimizado. Dados pessoais não estão disponíveis.
            </div>
          )}

          {!loading && !error && data && !data.anonymized && (
            <>
              {/* Dados Básicos */}
              <section className="bg-[#1E2022] rounded-xl border border-[#2A2D2F] p-4 text-gray-100">
                <div className="flex items-start justify-between mb-3">
                  <h3 className="font-bold text-sm text-white">Dados Básicos</h3>
                  <span className={`text-xs px-2 py-1 rounded border ${statusBadge.class}`}>
                    {statusBadge.text}
                  </span>
                </div>
                <div className="space-y-2 text-sm">
                  <p>
                    <span className="text-gray-400">{customer.person_type === 'juridica' ? 'Razão Social:' : 'Nome:'}</span>{' '}
                    <strong className="text-gray-100">{customer.name || 'Sem nome'}</strong>
                    <span
                      className={`ml-2 text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                        customer.person_type === 'juridica'
                          ? 'bg-indigo-100 text-indigo-700'
                          : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {customer.person_type === 'juridica' ? 'PJ' : 'PF'}
                    </span>
                  </p>
                  {customer.document_number && (
                    <p>
                      <span className="text-gray-400">{customer.person_type === 'juridica' ? 'CNPJ:' : 'CPF:'}</span>{' '}
                      {formatDocument(customer.document_number)}
                    </p>
                  )}
                  {customer.person_type === 'juridica' && customer.company_contact_name && (
                    <p><span className="text-gray-400">Contato:</span> {customer.company_contact_name}</p>
                  )}
                  <p><span className="text-gray-400">Telefone:</span> {formatPhone(customer.phone) || <span className="text-gray-500 italic">Não informado</span>}</p>
                  {customer.email && <p><span className="text-gray-400">Email:</span> {customer.email}</p>}
                  {customer.birth_or_foundation_date && (
                    <p>
                      <span className="text-gray-400">
                        {customer.person_type === 'juridica' ? 'Fundação:' : 'Nascimento:'}
                      </span>{' '}
                      {shortDate(customer.birth_or_foundation_date)}
                    </p>
                  )}
                  <p><span className="text-gray-400">Localização:</span> {customer.municipality || '-'}{customer.state ? `/${customer.state}` : ''}</p>
                  <p><span className="text-gray-400">Primeiro contato:</span> {shortDate(customer.first_contact_at)}</p>
                </div>
              </section>

              {/* Seção CRM Follow-up (Legado) */}
              <section className="bg-[#1E2022] rounded-xl border border-[#2A2D2F] p-4 text-gray-100">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                    <span>⚡</span> CRM & Follow-Up
                  </h3>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                    followUpInfo?.isNeeded ? 'bg-orange-100 text-orange-700 animate-pulse' : 'bg-green-100 text-green-700'
                  }`}>
                    {followUpInfo?.daysSince ? `${followUpInfo.daysSince} dias sem contato` : 'Contato recente'}
                  </span>
                </div>
                <p className="text-xs text-gray-400 mb-2">
                  {followUpInfo?.isNeeded
                    ? 'Recomendamos enviar uma mensagem de acompanhamento para manter o relacionamento ativo.'
                    : 'Atendimento atualizado nos últimos 7 dias.'}
                </p>
                {followUpInfo && (
                  <div className="bg-[#181A1B] rounded-lg p-2.5 border border-gray-800 text-xs text-gray-300 mb-2 italic">
                    "{followUpInfo.suggestedMessage}"
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (followUpInfo) {
                        navigator.clipboard?.writeText(followUpInfo.suggestedMessage);
                        setCopiedFollowUp(true);
                        setTimeout(() => setCopiedFollowUp(false), 2000);
                      }
                    }}
                    className="flex-1 py-1.5 rounded bg-[#181A1B] hover:bg-gray-800 text-gray-200 border border-[#2A2D2F] text-xs font-semibold transition"
                  >
                    {copiedFollowUp ? '✓ Mensagem Copiada!' : '📋 Copiar Mensagem'}
                  </button>
                  {customer.phone && !String(customer.phone).startsWith('sem-tel') && (
                    <a
                      href={`https://wa.me/${String(customer.phone).replace(/\D/g, '')}?text=${encodeURIComponent(followUpInfo?.suggestedMessage || '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded bg-green-600 hover:bg-green-700 text-white text-xs font-bold transition flex items-center gap-1"
                    >
                      <span>💬</span> WhatsApp
                    </a>
                  )}
                </div>
              </section>

              {/* Preferências de Comunicação */}
              <section className="bg-[#1E2022] rounded-xl border border-[#2A2D2F] p-4 text-gray-100">
                <h3 className="font-bold text-sm text-white mb-3">📞 Preferências de Comunicação</h3>
                <div className="space-y-2 text-sm">
                  <p><span className="text-gray-400">Canal:</span> {customer.preferences?.preferred_channel || 'WhatsApp'}</p>
                  <p><span className="text-gray-400">Melhor horário:</span> {customer.preferences?.best_time || 'Não informado'}</p>
                  <p><span className="text-gray-400">Idioma:</span> {customer.preferences?.language || 'Português'}</p>
                </div>
              </section>

              {/* Consentimentos LGPD */}
              <ConsentManager clientId={conversationId} />

              {/* Histórico de Casos */}
              <section className="bg-[#1E2022] rounded-xl border border-[#2A2D2F] p-4 text-gray-100">
                <h3 className="font-bold text-sm text-white mb-3">📋 Histórico de Casos</h3>

                <div className="flex gap-2 mb-3">
                  <input
                    type="text"
                    value={caseSearch}
                    onChange={(e) => setCaseSearch(e.target.value)}
                    placeholder="Buscar caso..."
                    className="nc-input text-xs flex-1"
                  />
                  <select
                    value={caseStatusFilter}
                    onChange={(e) => setCaseStatusFilter(e.target.value)}
                    className="nc-input text-xs"
                  >
                    <option value="todos">Todos</option>
                    <option value="ativos">Ativos</option>
                    <option value="encerrados">Encerrados</option>
                  </select>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {filteredCases.length > 0 ? filteredCases.map(c => (
                    <div key={c.id} className="border border-[#2A2D2F] rounded-lg p-2.5 bg-[#181A1B] text-gray-100">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-gray-100 truncate">{c.title}</p>
                          <p className="text-xs text-gray-400">
                            {LEGAL_AREA_ICONS[c.legal_area] || '📁'} {c.legal_area || 'Sem área'} • {c.case_type || 'Sem tipo'}
                          </p>
                        </div>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${PRIORITY_COLORS[c.priority] || PRIORITY_COLORS.media}`}>
                          {c.priority}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400 mt-1">Status: {c.status} {c.deadline_date && `• Prazo: ${shortDate(c.deadline_date)}`}</p>
                    </div>
                  )) : (
                    <p className="text-sm text-gray-400">Nenhum caso encontrado.</p>
                  )}
                </div>
              </section>

              {/* Documentos Recebidos */}
              <section className="bg-[#1E2022] rounded-xl border border-[#2A2D2F] p-4 text-gray-100">
                <h3 className="font-bold text-sm text-white mb-3">📄 Documentos Recebidos</h3>
                {data.documents && data.documents.length > 0 ? (
                  <ul className="space-y-2 text-sm max-h-48 overflow-y-auto">
                    {data.documents.map(d => (
                      <li key={d.id} className="flex items-center justify-between border-b border-gray-800 pb-2 last:border-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="font-medium text-gray-100 truncate">{d.document_name}</p>
                          <p className="text-xs text-gray-400">{shortDate(d.received_at)}</p>
                        </div>
                        {d.media_url ? (
                          <a
                            href={d.media_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-nc-yellow hover:underline text-xs"
                          >
                            Visualizar
                          </a>
                        ) : (
                          <span className="text-xs text-gray-400">Recebido</span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-gray-400">Nenhum documento recebido.</p>
                )}
              </section>

              {/* Últimas Interações */}
              <section className="bg-[#1E2022] rounded-xl border border-[#2A2D2F] p-4 text-gray-100">
                <h3 className="font-bold text-sm text-white mb-3">💬 Últimas Interações</h3>
                {data.recent_messages && data.recent_messages.length > 0 ? (
                  <div className="space-y-2 text-sm">
                    {data.recent_messages.map(msg => (
                      <div key={msg.id} className="flex gap-2">
                        <span className="text-gray-400 text-xs whitespace-nowrap pt-0.5">
                          {new Date(msg.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs text-gray-400">
                            {msg.direction === 'inbound' ? '⬅️ Recebida' : '➡️ Enviada'} {msg.sender_type === 'bot' && '(bot)'}
                          </p>
                          <p className="text-gray-100 truncate">
                            {msg.content_type === 'text' ? (msg.text || 'Mensagem de texto') : `📎 ${msg.content_type}`}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-400">Nenhuma interação recente.</p>
                )}
              </section>
            </>
          )}
        </div>

        {/* Ações Rápidas */}
        <div className="border-t border-gray-800 p-4 bg-nc-surface space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setShowNewCase(!showNewCase)}
              className="nc-btn px-2.5 py-1.5 text-xs font-medium rounded-md"
            >
              ➕ Novo Caso
            </button>
            <button
              onClick={() => setShowEdit(!showEdit)}
              className="nc-btn px-2.5 py-1.5 text-xs font-medium rounded-md"
            >
              ✏️ Atualizar Dados
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => alert('Use o botão de arquivo no chat para enviar documentos.')}
              className="nc-btn px-2.5 py-1.5 text-xs font-medium rounded-md"
            >
              📤 Enviar Documento
            </button>
            <LgpdExportButton clientId={conversationId} clientName={customer.name || conversationId} />
            <LgpdDeletionRequestButton clientId={conversationId} />
          </div>

          {showNewCase && (
            <form onSubmit={handleCreateCase} className="bg-[#1B1D1E] border border-gray-800 rounded p-3 space-y-2">
              <p className="text-sm font-bold text-white">Novo Caso</p>
              <input
                type="text"
                value={newCase.title}
                onChange={(e) => setNewCase({ ...newCase, title: e.target.value })}
                placeholder="Título do caso"
                className="nc-input text-xs"
                required
              />
              <input
                type="text"
                value={newCase.legal_area}
                onChange={(e) => setNewCase({ ...newCase, legal_area: e.target.value })}
                placeholder="Área jurídica"
                className="nc-input text-xs"
              />
              <input
                type="text"
                value={newCase.case_type}
                onChange={(e) => setNewCase({ ...newCase, case_type: e.target.value })}
                placeholder="Tipo de caso"
                className="nc-input text-xs"
              />
              <select
                value={newCase.priority}
                onChange={(e) => setNewCase({ ...newCase, priority: e.target.value })}
                className="nc-input text-xs"
              >
                <option value="baixa">Baixa prioridade</option>
                <option value="media">Média prioridade</option>
                <option value="alta">Alta prioridade</option>
              </select>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={creatingCase}
                  className="nc-btn-primary text-xs py-1.5 flex-1 disabled:opacity-50"
                >
                  {creatingCase ? 'Criando...' : 'Criar'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewCase(false)}
                  className="nc-btn text-xs py-1.5"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          {showEdit && (
            <form onSubmit={handleUpdateCustomer} className="bg-[#1B1D1E] border border-gray-800 rounded p-3 space-y-2">
              <p className="text-sm font-bold text-white">Atualizar Dados</p>
              <select
                value={editData.person_type}
                onChange={(e) => setEditData({ ...editData, person_type: e.target.value })}
                className="nc-input text-xs"
              >
                <option value="fisica">Pessoa Física</option>
                <option value="juridica">Pessoa Jurídica</option>
              </select>
              <input
                type="text"
                value={editData.document_number}
                onChange={(e) => setEditData({ ...editData, document_number: e.target.value })}
                placeholder={editData.person_type === 'juridica' ? 'CNPJ' : 'CPF'}
                className="nc-input text-xs"
              />
              <input
                type="text"
                value={editData.client_name}
                onChange={(e) => setEditData({ ...editData, client_name: e.target.value })}
                placeholder={editData.person_type === 'juridica' ? 'Razão Social / Nome da Empresa' : 'Nome Completo'}
                className="nc-input text-xs"
              />
              {editData.person_type === 'juridica' && (
                <input
                  type="text"
                  value={editData.company_contact_name}
                  onChange={(e) => setEditData({ ...editData, company_contact_name: e.target.value })}
                  placeholder="Nome do Contato / Representante"
                  className="nc-input text-xs"
                />
              )}
              <input
                type="email"
                value={editData.email}
                onChange={(e) => setEditData({ ...editData, email: e.target.value })}
                placeholder={editData.person_type === 'juridica' ? 'E-mail Corporativo' : 'E-mail'}
                className="nc-input text-xs"
              />
              <label className="block text-[10px] text-gray-400">
                {editData.person_type === 'juridica' ? 'Data de Fundação / Abertura' : 'Data de Nascimento'}
                <input
                  type="date"
                  value={editData.birth_or_foundation_date}
                  onChange={(e) => setEditData({ ...editData, birth_or_foundation_date: e.target.value })}
                  className="nc-input text-xs mt-0.5"
                />
              </label>
              <input
                type="text"
                value={editData.municipality}
                onChange={(e) => setEditData({ ...editData, municipality: e.target.value })}
                placeholder="Município"
                className="nc-input text-xs"
              />
              <input
                type="text"
                value={editData.state}
                onChange={(e) => setEditData({ ...editData, state: e.target.value })}
                placeholder="UF"
                className="nc-input text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="nc-btn-primary text-xs py-1.5 flex-1 disabled:opacity-50"
                >
                  {savingEdit ? 'Salvando...' : 'Salvar'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowEdit(false)}
                  className="nc-btn text-xs py-1.5"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </>
  );
}


