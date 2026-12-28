import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/router';
import { supabase } from '../lib/supabaseClient';
import CourtTag from '../lib/courtTag';
import { useAuth } from '../lib/useAuth';
import { useToast } from '../lib/useToast';
import { getErrorMessage } from '../lib/errorMessage';
import { apiJson } from '../lib/apiClient';
import useRefreshOnFocus from '../lib/useRefreshOnFocus';
import { withDeadlineConcurrency } from '../lib/caseDeadlineUpdate';
import { compareDateOnly, daysUntilDateOnly, formatDateOnlyBR } from '../lib/dateOnly';
import useAreaFilter from '../hooks/useAreaFilter';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { LEGAL_AREAS, normalizeLegalArea } from '../lib/legalAreas';
import ExportButtons from './ExportButtons';
import NavIcon from './NavIcons';
import { exportCasesExcel } from '../lib/export';
import CaseCalendarSync from './CaseCalendarSync';
import CalendarConnectionNotice from './CalendarConnectionNotice';
import FeeSimulator from './FeeSimulator';
import DocumentChecklist from './DocumentChecklist';
import CaseDocumentsPanel from './CaseDocumentsPanel';
import DocumentRequestModal from './DocumentRequestModal';
import CaseDetailPanel from './CaseDetailPanel';
import CaseInsightsPanel from './CaseInsightsPanel';
import ConversationSelectorModal from './ConversationSelectorModal';
import CaseDecisionExtractorModal from './CaseDecisionExtractorModal';
import CaseFinalizeModal from './CaseFinalizeModal';
import ConfirmModal from './ConfirmModal';
import SubscriptionModal from './SubscriptionModal';
import { canAccessFeature } from '../lib/plans';
import { parseCaseFee, calculateFeeAmount, serializeFeeIntoNotes, stripFeeFromNotes, getCaseFeeInstallments, getCaseFeeFinancials } from '../lib/caseFeeHelper';

const PROCEDURAL_STEP_LABELS = {
  conciliacao: 'Conciliação',
  instrucao: 'Instrução',
  sentenca: 'Sentença',
  recurso: 'Recurso',
  execucao: 'Execução',
  acordo: 'Acordo',
  outro: 'Outro'
};

const STATUS_LABELS = {
  prospect: 'Prospect',
  em_analise: 'Em Análise',
  proposta_enviada: 'Proposta Enviada',
  contrato_assinado: 'Contrato Assinado',
  acao_protocolada: 'Ação Protocolada',
  aguardando_decisao: 'Aguardando Decisão',
  em_recurso: 'Fase de Recurso',
  em_execucao: 'Fase de Execução',
  encerrado: 'Encerrado',
  arquivado: 'Arquivado'
};

export default function CasesPanel({ notice }) {
  const router = useRouter();
  const { profile, isMaster } = useAuth();
  const { addToast } = useToast();
  const canEdit = profile?.role === 'admin' || profile?.role === 'advogado';
  const canDeleteCase = profile?.role === 'admin' || Boolean(isMaster?.());

  // Verificação de permissão do Plano Enterprise para Agentes de IA
  const office = profile?.office;
  const isMasterOrMatriz = profile?.is_master || office?.id === '00000000-0000-0000-0000-000000000001';
  const hasAiAccess = isMasterOrMatriz || canAccessFeature(office?.plan, 'ai_extract_decision', office);
  // Degustação: 3 análises grátis por escritório (contador server-side)
  const aiTrialRemaining = Math.max(0, 3 - Number(office?.ai_decision_trial_used || 0));
  const canUseAi = hasAiAccess || aiTrialRemaining > 0;
  const [showSubscription, setShowSubscription] = useState(false);

  const handleOpenDecisionExtractor = (target = { isGeneral: true }) => {
    // Estagiário nunca aciona o extrator nem o modal de upgrade
    if (profile?.role === 'estagiario') return;
    if (!canUseAi) {
      addToast('Você utilizou suas 3 análises gratuitas do Agente IA. Faça upgrade para o Plano Enterprise para uso ilimitado.', 'error');
      setShowSubscription(true);
      return;
    }
    setDecisionExtractorCase(target);
  };
  const { selectedArea, setSelectedArea } = useAreaFilter();
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null); // { kind: 'deleteCase'|'clearDeadline', id }
  const [linking, setLinking] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [actionMessage, setActionMessage] = useState(null);
  const [filters, setFilters] = useState({
    status: '',
    priority: '',
    legal_area: '',
    document_status: '',
    court: '',
    procedural_step: ''
  });

  // Sincroniza filtro local com a área global
  useEffect(() => {
    setFilters((prev) => ({ ...prev, legal_area: selectedArea }));
  }, [selectedArea]);
  const [checklistMap, setChecklistMap] = useState({});
  const [refreshKey, setRefreshKey] = useState(0);
  useRefreshOnFocus(() => setRefreshKey((key) => key + 1));
  const [showForm, setShowForm] = useState(false);
  const [editingCase, setEditingCase] = useState(null);
  const [selectedCase, setSelectedCase] = useState(null);
  const [caseView, setCaseView] = useState('list');
  const [dismissed, setDismissed] = useState(false);
  const [feeCase, setFeeCase] = useState(null);
  const [checklistCase, setChecklistCase] = useState(null);
  const [docsCase, setDocsCase] = useState(null);
  const [requestCase, setRequestCase] = useState(null);
  const [showConversationSelector, setShowConversationSelector] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [decisionExtractorCase, setDecisionExtractorCase] = useState(null);
  const [finalizeCase, setFinalizeCase] = useState(null);
  const [finalizeFromForm, setFinalizeFromForm] = useState(false);
  const [formData, setFormData] = useState({
    conversation_id: '',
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
    notes: '',
    process_number: '',
    court: '',
    court_division: '',
    judicial_district: '',
    procedural_step: '',
    case_value: '',
    distribution_date: '',
    fee_configured: true,
    fee_type: 'percentual',
    fee_percentage: '30',
    fee_basis: 'condenacao',
    awarded_value: '',
    fee_fixed_value: '',
    fee_final_value: '',
    fee_paid: false,
    fee_has_entry: false,
    fee_entry_value: '',
    fee_entry_paid: false,
    fee_entry_date: '',
    fee_is_installment: false,
    fee_installments_count: '1',
    fee_due_date: '',
    fee_notify_due: true
  });

  // Sincroniza com query string (caseId, caseView) e carrega aba de detalhe
  useEffect(() => {
    if (router.isReady && router.query.caseId && cases.length > 0) {
      const found = cases.find((c) => c.id === router.query.caseId);
      if (found) {
        setSelectedCase(found);
        const view = router.query.caseView || 'visao-geral';
        setCaseView(view);
      }
    }
  }, [router.isReady, router.query, cases]);

  const openCase = (caseItem, view = 'visao-geral') => {
    setSelectedCase(caseItem);
    setCaseView(view);
    router.replace({
      pathname: router.pathname,
      query: { ...router.query, tab: 'cases', caseId: caseItem.id, caseView: view }
    }, undefined, { shallow: true });
  };

  const updateCaseView = (view) => {
    setCaseView(view);
    if (selectedCase) {
      router.replace({
        pathname: router.pathname,
        query: { ...router.query, tab: 'cases', caseId: selectedCase.id, caseView: view }
      }, undefined, { shallow: true });
    }
  };

  useEffect(() => {
    fetchCases();
    fetchChecklists();
  }, [filters, refreshKey]);

  useEffect(() => {
    fetchConversations();
  }, [refreshKey]);

  // Atalho N: abre formulário de novo caso via query string
  useEffect(() => {
    if (router.isReady && router.query.new === '1' && !showForm) {
      setEditingCase(null);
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
        notes: '',
        process_number: '',
        court: '',
        court_division: '',
        judicial_district: '',
        procedural_step: '',
        case_value: '',
        distribution_date: ''
      });
      setShowForm(true);
      const query = { ...router.query };
      delete query.new;
      query.tab = 'cases';
      router.replace({ pathname: router.pathname, query }, undefined, { shallow: true });
    }
  }, [router.isReady, router.query, showForm]);

  // Atalhos contextuais E e Delete
  useKeyboardShortcuts([
    {
      keys: ['e'],
      handler: () => {
        if (selectedCase) {
          handleEditCase(selectedCase);
        }
      }
    },
    {
      keys: ['delete'],
      handler: () => {
        if (selectedCase) {
          handleDeleteCase(selectedCase.id);
        }
      }
    }
  ]);

  // Contadores para ativos e encerrados
  const activeCount = useMemo(() => cases.filter(c => c.status !== 'encerrado' && c.status !== 'arquivado').length, [cases]);
  const closedCount = useMemo(() => cases.filter(c => c.status === 'encerrado' || c.status === 'arquivado').length, [cases]);

  const fetchCases = async () => {
    setLoading(true);
    try {
      let query = supabase.from('cases').select('*');

      if (filters.status) query = query.eq('status', filters.status);
      if (filters.priority) query = query.eq('priority', filters.priority);
      if (filters.court) query = query.eq('court', filters.court);
      if (filters.procedural_step) query = query.eq('procedural_step', filters.procedural_step);

      const { data, error } = await query.order('deadline_date', { ascending: true, nullsFirst: false });

      if (error) throw error;
      const rawCases = data || [];

      // Filtrar por área (texto livre — casa variantes via normalizeLegalArea)
      let filteredList = rawCases;
      if (filters.legal_area) {
        const wanted = normalizeLegalArea(filters.legal_area);
        filteredList = filteredList.filter((c) => normalizeLegalArea(c.legal_area) === wanted);
      }

      // Filtrar por documentos pendentes
      if (filters.document_status && checklistMap) {
        filteredList = rawCases.filter(c => {
          const checklist = checklistMap[c.id] || [];
          const hasAny = checklist.length > 0;
          const hasPending = checklist.some(i => i.status !== 'received' && i.status !== 'verified');
          if (filters.document_status === 'pending') return hasAny && hasPending;
          if (filters.document_status === 'complete') return hasAny && !hasPending;
          return true;
        });
      }

      // Ordenar: Ativos primeiro (prazos mais próximos primeiro, depois sem prazo), Encerrados ao final da fila
      const activeCases = filteredList.filter(c => c.status !== 'encerrado' && c.status !== 'arquivado');
      const closedCases = filteredList.filter(c => c.status === 'encerrado' || c.status === 'arquivado');

      activeCases.sort((a, b) => {
        const dateOrder = compareDateOnly(a.deadline_date, b.deadline_date);
        if (dateOrder !== 0) return dateOrder;
        return new Date(b.created_at || 0) - new Date(a.created_at || 0);
      });

      closedCases.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));

      setCases([...activeCases, ...closedCases]);
    } catch (error) {
      console.error('[CASES] Erro ao buscar casos:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchChecklists = async () => {
    try {
      const { data: allChecklists, error } = await supabase
        .from('case_document_checklists')
        .select('case_id, status');

      if (error) throw error;

      const map = {};
      (allChecklists || []).forEach(item => {
        if (!map[item.case_id]) map[item.case_id] = [];
        map[item.case_id].push(item);
      });

      setChecklistMap(map);
    } catch (error) {
      console.error('[CASES] Erro ao buscar checklists:', error);
    }
  };

  const fetchConversations = async () => {
    try {
      const { data, error } = await supabase
        .from('conversations')
        .select('id, client_name, client_phone, client_status, legal_area, email, updated_at')
        .order('updated_at', { ascending: false });

      if (error) throw error;
      setConversations(data || []);
    } catch (error) {
      console.error('[CASES] Erro ao buscar conversas:', error);
    }
  };

  const handleSaveCase = async () => {
    if (!formData.title) {
      setActionMessage({ type: 'error', text: 'Título do caso é obrigatório.' });
      return;
    }

    if (saving) return;
    setSaving(true);
    setActionMessage(null);

    try {
      const allowedFields = [
        'conversation_id',
        'title',
        'legal_area',
        'case_type',
        'municipality',
        'agency',
        'client_role',
        'status',
        'priority',
        'deadline_date',
        'deadline_type',
        'notes',
        'process_number',
        'court',
        'court_division',
        'judicial_district',
        'procedural_step',
        'distribution_date',
        'case_value'
      ];
      const payload = {};
      allowedFields.forEach((field) => {
        if (formData[field] !== undefined) {
          payload[field] = formData[field];
        }
      });
      if (!payload.conversation_id) {
        payload.conversation_id = null;
      }
      for (const field of [
        'conversation_id',
        'process_number',
        'court',
        'court_division',
        'judicial_district',
        'procedural_step',
        'distribution_date',
        'deadline_date',
        'deadline_type',
        'notes',
        'municipality',
        'agency',
        'client_role',
        'legal_area',
        'case_type'
      ]) {
        if (payload[field] === '' || payload[field] === undefined) payload[field] = null;
      }
      if (!payload.agency && payload.court_division) {
        payload.agency = payload.court_division;
      }
      if (!payload.court_division && payload.agency) {
        payload.court_division = payload.agency;
      }
      payload.case_value = payload.case_value === '' || payload.case_value === undefined || payload.case_value === null
        ? null
        : Number(payload.case_value);

      // Salva dados de honorários personalizados (em notes estruturado)
      const previousFee = editingCase ? parseCaseFee(editingCase) : null;
      const feeData = {
        ...(previousFee ? {
          fee_paid_at: previousFee.fee_paid_at,
          fee_received_by: previousFee.fee_received_by,
          fee_receipt_idempotency_key: previousFee.fee_receipt_idempotency_key,
          fee_receipt_note: previousFee.fee_receipt_note
        } : {}),
        fee_type: formData.fee_type || 'percentual',
        fee_percentage: Number(formData.fee_percentage) || 30,
        fee_basis: formData.fee_basis || 'condenacao',
        awarded_value: formData.awarded_value ? Number(formData.awarded_value) : null,
        fee_fixed_value: formData.fee_fixed_value ? Number(formData.fee_fixed_value) : null,
        fee_final_value: formData.fee_final_value ? Number(formData.fee_final_value) : null,
        fee_paid: Boolean(formData.fee_paid),
        fee_has_entry: Boolean(formData.fee_has_entry),
        fee_entry_value: formData.fee_entry_value ? Number(formData.fee_entry_value) : null,
        fee_entry_paid: Boolean(formData.fee_entry_paid),
        fee_entry_date: formData.fee_entry_date || null,
        fee_is_installment: Boolean(formData.fee_is_installment),
        fee_installments_count: formData.fee_installments_count ? Number(formData.fee_installments_count) : 1,
        fee_due_date: formData.fee_due_date || null,
        fee_notify_due: formData.fee_notify_due !== false
      };
      if (formData.fee_configured === false) {
        payload.notes = stripFeeFromNotes(payload.notes);
        payload.fee_management = { version: 1, contractual_configured: false };
      } else {
        payload.notes = serializeFeeIntoNotes(payload.notes, feeData);
        payload.fee_management = { version: 1, contractual_configured: true };
      }

      let savedCaseId = editingCase ? editingCase.id : null;
      if (editingCase) {
        const isClosingNow =
          (payload.status === 'encerrado' || payload.status === 'arquivado') &&
          editingCase.status !== 'encerrado' &&
          editingCase.status !== 'arquivado';
        if (isClosingNow) {
          setSaving(false);
          setShowForm(false);
          setFinalizeFromForm(true);
          setFinalizeCase(editingCase);
          addToast('Outras edições deste formulário não foram salvas. Cancele o encerramento para voltar e salvá-las antes.', 'info');
          return;
        }

        const requestPayload = withDeadlineConcurrency(payload, editingCase);
        const data = await apiJson(`/api/cases?id=${editingCase.id}`, {
          method: 'PATCH',
          body: JSON.stringify(requestPayload)
        });
        if (!data?.id) throw new Error('O caso não pôde ser atualizado.');
        setSelectedCase((prev) => (prev && prev.id === editingCase.id ? data : prev));
      } else {
        const data = await apiJson('/api/cases', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        if (data?.id) savedCaseId = data.id;
      }

      // O lembrete financeiro é sincronizado pela API com chave de idempotência,
      // evitando cobranças duplicadas quando o caso é editado ou a página é reenviada.

      setShowForm(false);
      setEditingCase(null);
      setFormData({
        conversation_id: '',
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
        notes: '',
        process_number: '',
        court: '',
        court_division: '',
        judicial_district: '',
        procedural_step: '',
        case_value: '',
        distribution_date: '',
        fee_configured: true,
        fee_type: 'percentual',
        fee_percentage: '30',
        fee_basis: 'condenacao',
        awarded_value: '',
        fee_fixed_value: '',
        fee_final_value: '',
        fee_paid: false,
        fee_has_entry: false,
        fee_entry_value: '',
        fee_entry_paid: false,
        fee_entry_date: '',
        fee_is_installment: false,
        fee_installments_count: '1',
        fee_due_date: '',
        fee_notify_due: true
      });
      fetchCases();
      setActionMessage({ type: 'success', text: 'Caso salvo com sucesso.' });
      addToast('Caso salvo com sucesso.', 'success');
    } catch (error) {
      const text = getErrorMessage(error, 'Erro ao salvar caso. Verifique os dados e tente novamente.');
      setActionMessage({ type: 'error', text });
      addToast(text, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditCase = (caseItem) => {
    if (!canEdit) {
      console.warn('[CASES] Permissão negada para editar caso.');
      return;
    }
    const feeInfo = parseCaseFee(caseItem);
    setEditingCase(caseItem);
    setFormData({
      conversation_id: caseItem.conversation_id || '',
      title: caseItem.title || '',
      legal_area: caseItem.legal_area || '',
      case_type: caseItem.case_type || '',
      municipality: caseItem.municipality || '',
      agency: caseItem.agency || '',
      client_role: caseItem.client_role || '',
      status: caseItem.status || 'prospect',
      priority: caseItem.priority || 'media',
      deadline_date: caseItem.deadline_date || '',
      deadline_type: caseItem.deadline_type || '',
      notes: stripFeeFromNotes(caseItem.notes),
      process_number: caseItem.process_number || '',
      court: caseItem.court || '',
      court_division: caseItem.court_division || '',
      judicial_district: caseItem.judicial_district || '',
      procedural_step: caseItem.procedural_step || '',
      case_value: caseItem.case_value ?? '',
      distribution_date: caseItem.distribution_date || '',
      fee_configured: feeInfo.fee_contractual_configured !== false,
      fee_type: feeInfo.fee_type || 'percentual',
      fee_percentage: feeInfo.fee_percentage != null ? String(feeInfo.fee_percentage) : '30',
      fee_basis: feeInfo.fee_basis || 'condenacao',
      awarded_value: feeInfo.awarded_value != null ? String(feeInfo.awarded_value) : '',
      fee_fixed_value: feeInfo.fee_fixed_value != null ? String(feeInfo.fee_fixed_value) : '',
      fee_final_value: feeInfo.fee_final_value != null ? String(feeInfo.fee_final_value) : '',
      fee_paid: feeInfo.fee_paid || false,
      fee_has_entry: feeInfo.fee_has_entry || false,
      fee_entry_value: feeInfo.fee_entry_value != null ? String(feeInfo.fee_entry_value) : '',
      fee_entry_paid: feeInfo.fee_entry_paid || false,
      fee_entry_date: feeInfo.fee_entry_date || '',
      fee_is_installment: feeInfo.fee_is_installment || false,
      fee_installments_count: feeInfo.fee_installments_count != null ? String(feeInfo.fee_installments_count) : '1',
      fee_due_date: feeInfo.fee_due_date || '',
      fee_notify_due: feeInfo.fee_notify_due !== false
    });
    setShowForm(true);
  };

  const handleDeleteCase = async (id) => {
    if (!canDeleteCase) {
      addToast('Apenas administradores podem excluir casos fisicamente. Use Finalizar / Arquivar.', 'error');
      return false;
    }

    // Issue 4: block physical delete if case has linked case_processes
    const { data: linkedProcesses, error: procErr } = await supabase
      .from('case_processes')
      .select('id')
      .eq('case_id', id)
      .limit(1);
    if (procErr) {
      addToast('Não foi possível verificar os processos vinculados. Tente novamente.', 'error');
      return false;
    }
    if (linkedProcesses && linkedProcesses.length > 0) {
      addToast(
        'Este caso possui processos judiciais vinculados e não pode ser excluído fisicamente. Use Finalizar ou Arquivar para encerrar o caso preservando o histórico.',
        'error'
      );
      return false;
    }

    setConfirmAction({ kind: 'deleteCase', id });
    return true;
  };

  const doDeleteCase = async (id) => {
    if (deleting) return false;

    setDeleting(id);
    setActionMessage(null);
    try {
      const { data, error } = await supabase
        .from('cases')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle();
      if (error || !data) {
        throw new Error(error?.message || 'Sem permissão ou caso não encontrado para exclusão.');
      }
      setSelectedCase(null);
      fetchCases();
      setActionMessage({ type: 'success', text: 'Caso removido com sucesso.' });
      addToast('Caso removido com sucesso.', 'success');
      return true;
    } catch (error) {
      const text = getErrorMessage(error, 'Erro ao remover caso.');
      setActionMessage({ type: 'error', text });
      addToast(text, 'error');
      return false;
    } finally {
      setDeleting(null);
    }
  };

  const handleClearDeadline = async (id) => {
    try {
      await apiJson(`/api/cases?id=${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ deadline_date: null, deadline_type: null })
      });

      addToast('Prazo/audiência marcado como realizado e data limpa. As tarefas vinculadas permanecem inalteradas.', 'success');
      fetchCases();
      if (selectedCase && selectedCase.id === id) {
        setSelectedCase((prev) => ({ ...prev, deadline_date: null, deadline_type: null }));
      }
    } catch (err) {
      addToast('Erro ao atualizar prazo.', 'error');
    }
  };

  const handleCopyProcessNumber = async (processNumber) => {
    if (!processNumber) return;
    try {
      await navigator.clipboard.writeText(processNumber);
      addToast('Número do processo copiado.', 'success');
    } catch (error) {
      addToast('Não foi possível copiar o número do processo.', 'error');
    }
  };

  const getStatusColor = (status) => {
    const colors = {
      prospect: 'nc-badge nc-badge-neutral',
      em_analise: 'nc-badge nc-badge-blue',
      proposta_enviada: 'nc-badge nc-badge-yellow',
      contrato_assinado: 'nc-badge nc-badge-purple',
      acao_protocolada: 'nc-badge nc-badge-orange',
      aguardando_decisao: 'nc-badge nc-badge-rose',
      em_recurso: 'nc-badge nc-badge-indigo',
      em_execucao: 'nc-badge nc-badge-amber',
      encerrado: 'nc-badge nc-badge-emerald',
      arquivado: 'nc-badge nc-badge-neutral'
    };
    return colors[status] || 'nc-badge nc-badge-neutral';
  };

  const getPriorityColor = (priority) => {
    const colors = {
      baixa: 'nc-prio-baixa',
      media: 'nc-prio-media',
      alta: 'nc-prio-alta'
    };
    return colors[priority] || 'text-gray-300';
  };

  const formatDate = (date) => formatDateOnlyBR(date);

  const daysUntilDeadline = (date) => daysUntilDateOnly(date);

  const handleLinkConversation = async (conversation) => {
    if (!canEdit || !selectedCase || !conversation || linking) return;

    setLinking(true);
    setActionMessage(null);
    try {
      const data = await apiJson(`/api/cases?id=${selectedCase.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ conversation_id: conversation.id })
      });

      setSelectedCase(data);
      setCases((prev) => prev.map((c) => (c.id === data.id ? data : c)));
      setShowConversationSelector(false);
      setActionMessage({ type: 'success', text: 'Conversa vinculada com sucesso.' });
      addToast('Conversa vinculada com sucesso.', 'success');
    } catch (error) {
      const text = getErrorMessage(error, 'Erro ao vincular conversa. Verifique se a conversa está ativa e tente novamente.');
      setActionMessage({ type: 'error', text });
      addToast(text, 'error');
    } finally {
      setLinking(false);
    }
  };

  const handleUnlinkConversation = async () => {
    if (!canEdit || !selectedCase || unlinking) return;

    setUnlinking(true);
    setActionMessage(null);
    try {
      const data = await apiJson(`/api/cases?id=${selectedCase.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ conversation_id: null })
      });

      setSelectedCase(data);
      setCases((prev) => prev.map((c) => (c.id === data.id ? data : c)));
      setActionMessage({ type: 'success', text: 'Conversa removida do caso.' });
      addToast('Conversa removida do caso.', 'success');
    } catch (error) {
      const text = getErrorMessage(error, 'Não foi possível remover a conversa. Verifique se existem solicitações ou rotinas pendentes.');
      setActionMessage({ type: 'error', text });
      addToast(text, 'error');
    } finally {
      setUnlinking(false);
    }
  };

  const renderFormModal = () => {
    if (!showForm) return null;
    return (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 md:p-6 overflow-y-auto" onClick={() => { setShowForm(false); setEditingCase(null); }}>
          <div className="bg-[#1B1D1E] rounded-2xl shadow-2xl border border-white/[0.06] w-full max-w-4xl max-h-[90vh] overflow-y-auto p-5 md:p-6 text-white animate-fadeIn my-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] mb-4">
              <h3 className="text-lg font-bold flex items-center gap-2 text-white">
                <NavIcon name={editingCase ? 'pencil' : 'plus'} size={15} />
                <span>{editingCase ? `Editar Caso: ${editingCase.title}` : 'Novo Caso'}</span>
              </h3>
              <button
                type="button"
                onClick={() => { setShowForm(false); setEditingCase(null); }}
                className="text-gray-400 hover:text-gray-300 text-xl p-1 rounded-lg hover:bg-[#2A2D2F] transition"
              >
                <NavIcon name="x" size={18} />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <select
                value={formData.conversation_id || ''}
                onChange={(e) => setFormData({ ...formData, conversation_id: e.target.value })}
                className="px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E]"
                title="Vincular este caso a uma conversa do WhatsApp (opcional)"
              >
                <option value="">Sem conversa vinculada</option>
                {conversations.map((conv) => (
                  <option key={conv.id} value={conv.id}>
                    {conv.client_name || 'Sem nome'} — {conv.client_phone || 'sem telefone'}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Título do caso *"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                className="px-3 py-2 border border-white/[0.10] rounded text-sm font-semibold text-white bg-[#1B1D1E]"
                required
              />
            <input
              type="text"
              placeholder="Área jurídica"
              value={formData.legal_area}
              onChange={(e) => setFormData({ ...formData, legal_area: e.target.value })}
              className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
            />
            <input
              type="text"
              placeholder="Tipo de caso"
              value={formData.case_type}
              onChange={(e) => setFormData({ ...formData, case_type: e.target.value })}
              className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
            />
            <input
              type="text"
              placeholder="Município"
              value={formData.municipality}
              onChange={(e) => setFormData({ ...formData, municipality: e.target.value })}
              className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
            />
            <select
              value={formData.status}
              onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
            >
              <option value="prospect">Prospect</option>
              <option value="em_analise">Em Análise</option>
              <option value="proposta_enviada">Proposta Enviada</option>
              <option value="contrato_assinado">Contrato Assinado</option>
              <option value="acao_protocolada">Ação Protocolada</option>
              <option value="aguardando_decisao">Aguardando Decisão</option>
              <option value="em_recurso">Fase de Recurso</option>
              <option value="em_execucao">Fase de Execução / Cumprimento de Sentença</option>
              {editingCase && <option value="encerrado">Encerrado</option>}
            </select>
            <select
              value={formData.priority}
              onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
              className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
            >
              <option value="baixa">Baixa</option>
              <option value="media">Média</option>
              <option value="alta">Alta</option>
            </select>
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-gray-300">Próxima Audiência ou Prazo (opcional)</label>
                {formData.deadline_date && (
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, deadline_date: '', deadline_type: '' })}
                    className="text-[11px] text-red-600 hover:text-red-800 underline font-semibold"
                  >
                    <NavIcon name="x" size={18} /> Limpar prazo
                  </button>
                )}
              </div>
              <input
                type="date"
                value={formData.deadline_date || ''}
                onChange={(e) => setFormData({ ...formData, deadline_date: e.target.value })}
                className="px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E]"
              />
              <span className="text-[10px] text-gray-500">
                Preencha apenas se houver audiência agendada ou prazo fatal. Se já ocorreu, deixe vazio.
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold text-gray-300">Tipo de Prazo / Evento</label>
              <input
                type="text"
                placeholder="Ex: Audiência de Conciliação, Recurso, etc."
                value={formData.deadline_type || ''}
                onChange={(e) => setFormData({ ...formData, deadline_type: e.target.value })}
                className="px-3 py-2 bg-[#1B1D1E] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow"
              />
            </div>
            <textarea
              placeholder="Notas"
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              className="px-3 py-2 bg-[#1B1D1E] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-nc-yellow col-span-2"
              rows="3"
            />

            <div className="col-span-2 border-t pt-4 mt-2">
              <h4 className="text-sm font-semibold text-gray-300 mb-3">Dados Processuais (Opcional)</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <input
                  type="text"
                  placeholder="Número do processo (CNJ)"
                  value={formData.process_number || ''}
                  onChange={(e) => setFormData({ ...formData, process_number: e.target.value })}
                  className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                />
                <select
                  value={formData.court || ''}
                  onChange={(e) => setFormData({ ...formData, court: e.target.value })}
                  className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                >
                  <option value="">Tribunal</option>
                  <option value="TRT">TRT</option>
                  <option value="TRF">TRF</option>
                  <option value="TJ">TJ</option>
                  <option value="STJ">STJ</option>
                  <option value="STF">STF</option>
                  <option value="Outro">Outro</option>
                </select>
                <input
                  type="text"
                  placeholder="Vara ou Juizado"
                  value={formData.court_division || ''}
                  onChange={(e) => setFormData({ ...formData, court_division: e.target.value })}
                  className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                />
                <input
                  type="text"
                  placeholder="Comarca"
                  value={formData.judicial_district || ''}
                  onChange={(e) => setFormData({ ...formData, judicial_district: e.target.value })}
                  className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                />
                <select
                  value={formData.procedural_step || ''}
                  onChange={(e) => setFormData({ ...formData, procedural_step: e.target.value })}
                  className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                >
                  <option value="">Fase processual</option>
                  <option value="conciliacao">Conciliação</option>
                  <option value="instrucao">Instrução</option>
                  <option value="sentenca">Sentença</option>
                  <option value="recurso">Recurso</option>
                  <option value="execucao">Execução</option>
                  <option value="acordo">Acordo</option>
                  <option value="outro">Outro</option>
                </select>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-gray-300">Valor da Causa / Patrimônio (R$)</label>
                  <input
                    type="number"
                    placeholder="Valor total da causa (R$)"
                    min="0"
                    step="0.01"
                    value={formData.case_value ?? ''}
                    onChange={(e) => setFormData({ ...formData, case_value: e.target.value })}
                    className="px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E]"
                  />
                  <span className="text-[10px] text-gray-500">
                    {formData.case_value ? `Referência financeira da causa: R$ ${Number(formData.case_value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Reflete o valor da ação. Honorários contratuais são configurados abaixo; sucumbência judicial é controlada separadamente.'}
                  </span>
                </div>
                <label className="flex flex-col text-xs text-gray-500 gap-1">
                  Data de distribuição
                  <input
                    type="date"
                    value={formData.distribution_date || ''}
                    onChange={(e) => setFormData({ ...formData, distribution_date: e.target.value })}
                    className="px-3 py-2 border border-white/[0.10] rounded text-sm text-white"
                  />
                </label>
              </div>

              {/* Seção de Honorários do Escritório */}
              <div className="mt-4 pt-4 border-t border-white/[0.06]">
                <h4 className="text-sm font-semibold text-gray-300 mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5"><NavIcon name="money" size={14} /> Configuração de Honorários Contratuais</span>
                  <span className="text-xs font-bold px-2 py-0.5 rounded nc-badge nc-badge-emerald">
                    {(() => {
                      const preview = calculateFeeAmount({
                        fee_type: formData.fee_type,
                        fee_percentage: Number(formData.fee_percentage) || 0,
                        fee_basis: formData.fee_basis,
                        awarded_value: formData.awarded_value ? Number(formData.awarded_value) : null,
                        fee_fixed_value: formData.fee_fixed_value ? Number(formData.fee_fixed_value) : null,
                        case_value: formData.case_value
                      });
                      return formData.fee_configured === false
                        ? 'Honorários contratuais não configurados'
                        : `Honorários estimados: R$ ${preview.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    })()}
                  </span>
                </h4>
                <label className="mb-3 flex items-center gap-2 text-xs font-medium text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.fee_configured !== false}
                    onChange={(e) => setFormData({ ...formData, fee_configured: e.target.checked })}
                    className="h-4 w-4 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  Configurar honorários contratuais neste caso
                </label>
                {formData.fee_configured === false && (
                  <p className="mb-3 rounded-lg border border-white/[0.06] bg-[#181A1B] p-2 text-[11px] text-gray-400">
                    Este caso ficará apenas com eventuais honorários de sucumbência extraídos de decisões; nenhum honorário contratual será criado ao salvar.
                  </p>
                )}
                {editingCase && (() => {
                  const currentFee = parseCaseFee(editingCase);
                  const currentFinancials = getCaseFeeFinancials(editingCase);
                  if (!currentFinancials.succumbency.configured) return null;
                  return (
                    <div className="mb-3 rounded-lg border border-white/[0.06] bg-white/[0.03] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-gray-200"><NavIcon name="scale" size={12} className="inline" /> Honorários de sucumbência (judiciais, independentes do contrato)</p>
                        <span className={`text-[10px] px-2 py-0.5 rounded nc-badge ${currentFinancials.succumbency.fully_paid ? 'nc-badge-emerald' : 'nc-badge-yellow'}`}>
                          {currentFinancials.succumbency.fully_paid ? 'recebidos' : 'em aberto'}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <span className="text-gray-500">Percentual/base<br /><strong className="text-gray-200">{currentFee.succumbency_fee_percentage != null ? `${currentFee.succumbency_fee_percentage}%` : 'não informado'} · {currentFee.succumbency_fee_basis}</strong></span>
                        <span className="text-gray-500">Valor estimado<br /><strong className="text-gray-200">R$ {currentFinancials.succumbency.total.toFixed(2)}</strong></span>
                        <span className="text-gray-500">Saldo aberto<br /><strong className="nc-prio-media">R$ {currentFinancials.succumbency.open.toFixed(2)}</strong></span>
                      </div>
                      <p className="mt-1 text-[10px] text-gray-500">A baixa dessa verba é feita em Relatórios/Central financeira e não altera os honorários contratuais.</p>
                    </div>
                  );
                })()}
                <fieldset disabled={formData.fee_configured === false} className="contents">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-300 mb-1">Tipo de Honorários</label>
                    <select
                      value={formData.fee_type || 'percentual'}
                      onChange={(e) => setFormData({ ...formData, fee_type: e.target.value })}
                      className="w-full px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E]"
                    >
                      <option value="percentual">Percentual (%)</option>
                      <option value="fixo">Valor Fixo (R$)</option>
                      <option value="misto">Fixo + Percentual (Misto)</option>
                    </select>
                  </div>

                  {(formData.fee_type === 'percentual' || formData.fee_type === 'misto') ? (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-gray-300 mb-1">Percentual (%)</label>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            step="1"
                            min="1"
                            max="100"
                            placeholder="30"
                            value={formData.fee_percentage || ''}
                            onChange={(e) => setFormData({ ...formData, fee_percentage: e.target.value })}
                            className="w-full px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E]"
                          />
                          <button
                            type="button"
                            onClick={() => setFormData({ ...formData, fee_percentage: '20' })}
                            className={`px-2 py-1 rounded text-xs font-bold border ${formData.fee_percentage === '20' ? 'nc-btn-accent border-transparent' : 'bg-[#1B1D1E] border-white/[0.10] text-gray-300'}`}
                          >
                            20%
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormData({ ...formData, fee_percentage: '30' })}
                            className={`px-2 py-1 rounded text-xs font-bold border ${formData.fee_percentage === '30' ? 'nc-btn-accent border-transparent' : 'bg-[#1B1D1E] border-white/[0.10] text-gray-300'}`}
                          >
                            30%
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-gray-300 mb-1">Base de Cálculo</label>
                        <select
                          value={formData.fee_basis || 'condenacao'}
                          onChange={(e) => setFormData({ ...formData, fee_basis: e.target.value })}
                          className="w-full px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E]"
                        >
                          <option value="condenacao">Sobre Condenação / Acordo (Recomendado)</option>
                          <option value="causa">Sobre o Valor da Causa</option>
                        </select>
                      </div>

                      {formData.fee_type === 'misto' && (
                        <div>
                          <label className="block text-xs font-medium text-gray-300 mb-1">Valor Fixo em Reais (R$)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="Ex: 3000.00"
                            value={formData.fee_fixed_value || ''}
                            onChange={(e) => setFormData({ ...formData, fee_fixed_value: e.target.value })}
                            className="w-full px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E] font-mono"
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium text-gray-300 mb-1">Valor Fixo em Reais (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Ex: 3000.00"
                        value={formData.fee_fixed_value || ''}
                        onChange={(e) => setFormData({ ...formData, fee_fixed_value: e.target.value })}
                        className="w-full px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E] font-mono"
                      />
                    </div>
                  )}
                </div>

                {/* Opções de Pagamento, Entrada, Parcelamento e Notificação */}
                <div className="mt-4 p-4 rounded-xl bg-[#181A1B] border border-white/[0.06] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#1B1D1E] border border-white/[0.06]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!formData.fee_paid}
                        onChange={(e) => setFormData({ ...formData, fee_paid: e.target.checked })}
                        disabled={!!editingCase}
                        className="h-4 w-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                      />
                      <span className="text-xs font-bold text-white">
                        Honorários 100% Pagos / Recebidos {editingCase ? '(somente leitura; use o recebimento auditado)' : '(marcar se já recebeu o valor integral)'}
                      </span>
                    </label>
                    {formData.fee_paid && (
                      <span className="px-2 py-0.5 rounded nc-badge nc-badge-emerald text-[11px] font-bold">
                        <NavIcon name="check" size={11} className="inline" /> Quitado / Recebido
                      </span>
                    )}
                  </div>

                  {!formData.fee_paid && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      {/* Opção de Entrada */}
                      <div className="p-3 bg-[#1B1D1E] rounded-lg border border-white/[0.06] space-y-2">
                        <label className="flex items-center gap-2 cursor-pointer font-bold text-xs text-gray-100">
                          <input
                            type="checkbox"
                            checked={!!formData.fee_has_entry}
                            onChange={(e) => setFormData({ ...formData, fee_has_entry: e.target.checked })}
                            className="h-3.5 w-3.5 rounded text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Cobrança de Valor de Entrada</span>
                        </label>

                        {formData.fee_has_entry && (
                          <div className="space-y-2 pt-1 text-xs">
                            <div>
                              <label className="block text-[11px] text-gray-400 font-medium mb-0.5">Valor da Entrada (R$):</label>
                              <input
                                type="number"
                                step="0.01"
                                placeholder="Ex: 1000.00"
                                value={formData.fee_entry_value || ''}
                                onChange={(e) => setFormData({ ...formData, fee_entry_value: e.target.value })}
                                className="w-full p-1.5 border border-white/[0.10] rounded text-xs font-mono bg-[#181A1B] text-white"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                id="fee_entry_paid_input"
                                checked={!!formData.fee_entry_paid}
                                onChange={(e) => setFormData({ ...formData, fee_entry_paid: e.target.checked })}
                                className="rounded text-emerald-600"
                              />
                              <label htmlFor="fee_entry_paid_input" className="text-[11px] text-gray-300 cursor-pointer font-medium">
                                Entrada já foi paga pelo cliente
                              </label>
                            </div>
                            <div>
                              <label className="block text-[11px] text-gray-400 font-medium mb-0.5">Data de Vencimento / Pagamento da Entrada:</label>
                              <input
                                type="date"
                                value={formData.fee_entry_date || ''}
                                onChange={(e) => setFormData({ ...formData, fee_entry_date: e.target.value })}
                                className="w-full p-1.5 border border-white/[0.10] rounded text-xs bg-[#181A1B] text-white"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Opção de Parcelamento */}
                      <div className="p-3 bg-[#1B1D1E] rounded-lg border border-white/[0.06] space-y-2">
                        <label className="flex items-center gap-2 cursor-pointer font-bold text-xs text-gray-100">
                          <input
                            type="checkbox"
                            checked={!!formData.fee_is_installment}
                            onChange={(e) => setFormData({ ...formData, fee_is_installment: e.target.checked })}
                            className="h-3.5 w-3.5 rounded text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Honorários contratuais parcelados</span>
                        </label>

                        {formData.fee_is_installment && (
                          <div className="space-y-2 pt-1 text-xs">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] text-gray-400 font-medium mb-0.5">Qtd de Parcelas:</label>
                                <input
                                  type="number"
                                  min="1"
                                  max="60"
                                  placeholder="Ex: 3"
                                  value={formData.fee_installments_count || '1'}
                                  onChange={(e) => setFormData({ ...formData, fee_installments_count: e.target.value })}
                                  className="w-full p-1.5 border border-white/[0.10] rounded text-xs font-mono bg-[#181A1B] text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-gray-400 font-medium mb-0.5">1º Vencimento:</label>
                                <input
                                  type="date"
                                  value={formData.fee_due_date || ''}
                                  onChange={(e) => setFormData({ ...formData, fee_due_date: e.target.value })}
                                  className="w-full p-1.5 border border-white/[0.10] rounded text-xs bg-[#181A1B] text-white"
                                />
                              </div>
                            </div>

                            {(() => {
                              const total = calculateFeeAmount({
                                fee_type: formData.fee_type,
                                fee_percentage: Number(formData.fee_percentage) || 0,
                                fee_basis: formData.fee_basis,
                                awarded_value: formData.awarded_value ? Number(formData.awarded_value) : null,
                                fee_fixed_value: formData.fee_fixed_value ? Number(formData.fee_fixed_value) : null,
                                case_value: formData.case_value
                              });
                              return total > 0 ? (
                              <div className="p-2 nc-badge nc-badge-indigo rounded text-[11px] font-semibold">
                                {(() => {
                                  const entrada = formData.fee_has_entry ? (Number(formData.fee_entry_value) || 0) : 0;
                                  const restante = Math.max(0, total - entrada);
                                  const parcelas = Number(formData.fee_installments_count) || 1;
                                  const valorParcela = restante / parcelas;
                                  return `Restante a parcelar: R$ ${restante.toFixed(2)} (${parcelas}x de R$ ${valorParcela.toFixed(2)})`;
                                })()}
                              </div>
                              ) : null;
                            })()}

                            {editingCase && (
                              <div className="p-2 bg-[#181A1B] border border-white/[0.06] rounded text-[11px] text-gray-300 space-y-1.5">
                                <p className="font-bold text-gray-200">Parcelas registradas neste caso</p>
                                <div className="grid grid-cols-1 gap-1">
                                  {getCaseFeeInstallments(editingCase).map((installment) => (
                                    <div key={installment.number} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#1B1D1E] px-2 py-1">
                                      <span>Parcela {installment.label}</span>
                                      <span className={installment.paid ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                                        {installment.paid ? `Paga em ${formatDateOnlyBR(installment.payment_date)}` : `Aberta · ${installment.due_date ? formatDateOnlyBR(installment.due_date) : 'sem vencimento'}`}
                                      </span>
                                      <span className="font-mono">R$ {(installment.paid ? (installment.paid_amount ?? installment.amount) : installment.amount).toFixed(2)}</span>
                                    </div>
                                  ))}
                                </div>
                                <p className="text-[10px] text-gray-500">A baixa parcela a parcela é feita pelo botão de recebimento em Relatórios, com confirmação transacional no banco.</p>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Indicação por Notificação */}
                  <div className="pt-1 flex items-center justify-between text-xs">
                    <label className="flex items-center gap-2 cursor-pointer text-gray-300 font-medium">
                      <input
                        type="checkbox"
                        checked={formData.fee_notify_due !== false}
                        onChange={(e) => setFormData({ ...formData, fee_notify_due: e.target.checked })}
                        className="rounded text-amber-600 focus:ring-amber-500"
                      />
                      <span className="inline-flex items-center gap-1.5"><NavIcon name="bell" size={13} /> Gerar notificação e alerta de vencimento para este pagamento</span>
                    </label>
                  </div>
                </div>

                {formData.fee_type !== 'fixo' && formData.fee_basis === 'condenacao' && (
                  <div className="mt-3">
                    <label className="block text-xs font-medium text-gray-300 mb-1">
                      Valor da Condenação / Acordo Obtido (R$) - preenchido após decisão/sentença
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="Ex: 6207.59 (como no caso de Amanda)"
                      value={formData.awarded_value || ''}
                      onChange={(e) => setFormData({ ...formData, awarded_value: e.target.value })}
                      className="w-full md:w-1/2 px-3 py-2 border border-white/[0.10] rounded text-sm text-white bg-[#1B1D1E] font-mono"
                    />
                    <span className="block text-[11px] text-gray-500 mt-1">
                      Quando preenchido, os honorários serão calculados exatamente sobre este montante (ex: {formData.fee_percentage || 30}% sobre {formData.awarded_value ? `R$ ${Number(formData.awarded_value).toFixed(2)}` : 'R$ 0,00'}).
                    </span>
                  </div>
                )}
                </fieldset>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingCase(null);
              }}
              disabled={saving}
              className="px-4 py-2 border border-white/[0.10] rounded-lg text-xs font-semibold text-gray-300 hover:bg-[#2A2D2F] transition disabled:opacity-60"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSaveCase}
              disabled={saving}
              title={saving ? 'Salvando...' : 'Salvar caso'}
              className="px-6 py-2 nc-btn-accent hover:brightness-110 font-bold rounded-lg text-xs shadow-md transition disabled:opacity-60"
            >
              {saving ? 'Salvando...' : 'Salvar Alterações'}
            </button>
            {saving && <span id="saving-hint" className="sr-only">Salvando o caso, aguarde.</span>}
          </div>
        </div>
      </div>
    );
  };

  if (selectedCase && caseView === 'insights') {
    return (
      <div className="flex-1 w-full h-full flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 w-full overflow-y-auto bg-[#121314]">
          <div className="min-h-full p-3 sm:p-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => updateCaseView('visao-geral')}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold transition"
                title="Voltar à visão geral do caso"
              >
                <NavIcon name="back" size={13} /> Voltar ao Caso
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <CaseInsightsPanel
                caseId={selectedCase.id}
                conversationId={selectedCase.conversation_id}
                onClose={() => updateCaseView('visao-geral')}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (selectedCase && caseView !== 'list' && caseView !== 'insights') {
    return (
      <div className="p-4 md:p-6 h-full w-full flex flex-col">
        {actionMessage && (
          <div
            className={`mb-4 p-3 rounded text-sm ${
              actionMessage.type === 'error'
                ? 'bg-red-100 text-red-700'
                : actionMessage.type === 'success'
                ? 'bg-green-100 text-green-700'
                : 'bg-yellow-100 text-yellow-800'
            }`}
            role={actionMessage.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
          >
            {actionMessage.text}
          </div>
        )}
        <CaseDetailPanel
          caseItem={selectedCase}
          caseView={caseView}
          onChangeView={updateCaseView}
          onBack={() => {
            setSelectedCase(null);
            setCaseView('list');
            const query = { ...router.query };
            delete query.caseId;
            delete query.caseView;
            router.replace({ pathname: router.pathname, query }, undefined, { shallow: true });
          }}
          onEditCase={() => handleEditCase(selectedCase)}
          onOpenChecklist={() => setChecklistCase(selectedCase)}
          onOpenDocuments={() => setDocsCase(selectedCase)}
          onOpenFee={() => setFeeCase(selectedCase)}
          onOpenDecisionExtractor={profile?.role === 'estagiario' ? null : () => handleOpenDecisionExtractor(selectedCase)}
          hasAiAccess={canUseAi}
          onOpenRequest={() => {
            if (!selectedCase.conversation_id) {
              addToast('Caso sem conversa vinculada. Vincule uma conversa antes de solicitar documentos.', 'error');
              return;
            }
            setRequestCase(selectedCase);
          }}
          onFinalizeCase={() => { setFinalizeFromForm(false); setFinalizeCase(selectedCase); }}
          onDeleteCase={canDeleteCase ? () => handleDeleteCase(selectedCase.id) : null}
          userRole={profile?.role}
          conversations={conversations}
          onOpenConversationSelector={() => setShowConversationSelector(true)}
          onUnlinkConversation={handleUnlinkConversation}
          linking={linking}
          unlinking={unlinking}
          userCanEdit={canEdit}
        />

        {finalizeCase && (
          <CaseFinalizeModal
            caseItem={finalizeCase}
            onClose={(finished) => {
              setFinalizeCase(null);
              if (!finished && finalizeFromForm) setShowForm(true);
              setFinalizeFromForm(false);
            }}
            onRefresh={async () => {
              setFinalizeFromForm(false);
              setShowForm(false);
              await fetchCases();
              const { data, error } = await supabase.from('cases').select('*').eq('id', finalizeCase.id).maybeSingle();
              if (!error && data) setSelectedCase(data);
            }}
          />
        )}

        {requestCase && (
          <DocumentRequestModal
            caseItem={requestCase}
            conversation={conversations.find((c) => c.id === requestCase.conversation_id)}
            onClose={() => setRequestCase(null)}
          />
        )}

        {decisionExtractorCase && (
          <CaseDecisionExtractorModal
            caseItem={decisionExtractorCase?.isGeneral ? null : decisionExtractorCase}
            allCases={cases}
            onClose={() => setDecisionExtractorCase(null)}
            onRefresh={() => fetchCases()}
          />
        )}

        {feeCase && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-[#1B1D1E] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
              <div className="p-4 border-b flex justify-between items-center">
                <h3 className="font-bold text-lg">Simulador de Honorários</h3>
                <button onClick={() => setFeeCase(null)} className="text-gray-500 hover:text-gray-300"><NavIcon name="x" size={15} /></button>
              </div>
              <FeeSimulator caseId={feeCase.id} caseData={feeCase} userRole={profile?.role} />
            </div>
          </div>
        )}

        {checklistCase && (
          <DocumentChecklist caseItem={checklistCase} onClose={() => setChecklistCase(null)} />
        )}

        {docsCase && (
          <CaseDocumentsPanel
            caseItem={docsCase}
            onClose={() => setDocsCase(null)}
          />
        )}

        {showConversationSelector && selectedCase && (
          <ConversationSelectorModal
            caseItem={selectedCase}
            onSelect={handleLinkConversation}
            onClose={() => setShowConversationSelector(false)}
          />
        )}
        {renderFormModal()}
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 bg-[#181A1B] text-gray-100 rounded-2xl shadow-lg w-full h-full overflow-y-auto">
      {actionMessage && (
        <div
          className={`mb-4 p-3 rounded text-sm ${
            actionMessage.type === 'error'
              ? 'bg-red-100 text-red-700'
              : actionMessage.type === 'success'
              ? 'bg-green-100 text-green-700'
              : 'bg-yellow-100 text-yellow-800'
          }`}
          role={actionMessage.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {actionMessage.text}
        </div>
      )}
      {notice && !dismissed && (
        <div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded text-sm text-yellow-800 flex justify-between items-center">
          <span>{notice}</span>
          <button
            onClick={() => setDismissed(true)}
            className="text-yellow-600 hover:text-yellow-900 font-bold"
          >
            <NavIcon name="x" size={14} />
          </button>
        </div>
      )}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
        <div className="flex items-center gap-3">
          <h2 className="text-xl sm:text-2xl font-bold">Casos</h2>
          <span className="text-xs px-2.5 py-1 bg-gray-800 border border-white/[0.10] rounded-full text-gray-300 font-medium">
            {cases.length} processos ({activeCount} ativos, {closedCount} encerrados)
          </span>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {profile?.role !== 'estagiario' && (
          <button
            onClick={() => handleOpenDecisionExtractor({ isGeneral: true })}
            className={`px-2.5 py-1.5 ${
              canUseAi
                ? 'nc-btn-accent hover:brightness-110 border border-transparent'
                : 'nc-btn-accent hover:brightness-110 border border-amber-500/40'
            } rounded-md font-semibold text-xs shadow-sm inline-flex items-center gap-1.5 transition`}
            title={
              hasAiAccess
                ? 'Extrair prazos, audiências, decisões e honorários usando IA'
                : (canUseAi
                    ? `Degustação gratuita: ${aiTrialRemaining} de 3 análises restantes. Uso ilimitado no Plano Enterprise.`
                    : 'Recurso exclusivo do Plano Enterprise. Clique para solicitar upgrade.')
            }
          >
            <NavIcon name="bot" size={14} /> Analisar Decisão / Despacho (IA)
            {!hasAiAccess && canUseAi && (
              <span className="px-1.5 py-0.5 rounded text-[10px] nc-badge nc-badge-amber font-black uppercase tracking-wider shadow-xs">
                {aiTrialRemaining} grátis
              </span>
            )}
            {!canUseAi && (
              <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-400 text-neutral-900 font-black uppercase tracking-wider shadow-xs">
                <NavIcon name="crown" size={10} className="inline" /> Enterprise
              </span>
            )}
          </button>
          )}
          <ExportButtons
            onExcel={() => exportCasesExcel(cases)}
            disabled={loading || cases.length === 0}
          />
          {canEdit && (
            <button
              onClick={() => {
                setShowForm(true);
                setEditingCase(null);
                setFormData({
                  conversation_id: '',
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
                  notes: '',
                  process_number: '',
                  court: '',
                  court_division: '',
                  judicial_district: '',
                  procedural_step: '',
                  case_value: '',
                  distribution_date: ''
                });
              }}
              className="px-2.5 py-1.5 nc-btn-accent hover:brightness-110 font-semibold rounded-md text-xs shadow-sm transition inline-flex items-center gap-1.5"
            >
              <NavIcon name="plus" size={12} /> Novo Caso
            </button>
          )}
        </div>
      </div>

      {/* Filtros */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <select
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
        >
          <option value="">Todos os Status</option>
          <option value="prospect">Prospect</option>
          <option value="em_analise">Em Análise</option>
          <option value="proposta_enviada">Proposta Enviada</option>
          <option value="contrato_assinado">Contrato Assinado</option>
          <option value="acao_protocolada">Ação Protocolada</option>
          <option value="aguardando_decisao">Aguardando Decisão</option>
          <option value="em_recurso">Fase de Recurso</option>
          <option value="em_execucao">Fase de Execução</option>
          <option value="encerrado">Encerrado</option>
        </select>

        <select
          value={filters.priority}
          onChange={(e) => setFilters({ ...filters, priority: e.target.value })}
          className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
        >
          <option value="">Todas as Prioridades</option>
          <option value="baixa">Baixa</option>
          <option value="media">Média</option>
          <option value="alta">Alta</option>
        </select>

        <select
          value={filters.document_status}
          onChange={(e) => setFilters({ ...filters, document_status: e.target.value })}
          className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
        >
          <option value="">Todos os Documentos</option>
          <option value="pending">Documentos Pendentes</option>
          <option value="complete">Checklist Completo</option>
        </select>

        <select
          value={filters.legal_area}
          onChange={(e) => setSelectedArea(e.target.value)}
          className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
        >
          <option value="">Todas as áreas</option>
          {LEGAL_AREAS.map((area) => (
            <option key={area.value} value={area.value}>{area.label}</option>
          ))}
        </select>

        <select
          value={filters.court}
          onChange={(e) => setFilters({ ...filters, court: e.target.value })}
          className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
        >
          <option value="">Todos os Tribunais</option>
          <option value="TRT">TRT</option>
          <option value="TRF">TRF</option>
          <option value="TJ">TJ</option>
          <option value="STJ">STJ</option>
          <option value="STF">STF</option>
          <option value="Outro">Outro</option>
        </select>

        <select
          value={filters.procedural_step}
          onChange={(e) => setFilters({ ...filters, procedural_step: e.target.value })}
          className="px-3 py-2 bg-neutral-900 border border-white/[0.10] rounded-lg text-gray-200 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
        >
          <option value="">Todas as Fases</option>
          <option value="conciliacao">Conciliação</option>
          <option value="instrucao">Instrução</option>
          <option value="sentenca">Sentença</option>
          <option value="recurso">Recurso</option>
          <option value="execucao">Execução</option>
          <option value="acordo">Acordo</option>
          <option value="outro">Outro</option>
        </select>
      </div>

      {/* Formulário Modal Centralizado */}
      {renderFormModal()}

      {loading ? (
        <div className="text-center p-8" role="status" aria-live="polite">
          <p className="text-gray-500">Carregando casos...</p>
        </div>
      ) : cases.length === 0 ? (
        <div className="text-center p-8 bg-[#181A1B] border border-white/[0.10] rounded" role="status" aria-live="polite">
          <p className="text-gray-400 font-medium">Nenhum caso encontrado</p>
          <p className="text-sm text-gray-500 mt-1">Crie um novo caso ou ajuste os filtros para começar.</p>
        </div>
      ) : (
        <>
        <CalendarConnectionNotice />
        <div className="overflow-x-auto -mx-2 px-2 rounded-xl border border-white/[0.06] bg-[#1B1D1E] shadow-lg">
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-[#1E2022] text-xs md:text-sm text-gray-400 border-b border-white/[0.06]">
                <th className="border border-white/[0.06] p-2.5 text-center text-[11px] font-bold text-gray-400 w-12">#</th>
                <th className="border border-white/[0.06] p-3 text-left">Título</th>
                <th className="border border-white/[0.06] p-2.5 text-left text-[11px] font-bold text-gray-400">Área</th>
                <th className="border border-white/[0.06] p-2.5 text-left text-[11px] font-bold text-gray-400">Status</th>
                <th className="border border-white/[0.06] p-2.5 text-left text-[11px] font-bold text-gray-400">Prioridade</th>
                <th className="border border-white/[0.06] p-3 text-left">Prazo</th>
              </tr>
            </thead>
            <tbody>
                {cases.map((caseItem, idx) => {
                const isClosed = caseItem.status === 'encerrado' || caseItem.status === 'arquivado';
                const daysLeft = daysUntilDeadline(caseItem.deadline_date);
                const checklist = checklistMap[caseItem.id] || [];
                const totalDocs = checklist.length;
                const pendingDocs = checklist.filter(i => i.status !== 'received' && i.status !== 'verified').length;
                return (
                <tr
                  key={caseItem.id}
                  onClick={() => openCase(caseItem)}
                  className={`border-b border-white/[0.06] text-xs md:text-sm cursor-pointer transition ${
                    isClosed
                      ? 'bg-[#181A1B] text-gray-500 opacity-70 hover:bg-[#1E2022]'
                      : selectedCase?.id === caseItem.id
                      ? 'bg-[var(--office-accent-soft)] ring-2 ring-inset ring-[var(--office-accent-border)] text-[var(--office-accent-fg)]'
                      : 'hover:bg-white/[0.06] text-gray-200'
                  }`}
                >
                    <td className="border border-white/[0.06] p-2 text-center text-xs font-bold text-gray-400">
                      {isClosed && <NavIcon name="folder" size={11} className="inline mr-1" />}{idx + 1}
                    </td>
                    <td className="border border-white/[0.06] p-3">
                      <span className={isClosed ? 'text-gray-500 line-through' : 'font-semibold text-white'}>
                        {caseItem.title}
                      </span>
                      {isClosed && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded nc-badge nc-badge-neutral font-bold inline-flex items-center gap-1">
                          <NavIcon name="folder" size={10} /> Encerrado
                        </span>
                      )}
                      {totalDocs > 0 && (
                        <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded nc-badge ${pendingDocs > 0 ? 'nc-badge-red' : 'nc-badge-emerald'}`}>
                          {pendingDocs > 0 ? `${pendingDocs} de ${totalDocs} pendentes` : 'completo'}
                        </span>
                      )}
                      {(caseItem.process_number || caseItem.court || caseItem.procedural_step) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {caseItem.process_number && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-gray-300">
                              <span className="font-mono text-gray-200">{caseItem.process_number}</span>
                              <button
                                onClick={(e) => { e.stopPropagation(); handleCopyProcessNumber(caseItem.process_number); }}
                                title="Copiar número do processo"
                                className="px-1.5 py-0.5 text-[10px] bg-[#1E2022] hover:bg-gray-700 rounded border border-white/[0.10] text-gray-300"
                              >
                                Copiar
                              </button>
                            </span>
                          )}
                          {caseItem.court && <CourtTag value={caseItem.court} />}
                          {caseItem.judicial_district && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E2022] text-gray-300 border border-white/[0.10] font-medium inline-flex items-center gap-1" title="Comarca / Cidade">
                              <NavIcon name="pin" size={10} className="inline" /> {caseItem.judicial_district}
                            </span>
                          )}
                          {caseItem.court_division && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E2022] text-gray-300 border border-white/[0.10] font-medium inline-flex items-center gap-1" title="Vara / Juizado">
                              <NavIcon name="scale" size={10} className="inline" /> {caseItem.court_division}
                            </span>
                          )}
                          {caseItem.procedural_step && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded nc-badge nc-badge-amber font-medium">
                              {PROCEDURAL_STEP_LABELS[caseItem.procedural_step] || caseItem.procedural_step}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="border border-white/[0.06] p-2 text-xs text-gray-300">{caseItem.legal_area || '-'}</td>
                    <td className="border border-white/[0.06] p-2">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${getStatusColor(caseItem.status)}`}>
                        {STATUS_LABELS[caseItem.status] || caseItem.status}
                      </span>
                    </td>
                    <td className="border border-white/[0.06] p-2">
                      <span className={`text-[11px] font-bold ${getPriorityColor(caseItem.priority)}`}>
                        {caseItem.priority}
                      </span>
                    </td>
                    <td className="border border-white/[0.06] p-3">
                      {caseItem.deadline_date ? (
                        <div>
                          <div className={caseItem.status === 'encerrado' || caseItem.status === 'arquivado' ? 'text-gray-500 line-through text-xs' : 'font-semibold text-gray-100 text-sm'}>
                            {formatDate(caseItem.deadline_date)}
                          </div>
                          {caseItem.status === 'encerrado' || caseItem.status === 'arquivado' ? (
                            <div className="text-xs font-semibold flex items-center gap-1 mt-1 nc-badge nc-badge-emerald px-2 py-0.5 rounded w-fit">
                              <NavIcon name="check" size={11} /> Encerrado / Concluído
                            </div>
                          ) : (
                            <>
                              {daysLeft !== null && (
                                <div className={`text-xs mt-0.5 ${daysLeft < 0 ? 'text-red-600 font-bold' : daysLeft === 0 ? 'text-blue-600 font-bold' : daysLeft < 7 ? 'text-orange-600 font-medium' : 'text-gray-400'}`}>
                                  {daysLeft < 0 ? `${Math.abs(daysLeft)} dias atrasado` : daysLeft === 0 ? "Hoje" : `${daysLeft} dias restantes`}
                                </div>
                              )}
                              {canEdit && daysLeft !== null && daysLeft < 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmAction({ kind: 'clearDeadline', id: caseItem.id, title: caseItem.title });
                                  }}
                                  className="mt-1 text-[11px] font-semibold nc-badge nc-badge-emerald hover:brightness-110 px-2 py-0.5 rounded block w-fit"
                                  title="Marcar audiência/prazo como realizado e limpar data"
                                >
                                  <NavIcon name="check" size={11} /> Concluir / Limpar
                                </button>
                              )}
                              <div className="mt-1">
                                <CaseCalendarSync
                                  eventId={caseItem.id}
                                  table="cases"
                                  deadlineDate={caseItem.deadline_date}
                                  title={caseItem.title}
                                  internalUpdatedAt={caseItem.updated_at}
                                />
                              </div>
                            </>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400 italic">Sem prazo pendente</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {feeCase && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#1B1D1E] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 border-b flex justify-between items-center">
              <h3 className="font-bold text-lg">Simulador de Honorários</h3>
              <button onClick={() => setFeeCase(null)} className="text-gray-500 hover:text-gray-300"><NavIcon name="x" size={15} /></button>
            </div>
            <FeeSimulator caseId={feeCase.id} caseData={feeCase} userRole={profile?.role} />
          </div>
        </div>
      )}

      {checklistCase && (
        <DocumentChecklist caseItem={checklistCase} onClose={() => setChecklistCase(null)} />
      )}

      {docsCase && (
        <CaseDocumentsPanel
          caseItem={docsCase}
          onClose={() => setDocsCase(null)}
        />
      )}

      {requestCase && (
        <DocumentRequestModal
          caseItem={requestCase}
          conversation={conversations.find(c => c.id === requestCase.conversation_id)}
          onClose={() => setRequestCase(null)}
        />
      )}

      {showConversationSelector && selectedCase && (
        <ConversationSelectorModal
          caseItem={selectedCase}
          onSelect={handleLinkConversation}
          onClose={() => setShowConversationSelector(false)}
        />
      )}

      {decisionExtractorCase && (
        <CaseDecisionExtractorModal
          caseItem={decisionExtractorCase?.id ? decisionExtractorCase : null}
          allCases={cases}
          onClose={() => setDecisionExtractorCase(null)}
          onRefresh={fetchCases}
        />
      )}

      {finalizeCase && (
        <CaseFinalizeModal
          caseItem={finalizeCase}
          onClose={(finished) => {
            setFinalizeCase(null);
            if (!finished && finalizeFromForm) setShowForm(true);
            setFinalizeFromForm(false);
          }}
          onRefresh={() => {
            setFinalizeFromForm(false);
            setShowForm(false);
            fetchCases();
          }}
        />
      )}

      <SubscriptionModal
        open={showSubscription}
        onClose={() => setShowSubscription(false)}
      />

      <ConfirmModal
        isOpen={!!confirmAction}
        title={confirmAction?.kind === 'deleteCase' ? 'Excluir caso permanentemente' : 'Concluir prazo/audiência'}
        confirmText={confirmAction?.kind === 'deleteCase' ? 'Excluir definitivamente' : 'Marcar como concluído'}
        loading={confirmAction?.kind === 'deleteCase' && !!deleting}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action.kind === 'deleteCase') doDeleteCase(action.id);
          else handleClearDeadline(action.id);
        }}
      >
        {confirmAction?.kind === 'deleteCase' ? (
          <p>Tem certeza que deseja excluir fisicamente este caso? Todos os dados serão removidos e esta ação será <strong>registrada em auditoria</strong>.</p>
        ) : (
          <p>Deseja marcar o prazo/audiência de <strong>"{confirmAction?.title}"</strong> como concluído e limpar a data? O processo continuará ativo.</p>
        )}
      </ConfirmModal>
    </div>
  );
}
