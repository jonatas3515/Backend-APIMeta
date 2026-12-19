import React, { useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';
import { supabase } from '../lib/supabaseClient';
import { buildSuccumbencyFeeManagement, serializeAwardedValueIntoNotes, parseCaseFee, mergeFeeManagementConfig, calculateFeeAmount, serializeFeeIntoNotes } from '../lib/caseFeeHelper';
import { resolveDecisionDeadline } from '../lib/decisionDeadline';
import { formatDateOnlyBR } from '../lib/dateOnly';
import { shouldPreselectSuggestedTask, shouldSuggestClearDeadline, canOfferClearDeadline } from '../lib/decisionTaskPolicy';
import { useAuth } from '../lib/useAuth';
import { canAccessFeature, isTrialActive, calculateTrialDaysRemaining } from '../lib/plans';
import { TrialBanner } from './FeatureGate';
import SubscriptionModal from './SubscriptionModal';

export default function CaseDecisionExtractorModal({ caseItem, allCases = [], onClose, onRefresh }) {
  const { profile, isMaster } = useAuth();
  const [showSubscription, setShowSubscription] = useState(false);
  const office = profile?.office;
  const isMasterOrMatriz = isMaster?.() || profile?.is_master || office?.id === '00000000-0000-0000-0000-000000000001';
  const inTrial = isTrialActive(office);
  const daysLeft = calculateTrialDaysRemaining(office?.trial_ends_at);
  const hasAiAccess = isMasterOrMatriz || canAccessFeature(office?.plan, 'ai_extract_decision', office);

  // Degustação do Agente IA: 3 análises grátis por escritório (server-side).
  const AI_TRIAL_LIMIT = 3;
  const [aiTrialUsed, setAiTrialUsed] = useState(() => Math.max(0, Number(office?.ai_decision_trial_used || 0)));
  const aiTrialRemaining = Math.max(0, AI_TRIAL_LIMIT - aiTrialUsed);
  const inAiTrial = !hasAiAccess && aiTrialRemaining > 0;
  const canUseAi = hasAiAccess || inAiTrial;

  const [text, setText] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Caso alvo (se já existe ou se foi selecionado)
  const [targetCase, setTargetCase] = useState(caseItem || null);
  const [isNewCase, setIsNewCase] = useState(false);

  // Dados para novo caso caso não exista
  const [newCaseData, setNewCaseData] = useState({
    title: '',
    process_number: '',
    court: 'TJ',
    judicial_district: '',
    court_division: '',
    legal_area: 'civel',
    status: 'em_execucao',
    client_name: '',
    opposing_party: ''
  });

  // Polo representado (autor vs reu)
  const [representedRole, setRepresentedRole] = useState('autor');

  // Dados do cliente para cadastro na aba Clientes (conversations)
  const [clientDetails, setClientDetails] = useState({
    name: '',
    birth_date: '',
    phone: '',
    document_number: '',
    person_type: 'fisica'
  });

  // Valores editáveis de condenação e honorários
  const [editableCondenacao, setEditableCondenacao] = useState('');
  const [editableHonorariosPercentual, setEditableHonorariosPercentual] = useState(20);

  // Seletores para aplicação
  const [selectedTasks, setSelectedTasks] = useState({});
  const [editedTasks, setEditedTasks] = useState({});
  const [applyPhase, setApplyPhase] = useState(true);
  const [applyDeadline, setApplyDeadline] = useState(true);
  const [clearPreviousDeadline, setClearPreviousDeadline] = useState(false);
  const [applyFees, setApplyFees] = useState(false);
  const [applyCourtDetails, setApplyCourtDetails] = useState(true);

  // Honorários contratuais do escritório (percentual | fixo | misto) — sempre opt-in
  const [applyContractualFee, setApplyContractualFee] = useState(false);
  const [contractualFeeMode, setContractualFeeMode] = useState('percentual');
  const [contractualFeePercentage, setContractualFeePercentage] = useState('30');
  const [contractualFeeFixed, setContractualFeeFixed] = useState('');
  const [contractualFeeBasis, setContractualFeeBasis] = useState('condenacao');
  const [saveMovement, setSaveMovement] = useState(true);

  // Tokens estáveis de idempotência e revisão humana de tarefas abertas
  const [operationBatchId, setOperationBatchId] = useState(null);
  const [taskUids, setTaskUids] = useState({});
  const [createdCaseId, setCreatedCaseId] = useState(null);
  const [createdConversationId, setCreatedConversationId] = useState(null);
  const [existingOpenTasks, setExistingOpenTasks] = useState([]);
  const [existingTaskActions, setExistingTaskActions] = useState({});

  const newUid = () => (typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `uid-${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const hashText = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  };

  const getDraftKey = (caseIdOrNew, rawText) => `ai_extract_draft_${caseIdOrNew || 'new'}_${hashText(String(rawText || ''))}`;

  const cleanDigits = (s) => String(s || '').replace(/\D/g, '');

  const formatBRL = (val) => {
    if (val === null || val === undefined || val === '' || isNaN(Number(val))) return 'R$ 0,00';
    return Number(val).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  };

  const formatDatePtBr = (dateStr) => {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const trimmed = dateStr.trim();
    if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(trimmed)) {
      const parts = trimmed.split('/');
      const d = parts[0].padStart(2, '0');
      const m = parts[1].padStart(2, '0');
      const y = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
      return `${d}/${m}/${y}`;
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const [year, month, day] = trimmed.split('T')[0].split('-');
      return `${day}/${month}/${year}`;
    }
    return null;
  };

  const toIsoDate = (dateStr) => {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const trimmed = dateStr.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(trimmed)) {
      const parts = trimmed.split('/');
      const d = parts[0].padStart(2, '0');
      const m = parts[1].padStart(2, '0');
      const y = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
      return `${y}-${m}-${d}`;
    }
    return null;
  };

  const handleAnalyze = async (e) => {
    e.preventDefault();
    if (!text.trim() || analyzing) return;

    setAnalyzing(true);
    setError(null);
    setAnalysis(null);

    try {
      // 1. Identificação prévia do caso antes da chamada à IA para enriquecer o contexto
      let effectiveCase = (caseItem && caseItem.id ? caseItem : null) || (targetCase && targetCase.id ? targetCase : null);

      if (!effectiveCase) {
        const cnjMatch = text.match(/\b\d{7}[-.]?\d{2}[-.]?\d{4}[-.]?\d[-.]?\d{2}[-.]?\d{4}\b/) || text.match(/\b\d{20}\b/);
        if (cnjMatch) {
          const matchDigits = cleanDigits(cnjMatch[0]);
          if (matchDigits && allCases && allCases.length > 0) {
            effectiveCase = allCases.find((c) => cleanDigits(c.process_number) === matchDigits) || null;
          }
          if (!effectiveCase && matchDigits) {
            try {
              const rawCnj = cnjMatch[0].trim();
              const { data: dbMatch } = await supabase
                .from('cases')
                .select('*')
                .or(`process_number.ilike.%${rawCnj}%,process_number.ilike.%${matchDigits}%`)
                .limit(1);
              if (dbMatch && dbMatch[0]) {
                effectiveCase = dbMatch[0];
              }
            } catch (errDb) {
              console.warn('[AI-EXTRACT] Busca pre-analise erro:', errDb);
            }
          }
        }
      }

      let linkedClient = null;
      if (effectiveCase && effectiveCase.conversation_id) {
        try {
          const { data: conv } = await supabase
            .from('conversations')
            .select('id, client_name, client_phone, birth_or_foundation_date, document_number, person_type')
            .eq('id', effectiveCase.conversation_id)
            .single();
          if (conv) linkedClient = conv;
        } catch (errConv) {
          console.warn('[AI-EXTRACT] Erro ao buscar cliente vinculado:', errConv);
        }
      }

      // Tarefas abertas do caso (somente id/título, mesmo escritório) -> anti-duplicidade no contexto da IA
      let openTasksList = [];
      let openTasksCaseId = null;
      if (effectiveCase?.id) {
        try {
          const { data: openTasks } = await supabase
            .from('tasks')
            .select('id, title, status, due_date, priority')
            .eq('case_id', effectiveCase.id)
            .in('status', ['pendente', 'em_andamento']);
          openTasksList = openTasks || [];
          openTasksCaseId = effectiveCase.id;
        } catch (_) {}
      }

      let caseContext = '';
      if (effectiveCase) {
        const isDefendingReu = effectiveCase.client_role === 'reu' || (effectiveCase.title && /executad/i.test(effectiveCase.title));
        const roleCode = isDefendingReu ? 'reu' : 'autor';
        const representedLabel = isDefendingReu ? 'RÉU / EXECUTADO (Defesa)' : 'AUTOR / EXEQUENTE';
        const clientName = linkedClient?.client_name || (effectiveCase.title ? effectiveCase.title.replace(/^.*?[—–-]\s*/, '').trim() : '');

        caseContext = [
          `PROCESSO JÁ CADASTRADO NO SISTEMA DO ESCRITÓRIO:`,
          `- Título do Caso: ${effectiveCase.title || ''}`,
          `- Número do Processo (CNJ): ${effectiveCase.process_number || ''}`,
          `- Tribunal: ${effectiveCase.court || ''}`,
          `- Vara/Órgão Julgador: ${(effectiveCase.court_division || effectiveCase.agency || '').trim()}`,
          `- Fase Atual: ${effectiveCase.procedural_step || effectiveCase.status || ''}`,
          `- Polo Representado pelo Escritório: ${representedLabel} ('${roleCode}')`,
          clientName ? `- Nome do Cliente do Escritório: ${clientName}` : '',
          `REGRA MANDATÓRIA: O escritório patrocina a parte ${representedLabel}.`,
          `- O campo 'polo_representado_sugerido' DEVE SER OBRIGATORIAMENTE '${roleCode}'.`,
          clientName ? `- O campo 'cliente_provavel' DEVE SER '${clientName}'.` : '',
          `- O 'resumo' da decisão e as 'tarefas_sugeridas' DEVEM ser redigidos ESTRITAMENTE sob a ótica da ${isDefendingReu ? 'DEFESA da parte executada/ré' : 'parte autora/exequente'}!`
        ].filter(Boolean).join('\n');
      }

      if (openTasksList.length > 0) {
        caseContext += `\n- Tarefas abertas já existentes neste caso (NÃO sugira duplicadas; se este ato tornou alguma obsoleta, cite-a em 'tarefas_obsoletas_sugeridas'):\n`
          + openTasksList.map((t) => `  · [${t.id}] ${t.title}`).join('\n');
      }

      const res = await apiJson('/api/cases/ai-extract-decision', {
        method: 'POST',
        body: JSON.stringify({
          text: text.trim(),
          caseContext,
          openTasks: openTasksList.map((t) => ({ id: t.id, title: t.title }))
        })
      });

      if (res && res.analysis) {
        const ana = res.analysis;
        setAnalysis(ana);
        if (res.trial && res.trial.active) {
          setAiTrialUsed(Number(res.trial.used) || aiTrialUsed + 1);
        }
        // Prazo exclusivo da parte contrária: não lançar no caso (desmarcado por padrão)
        setApplyDeadline(!ana?.prazo?.para_parte_contraria);

        // Se ainda não tinha encontrado effectiveCase antes do envio, busca agora com o CNJ extraído pela IA
        if (!effectiveCase) {
          const extractedCnj = ana.dados_processo?.numero_processo || '';
          const extractedDigits = cleanDigits(extractedCnj);

          if (extractedDigits && allCases && allCases.length > 0) {
            effectiveCase = allCases.find((c) => cleanDigits(c.process_number) === extractedDigits) || null;
          }

          if (!effectiveCase && extractedDigits) {
            try {
              const { data: dbCases } = await supabase
                .from('cases')
                .select('*')
                .or(`process_number.ilike.%${extractedCnj.trim()}%,process_number.ilike.%${extractedDigits}%`)
                .limit(1);
              if (dbCases && dbCases[0]) {
                effectiveCase = dbCases[0];
              }
            } catch (err) {
              console.warn('[AI-EXTRACT] Erro ao buscar processo no banco:', err);
            }
          }

          if (effectiveCase && effectiveCase.conversation_id && !linkedClient) {
            try {
              const { data: conv } = await supabase
                .from('conversations')
                .select('id, client_name, client_phone, birth_or_foundation_date, document_number, person_type')
                .eq('id', effectiveCase.conversation_id)
                .single();
              if (conv) linkedClient = conv;
            } catch {}
          }
        }

        if (effectiveCase) {
          setTargetCase(effectiveCase);
          setIsNewCase(false);
          // Pré-marca a limpeza do prazo anterior SOMENTE quando o histórico
          // prova ausência de prazo ativo (guard determinístico) ou quando o
          // prazo anterior já venceu e a única movimentação nova era da parte
          // contrária — sempre editável pelo advogado antes de aplicar.
          setClearPreviousDeadline(shouldSuggestClearDeadline({
            deadlineDate: effectiveCase?.deadline_date || null,
            prazo: ana?.prazo
          }));
        } else {
          // Processo NÃO encontrado -> Configura modo de NOVO CASO
          setTargetCase(null);
          setIsNewCase(true);
          setClearPreviousDeadline(false);
          const dp = ana.dados_processo || {};
          const suggestedTitle = dp.titulo_sugerido || (dp.cliente_provavel ? `Cumprimento de Sentença — ${dp.cliente_provavel}` : (dp.autor ? `${dp.autor} v. ${dp.reu || 'Réu'}` : 'Novo Processo Judicial'));
          setNewCaseData({
            title: suggestedTitle,
            process_number: dp.numero_processo || '',
            court: dp.tribunal || 'TJ',
            judicial_district: dp.comarca || '',
            court_division: dp.vara || dp.orgao_julgador || '',
            agency: dp.orgao_julgador || dp.vara || '',
            legal_area: dp.area_juridica || 'civel',
            case_type: dp.tipo_caso || dp.classe || '',
            status: ana.fase_sugerida === 'execucao' ? 'em_execucao' : (ana.fase_sugerida === 'recurso' ? 'em_recurso' : 'em_andamento'),
            client_name: dp.cliente_provavel || dp.autor || '',
            opposing_party: dp.reu || ''
          });
        }

        if (ana.valores?.valor_condenacao) {
          setEditableCondenacao(String(ana.valores.valor_condenacao));
        } else {
          setEditableCondenacao('');
        }
        if (ana.valores?.honorarios_percentual) {
          setEditableHonorariosPercentual(Number(ana.valores.honorarios_percentual));
        }
        // Sucumbência suspensa por JG ou vedada no JEC 1º grau não é pré-marcada
        // como honorário líquido a receber (Art. 98 §3º CPC / Art. 55 Lei 9.099).
        const feesSuspended = !!(ana.valores?.exigibilidade_suspensa_jg || ana.valores?.sucumbencia_bloqueada_jec);
        if ((ana.valores?.tem_valores || ana.valores?.honorarios_percentual) && !feesSuspended) {
          setApplyFees(true);
        } else {
          setApplyFees(false);
        }

        // Pré-carrega os honorários contratuais já configurados no caso (percentual/fixo/misto)
        const prevContractualFee = effectiveCase ? parseCaseFee(effectiveCase) : null;
        if (prevContractualFee && ['percentual', 'fixo', 'misto'].includes(prevContractualFee.fee_type)) {
          setContractualFeeMode(prevContractualFee.fee_type);
          setContractualFeePercentage(prevContractualFee.fee_percentage != null ? String(prevContractualFee.fee_percentage) : '30');
          setContractualFeeFixed(prevContractualFee.fee_fixed_value != null ? String(prevContractualFee.fee_fixed_value) : '');
          setContractualFeeBasis(prevContractualFee.fee_basis || 'condenacao');
        } else {
          setContractualFeeMode('percentual');
          setContractualFeePercentage('30');
          setContractualFeeFixed('');
          setContractualFeeBasis('condenacao');
        }
        setApplyContractualFee(false);

        const dpAll = ana.dados_processo || {};

        // DETERMINAÇÃO DEFINITIVA DO POLO:
        // Se o caso já existe no sistema, o client_role dele tem prioridade máxima!
        let initialRole = 'autor';
        if (effectiveCase && effectiveCase.client_role) {
          initialRole = effectiveCase.client_role;
        } else if (dpAll.polo_representado_sugerido) {
          initialRole = dpAll.polo_representado_sugerido;
        } else if (dpAll.cliente_provavel && dpAll.reu && dpAll.cliente_provavel.toLowerCase().includes(dpAll.reu.toLowerCase())) {
          initialRole = 'reu';
        }
        setRepresentedRole(initialRole);

        const initialParty = initialRole === 'autor' ? dpAll.autor_dados : dpAll.reu_dados;
        const initialPartyName = initialRole === 'autor' ? (dpAll.autor_dados?.nome || dpAll.autor || '') : (dpAll.reu_dados?.nome || dpAll.reu || '');
        const clientNameFinal = linkedClient?.client_name || initialParty?.nome || dpAll.cliente_provavel || initialPartyName || '';

        setClientDetails({
          name: clientNameFinal,
          birth_date: linkedClient?.birth_or_foundation_date || initialParty?.data_nascimento || '',
          phone: (linkedClient?.client_phone && !linkedClient.client_phone.startsWith('sem-tel')) ? linkedClient.client_phone : (initialParty?.telefone || ''),
          document_number: linkedClient?.document_number || initialParty?.cpf_cnpj || '',
          person_type: linkedClient?.person_type || ((initialParty?.cpf_cnpj && String(initialParty.cpf_cnpj).replace(/\D/g, '').length === 14) ? 'juridica' : 'fisica')
        });

        const initialTasks = {};
        const initialEdits = {};
        const generatedUids = {};
        const draftKey = getDraftKey(effectiveCase?.id || 'new', text);
        let storedDraft = null;
        try {
          const raw = typeof window !== 'undefined' ? window.sessionStorage.getItem(draftKey) : null;
          if (raw) storedDraft = JSON.parse(raw);
        } catch (_) {}

        const batchId = storedDraft?.operationBatchId || newUid();
        const defaultHearingDate = ana.audiencia?.data || '';
        const defaultDeadlineDate = ana.prazo?.sugestao_data_limite || '';

        (ana.tarefas_sugeridas || []).forEach((tTitle, i) => {
          // Só pré-marca tarefas vinculadas a prazo nosso ou audiência futura;
          // orientativas ("Contatar...", "Avaliar cabimento...") ficam desmarcadas por padrão
          initialTasks[i] = shouldPreselectSuggestedTask(tTitle);
          generatedUids[i] = storedDraft?.taskUids?.[i] || newUid();
          const isHearingTask = /audi[êe]ncia/i.test(String(tTitle || ''));
          let suggestedDate = '';
          let dateSource = 'Sem data definida (opcional)';
          if (isHearingTask && defaultHearingDate) {
            suggestedDate = defaultHearingDate;
            dateSource = 'Data da audiência';
          } else if (defaultDeadlineDate) {
            suggestedDate = defaultDeadlineDate;
            dateSource = 'Sugestão de prazo da decisão';
          } else if (defaultHearingDate) {
            suggestedDate = defaultHearingDate;
            dateSource = 'Data da audiência';
          }
          initialEdits[i] = {
            title: String(tTitle || ''),
            due_date: suggestedDate,
            dateSource
          };
        });
        setOperationBatchId(batchId);
        setTaskUids(generatedUids);
        setCreatedCaseId(storedDraft?.createdCaseId || null);
        setCreatedConversationId(storedDraft?.createdConversationId || null);
        setSelectedTasks(initialTasks);
        setEditedTasks(initialEdits);

        try {
          if (typeof window !== 'undefined') {
            window.sessionStorage.setItem(draftKey, JSON.stringify({
              operationBatchId: batchId,
              taskUids: generatedUids,
              createdCaseId: storedDraft?.createdCaseId || null,
              createdConversationId: storedDraft?.createdConversationId || null
            }));
          }
        } catch (_) {}

        if (effectiveCase?.id) {
          let list = openTasksList;
          if (openTasksCaseId !== effectiveCase.id) {
            const { data: openTasks } = await supabase
              .from('tasks')
              .select('id, title, status, due_date, priority')
              .eq('case_id', effectiveCase.id)
              .in('status', ['pendente', 'em_andamento']);
            list = openTasks || [];
          }
          setExistingOpenTasks(list);
          const initActions = {};
          list.forEach((t) => { initActions[t.id] = { action: 'manter', reason: '' }; });
          setExistingTaskActions(initActions);
        } else {
          setExistingOpenTasks([]);
          setExistingTaskActions({});
        }
      } else {
        setError('Não foi possível analisar o ato judicial. Verifique o texto e tente novamente.');
      }
    } catch (err) {
      if (err?.payload?.trialExhausted) {
        setAiTrialUsed(Number(err.payload.trialUsed) || AI_TRIAL_LIMIT);
      }
      setError(err.message || 'Erro ao comunicar com a inteligência artificial.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSwitchRepresentedRole = (newRole) => {
    setRepresentedRole(newRole);
    const dp = analysis?.dados_processo || {};
    const party = newRole === 'autor' ? dp.autor_dados : dp.reu_dados;
    const partyName = newRole === 'autor' ? (dp.autor_dados?.nome || dp.autor || '') : (dp.reu_dados?.nome || dp.reu || '');
    const opposing = newRole === 'autor' ? (dp.reu_dados?.nome || dp.reu || '') : (dp.autor_dados?.nome || dp.autor || '');

    const selectedName = party?.nome || partyName || clientDetails.name;
    setClientDetails((prev) => ({
      name: selectedName,
      birth_date: party?.data_nascimento || '',
      phone: party?.telefone || prev.phone,
      document_number: party?.cpf_cnpj || prev.document_number,
      person_type: (party?.cpf_cnpj && String(party.cpf_cnpj).replace(/\D/g, '').length === 14) ? 'juridica' : 'fisica'
    }));

    setNewCaseData((prev) => {
      const defaultPhaseName = analysis?.dados_processo?.classe || analysis?.dados_processo?.tipo_caso || 'Processo';
      const suggestedPhase = analysis?.fase_sugerida === 'execucao' ? 'Cumprimento de Sentença' : (analysis?.tipo_ato && !/peti[cç][aã]o/i.test(analysis.tipo_ato) ? analysis.tipo_ato : defaultPhaseName);
      return {
        ...prev,
        client_name: selectedName,
        opposing_party: opposing,
        title: selectedName ? `${suggestedPhase} — ${selectedName}` : prev.title
      };
    });
  };

  const handleApply = async () => {
    if (!analysis || applying) return;
    setApplying(true);
    setError(null);

    try {
      let activeCaseId = targetCase?.id;
      let activeCaseTitle = targetCase?.title || newCaseData.title;

      let deadlineDate = null;
      let deadlineType = null;
      if (applyDeadline && !analysis?.prazo?.para_parte_contraria) {
        const resolvedDeadline = resolveDecisionDeadline(analysis);
        deadlineType = resolvedDeadline.deadlineType;
        deadlineDate = resolvedDeadline.deadlineDate;
      }

      // 1. Sincronização / Cadastro com a Aba Clientes (tabela conversations)
      const draftKey = getDraftKey(targetCase?.id || 'new', text);
      const batchToken = operationBatchId || newUid();
      const partialErrors = [];

      // Escritório da sessão: nunca cair silenciosamente na matriz — aborta
      // com erro claro se o office_id não estiver carregado.
      const sessionOfficeId = office?.id || profile?.office_id || null;
      if (!sessionOfficeId) {
        setError('Escritório da sessão não identificado; recarregue a página e tente novamente.');
        setApplying(false);
        return;
      }

      const persistDraftProgress = (extra = {}) => {
        try {
          if (typeof window !== 'undefined') {
            const prev = JSON.parse(window.sessionStorage.getItem(draftKey) || '{}');
            window.sessionStorage.setItem(draftKey, JSON.stringify({
              ...prev,
              operationBatchId: batchToken,
              taskUids,
              ...extra
            }));
          }
        } catch (_) {}
      };

      // Se houver conversa já vinculada/criada em tentativa anterior, reutiliza
      let conversationId = targetCase?.conversation_id || createdConversationId || null;
      const clientNameTrimmed = (clientDetails.name || '').trim();

      if (clientNameTrimmed) {
        let cleanPhone = clientDetails.phone ? clientDetails.phone.replace(/\D/g, '') : '';
        if (cleanPhone.startsWith('55') && (cleanPhone.length === 12 || cleanPhone.length === 13)) {
          cleanPhone = cleanPhone.slice(2);
        }
        if (cleanPhone.length === 10 && ['6', '7', '8', '9'].includes(cleanPhone[2])) {
          cleanPhone = cleanPhone.slice(0, 2) + '9' + cleanPhone.slice(2);
        }
        const canonicalPhone = cleanPhone.length >= 10 ? (cleanPhone.length === 11 ? `55${cleanPhone}` : cleanPhone) : null;
        const cleanDoc = clientDetails.document_number ? clientDetails.document_number.replace(/\D/g, '') : null;
        const tenantOfficeId = sessionOfficeId;

        let existingClient = null;
        try {
          if (cleanDoc) {
            const { data: byDoc } = await supabase
              .from('conversations')
              .select('id, client_name, client_phone, birth_or_foundation_date, document_number')
              .eq('office_id', tenantOfficeId)
              .eq('document_number', cleanDoc)
              .limit(1);
            if (byDoc && byDoc[0]) existingClient = byDoc[0];
          }
          if (!existingClient && canonicalPhone) {
            const { data: byPhone } = await supabase
              .from('conversations')
              .select('id, client_name, client_phone, birth_or_foundation_date, document_number')
              .eq('office_id', tenantOfficeId)
              .eq('client_phone', canonicalPhone)
              .limit(1);
            if (byPhone && byPhone[0]) existingClient = byPhone[0];
          }
          if (!existingClient) {
            const { data: byName } = await supabase
              .from('conversations')
              .select('id, client_name, client_phone, birth_or_foundation_date, document_number')
              .eq('office_id', tenantOfficeId)
              .ilike('client_name', clientNameTrimmed)
              .limit(1);
            if (byName && byName[0]) existingClient = byName[0];
          }
        } catch (errCheck) {
          console.warn('[AI-EXTRACT] Erro ao buscar cliente existente:', errCheck);
        }

        if (existingClient) {
          conversationId = existingClient.id;
          const updates = {};
          if (!existingClient.birth_or_foundation_date && clientDetails.birth_date) {
            updates.birth_or_foundation_date = clientDetails.birth_date;
          }
          if ((!existingClient.client_phone || existingClient.client_phone.startsWith('sem-tel')) && canonicalPhone) {
            updates.client_phone = canonicalPhone;
          }
          if (!existingClient.document_number && cleanDoc) {
            updates.document_number = cleanDoc;
          }
          if (Object.keys(updates).length > 0) {
            try {
              await supabase.from('conversations').update(updates).eq('id', existingClient.id);
            } catch (e) {
              console.warn('[AI-EXTRACT] Erro ao atualizar cliente existente:', e);
            }
          }
        } else {
          try {
            const fallbackPhone = canonicalPhone || `sem-tel-${Date.now().toString(36)}`;
            const dp = analysis.dados_processo || {};
            const newClientPayload = {
              client_name: clientNameTrimmed,
              client_phone: fallbackPhone,
              birth_or_foundation_date: clientDetails.birth_date || null,
              document_number: cleanDoc,
              person_type: clientDetails.person_type || (cleanDoc && cleanDoc.length === 14 ? 'juridica' : 'fisica'),
              office_id: tenantOfficeId,
              status: 'open',
              client_status: 'lead',
              unread: false,
              municipality: (newCaseData.judicial_district || dp.comarca || dp.cidade || '').trim() || null,
              state: office?.address_state || 'BA',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString()
            };

            const { data: createdClient, error: errCreateClient } = await supabase
              .from('conversations')
              .insert([newClientPayload])
              .select()
              .single();

            if (!errCreateClient && createdClient) {
              conversationId = createdClient.id;
              setCreatedConversationId(createdClient.id);
              persistDraftProgress({ createdConversationId: createdClient.id });
            } else {
              console.warn('[AI-EXTRACT] Erro ao cadastrar cliente em conversations:', errCreateClient);
            }
          } catch (errClient) {
            console.warn('[AI-EXTRACT] Exceção ao cadastrar cliente:', errClient);
          }
        }
      }

      // Se for NOVO CASO
      if (isNewCase) {
        if (!newCaseData.title.trim()) {
          setError('O título do novo caso é obrigatório.');
          setApplying(false);
          return;
        }

        const dp = analysis.dados_processo || {};
        const processNumberTrimmed = newCaseData.process_number ? newCaseData.process_number.trim() : null;

        if (createdCaseId) {
          activeCaseId = createdCaseId;
          activeCaseTitle = newCaseData.title.trim();
        } else {
          const todayFormatted = new Date().toLocaleDateString('pt-BR');
          const eventDate = formatDatePtBr(analysis.data_ato) || todayFormatted;
          const atoLabel = analysis.tipo_ato || 'Movimentação';
          let newNotes = analysis.resumo ? `[${eventDate} - ${atoLabel}]: ${analysis.resumo.trim()}` : '';

          // Guard determinístico: JEC 1º grau nunca grava sucumbência, mesmo que o
          // operador digite um percentual manualmente no modal (Art. 55, Lei 9.099/95).
          const jecBlocked = !!analysis.valores?.sucumbencia_bloqueada_jec;
          const valCond = applyFees && editableCondenacao ? Number(editableCondenacao) : null;
          const pct = applyFees && !jecBlocked && editableHonorariosPercentual ? Number(editableHonorariosPercentual) : null;
          const succumbencyValue = valCond && pct ? Number(((valCond * pct) / 100).toFixed(2)) : null;
          let feeManagement = applyFees && (valCond || pct)
            ? buildSuccumbencyFeeManagement(null, {
              percentage: pct,
              awarded_value: valCond,
              basis: 'condenacao',
              value: succumbencyValue,
              source: 'ai_extract',
              contractual_configured: false
            })
            : null;

          // Honorários contratuais do escritório (opt-in): serializa na tag [HONORARIOS:] das notas
          if (applyContractualFee) {
            const feePct = Number(contractualFeePercentage) || 30;
            const feeFixed = contractualFeeFixed !== '' ? Number(contractualFeeFixed) : null;
            const feeAwarded = editableCondenacao !== '' ? Number(editableCondenacao) : null;
            newNotes = serializeFeeIntoNotes(newNotes, {
              fee_type: contractualFeeMode,
              fee_percentage: feePct,
              fee_basis: contractualFeeBasis,
              fee_fixed_value: feeFixed,
              awarded_value: feeAwarded,
              case_value: null,
              fee_paid: false,
              fee_final_value: calculateFeeAmount({
                fee_type: contractualFeeMode,
                fee_percentage: feePct,
                fee_basis: contractualFeeBasis,
                awarded_value: feeAwarded,
                fee_fixed_value: feeFixed,
                case_value: null
              })
            });
            feeManagement = mergeFeeManagementConfig(feeManagement || {}, { version: 1, contractual_configured: true });
          }

          const courtDivisionName = (newCaseData.court_division || dp.vara || dp.orgao_julgador || '').trim() || null;
          const agencyName = (newCaseData.agency || dp.orgao_julgador || courtDivisionName || '').trim() || null;
          const municipalityName = (newCaseData.judicial_district || dp.comarca || dp.cidade || '').trim() || null;
          const caseTypeName = (newCaseData.case_type || dp.tipo_caso || dp.classe || '').trim() || null;

          const newCasePayload = {
            conversation_id: conversationId,
            office_id: sessionOfficeId,
            title: newCaseData.title.trim(),
            process_number: processNumberTrimmed,
            court: newCaseData.court || dp.tribunal || 'TJ',
            judicial_district: newCaseData.judicial_district ? newCaseData.judicial_district.trim() : municipalityName,
            court_division: courtDivisionName,
            legal_area: newCaseData.legal_area || dp.area_juridica || 'civel',
            case_type: caseTypeName,
            status: newCaseData.status || (analysis.fase_sugerida === 'execucao' ? 'em_execucao' : 'em_andamento'),
            procedural_step: analysis.fase_sugerida || 'execucao',
            priority: 'alta',
            notes: newNotes,
            deadline_date: deadlineDate,
            deadline_type: deadlineType,
            agency: agencyName,
            client_role: representedRole,
            municipality: municipalityName,
            idempotency_key: batchToken,
            ...(feeManagement ? { fee_management: feeManagement } : {})
          };

          const createdCase = await apiJson('/api/cases', {
            method: 'POST',
            body: JSON.stringify(newCasePayload)
          });

          activeCaseId = createdCase.id;
          activeCaseTitle = createdCase.title;

          setCreatedCaseId(activeCaseId);
          persistDraftProgress({ createdCaseId: activeCaseId });
        }

        // Cria vínculo no case_processes de forma idempotente se houver número de processo
        if (processNumberTrimmed && activeCaseId) {
          const normalizedCnj = cleanDigits(processNumberTrimmed) || processNumberTrimmed.toLowerCase();
          const { data: existingProc, error: findProcErr } = await supabase
            .from('case_processes')
            .select('id')
            .eq('case_id', activeCaseId)
            .eq('process_number_normalized', normalizedCnj)
            .maybeSingle();
          if (findProcErr) {
            partialErrors.push(`Consulta de processo (${processNumberTrimmed}): ${findProcErr.message}`);
          } else if (!existingProc) {
            const { error: procErr } = await supabase.from('case_processes').insert([{
              case_id: activeCaseId,
              ...(office?.id ? { office_id: office.id } : {}),
              process_number: processNumberTrimmed,
              process_number_normalized: normalizedCnj,
              court_name: newCaseData.court || dp.tribunal || 'TJ',
              court_unit: (newCaseData.court_division || dp.vara || dp.orgao_julgador || '').trim() || null,
              client_role: representedRole,
              is_primary: true,
              monitoring_status: 'ativo'
            }]);
            if (procErr) {
              partialErrors.push(`Vínculo do processo (${processNumberTrimmed}): ${procErr.message}`);
            }
          }
        }
      } else {
        // CASO EXISTENTE: Atualiza
        const updates = {};
        if (applyPhase && analysis.fase_sugerida) {
          updates.procedural_step = analysis.fase_sugerida;
          if (analysis.fase_sugerida === 'execucao') {
            updates.status = 'em_execucao';
          } else if (analysis.fase_sugerida === 'recurso') {
            updates.status = 'em_recurso';
          }
        }
        if (applyDeadline) {
          if (deadlineType) {
            updates.deadline_type = deadlineType;
          }
          if (deadlineDate) {
            updates.deadline_date = deadlineDate;
          }
        }
        // Limpeza explícita do prazo anterior (confirmação humana no modal):
        // só quando não há novo prazo resolvido — nunca apaga silenciosamente.
        if (clearPreviousDeadline && !deadlineDate && targetCase?.deadline_date) {
          updates.deadline_date = null;
          updates.deadline_type = null;
        }

        // Atualiza campo Notas com resumo sucinto da análise do ato judicial
        let currentNotes = (targetCase?.notes || '').trim();
        // Se a nota contiver apenas o placeholder legado do sistema antigo, limpa para dar lugar ao resumo real
        if (/^Importado do Sistema JNC/i.test(currentNotes)) {
          currentNotes = '';
        }
        currentNotes = currentNotes.replace(/Cadastrado automaticamente via IA através de ato judicial \([^)]+\)\.?\s*\n*(Resumo:\s*)?/gi, '').trim();
        if (analysis.resumo) {
          const todayFormatted = new Date().toLocaleDateString('pt-BR');
          const eventDate = formatDatePtBr(analysis.data_ato) || todayFormatted;
          const atoLabel = analysis.tipo_ato || 'Movimentação';
          const summaryNote = `[${eventDate} - ${atoLabel}]: ${analysis.resumo.trim()}`;
          if (!currentNotes.includes(summaryNote)) {
            currentNotes = currentNotes ? `${currentNotes}\n\n${summaryNote}` : summaryNote;
          }
        }

        if (applyFees && (editableCondenacao || editableHonorariosPercentual)) {
          const jecBlocked = !!analysis.valores?.sucumbencia_bloqueada_jec;
          const valCond = editableCondenacao ? Number(editableCondenacao) : null;
          const pct = !jecBlocked && editableHonorariosPercentual ? Number(editableHonorariosPercentual) : null;
          const finalEst = valCond && pct ? Number(((valCond * pct) / 100).toFixed(2)) : null;
          const hasLegacyFeeTag = typeof targetCase?.notes === 'string' && targetCase.notes.includes('[HONORARIOS:');
          updates.fee_management = buildSuccumbencyFeeManagement(targetCase?.fee_management, {
            percentage: pct,
            awarded_value: valCond,
            basis: 'condenacao',
            value: finalEst,
            source: 'ai_extract',
            contractual_configured: true
          });
          if (valCond != null && hasLegacyFeeTag) {
            currentNotes = serializeAwardedValueIntoNotes(currentNotes, valCond);
          }
        }

        // Honorários contratuais do escritório (opt-in): serializa na tag [HONORARIOS:]
        // preservando metadados de recebimento (serializeFeeIntoNotes + guard no PATCH)
        if (applyContractualFee) {
          const prevFee = parseCaseFee(targetCase) || {};
          const feePct = Number(contractualFeePercentage) || 30;
          const feeFixed = contractualFeeFixed !== '' ? Number(contractualFeeFixed) : null;
          const feeAwarded = editableCondenacao !== '' ? Number(editableCondenacao) : (prevFee.awarded_value ?? null);
          const feeCaseValue = targetCase?.case_value ?? null;
          currentNotes = serializeFeeIntoNotes(currentNotes, {
            ...prevFee,
            fee_type: contractualFeeMode,
            fee_percentage: feePct,
            fee_basis: contractualFeeBasis,
            fee_fixed_value: feeFixed,
            awarded_value: feeAwarded,
            case_value: feeCaseValue,
            fee_paid: prevFee.fee_paid ?? false,
            fee_final_value: calculateFeeAmount({
              fee_type: contractualFeeMode,
              fee_percentage: feePct,
              fee_basis: contractualFeeBasis,
              awarded_value: feeAwarded,
              fee_fixed_value: feeFixed,
              case_value: feeCaseValue
            })
          });
          updates.fee_management = mergeFeeManagementConfig(updates.fee_management || targetCase?.fee_management, { version: 1, contractual_configured: true });
        }

        if (currentNotes !== (targetCase?.notes || '').trim()) {
          updates.notes = currentNotes;
        }

        // Completa comarca, vara, tribunal, órgão, tipo de caso e papel do cliente se identificados e em branco no caso existente
        if (applyCourtDetails && analysis.dados_processo) {
          const dp = analysis.dados_processo;
          if (dp.comarca && (!targetCase?.judicial_district || targetCase?.judicial_district.trim() === '')) {
            updates.judicial_district = dp.comarca.trim();
          }
          if ((dp.cidade || dp.comarca) && (!targetCase?.municipality || targetCase?.municipality.trim() === '')) {
            updates.municipality = (dp.cidade || dp.comarca).trim();
          }
          const varaIdentificada = (dp.vara || dp.orgao_julgador || '').trim();
          if (varaIdentificada && (!targetCase?.court_division || targetCase?.court_division.trim() === '')) {
            updates.court_division = varaIdentificada;
          }
          if (dp.tribunal && (!targetCase?.court || targetCase?.court === 'TJ')) {
            updates.court = dp.tribunal.trim();
          }
          const orgaoIdentificado = (dp.orgao_julgador || dp.vara || targetCase?.court_division || '').trim();
          if (orgaoIdentificado && (!targetCase?.agency || targetCase?.agency.trim() === '')) {
            updates.agency = orgaoIdentificado;
          }
          const tipoCasoIdentificado = (dp.tipo_caso || dp.classe || '').trim();
          if (tipoCasoIdentificado && (!targetCase?.case_type || targetCase?.case_type.trim() === '' || targetCase?.case_type === 'audiencia' || targetCase?.case_type === 'outro')) {
            updates.case_type = tipoCasoIdentificado;
          }
          if (dp.titulo_sugerido && (
            !targetCase?.title ||
            targetCase?.title.toLowerCase().startsWith('conciliação') ||
            targetCase?.title.toLowerCase().startsWith('audiência de conciliação')
          )) {
            updates.title = dp.titulo_sugerido.trim();
          }
          if (conversationId && !targetCase?.conversation_id) {
            updates.conversation_id = conversationId;
          }
          if (representedRole && (!targetCase?.client_role || targetCase.client_role !== representedRole)) {
            updates.client_role = representedRole;
          }
        }

        if (Object.keys(updates).length > 0) {
          await apiJson(`/api/cases?id=${activeCaseId}`, {
            method: 'PATCH',
            body: JSON.stringify(updates)
          });
        }
      }

      // Valida justificativas antes de iniciar gravações
      for (const t of existingOpenTasks) {
        const cfg = existingTaskActions[t.id];
        if (cfg?.action === 'cancelar' && !(cfg.reason || '').trim()) {
          throw new Error(`Informe a justificativa para cancelar a tarefa "${t.title}".`);
        }
      }

      // Aplica decisões humanas sobre tarefas abertas anteriores (sem baixa automática)
      for (const t of existingOpenTasks) {
        const cfg = existingTaskActions[t.id];
        if (!cfg || cfg.action === 'manter') continue;
        const patch = cfg.action === 'concluir'
          ? { status: 'concluida', done: true, updated_at: new Date().toISOString() }
          : { status: 'cancelada', done: false, cancellation_reason: cfg.reason.trim(), updated_at: new Date().toISOString() };
        const { error: revErr } = await supabase.from('tasks').update(patch).eq('id', t.id);
        if (revErr) {
          partialErrors.push(`Revisão da tarefa "${t.title}": ${revErr.message}`);
        }
      }

      // Salva no histórico de movimentações se selecionado (com idempotência garantida pelo banco)
      if (saveMovement && activeCaseId) {
        try {
          let { data: procs } = await supabase.from('case_processes').select('id').eq('case_id', activeCaseId).limit(1);
          let caseProcessId = procs && procs[0] ? procs[0].id : null;

          if (!caseProcessId) {
            const cnj = (isNewCase ? newCaseData.process_number : targetCase?.process_number || '').trim();
            if (cnj) {
              const normalizedCnj = cleanDigits(cnj) || cnj.toLowerCase();
              const { data: newProc, error: newProcErr } = await supabase.from('case_processes').insert([{
                case_id: activeCaseId,
                ...(office?.id ? { office_id: office.id } : {}),
                process_number: cnj,
                process_number_normalized: normalizedCnj,
                court_name: targetCase?.court || newCaseData.court || 'TJ',
                is_primary: true
              }]).select().single();
              if (newProcErr) {
                partialErrors.push(`Vínculo do processo (${cnj}): ${newProcErr.message}`);
              } else if (newProc) {
                caseProcessId = newProc.id;
              }
            }
          }

          if (caseProcessId) {
            const atoLabel = analysis.tipo_ato || 'Movimentação';
            const movementText = `[IA] ${atoLabel}: ${analysis.resumo || text.slice(0, 300)}`;
            const movementDate = toIsoDate(analysis.data_ato) || analysis.audiencia?.data || new Date().toISOString().slice(0, 10);
            const { error: movErr } = await supabase.from('process_movements').insert([{
              case_process_id: caseProcessId,
              movement_date: movementDate,
              movement_text: movementText,
              movement_text_normalized: movementText.toLowerCase(),
              source: 'IA - Extração de Decisão',
              detected_at: new Date().toISOString(),
              review_status: 'nova',
              idempotency_key: batchToken
            }]);
            if (movErr) {
              const isDup = movErr.code === '23505' || String(movErr.message || '').includes('uq_process_movements_process_idempotency');
              if (isDup) {
                const { data: existingMov } = await supabase
                  .from('process_movements')
                  .select('id')
                  .eq('case_process_id', caseProcessId)
                  .eq('idempotency_key', batchToken)
                  .maybeSingle();
                if (!existingMov) partialErrors.push(`Movimentação: ${movErr.message}`);
              } else {
                partialErrors.push(`Movimentação: ${movErr.message}`);
              }
            }
          }
        } catch (e) {
          partialErrors.push(`Movimentação: ${e.message}`);
        }
      }

      // Cria tarefas sugeridas selecionadas com idempotência por client_task_uid e título/data individuais
      const selectedEntries = (analysis.tarefas_sugeridas || [])
        .map((taskTitle, idx) => {
          const edited = editedTasks[idx] || {};
          return {
            taskTitle: (edited.title ?? taskTitle ?? '').trim(),
            dueDate: edited.due_date || null,
            uid: taskUids[idx] || `${batchToken}-${idx}`
          };
        })
        .filter((entry, idx) => selectedTasks[idx] && entry.taskTitle);

      for (const { taskTitle, dueDate, uid } of selectedEntries) {
        const { error: taskErr } = await supabase.from('tasks').insert([{
          title: taskTitle,
          description: `Gerada automaticamente via IA para o caso "${activeCaseTitle}"`,
          case_id: activeCaseId,
          ...(office?.id ? { office_id: office.id } : {}),
          priority: 'alta',
          due_date: dueDate,
          status: 'pendente',
          done: false,
          idempotency_key: uid
        }]);
        if (taskErr) {
          const isDup = taskErr.code === '23505' || String(taskErr.message || '').includes('uq_tasks_office_idempotency');
          if (isDup) {
            const { data: existingTask } = await supabase
              .from('tasks')
              .select('id')
              .eq('idempotency_key', uid)
              .maybeSingle();
            if (!existingTask) partialErrors.push(`Tarefa "${taskTitle}": ${taskErr.message}`);
          } else {
            partialErrors.push(`Tarefa "${taskTitle}": ${taskErr.message}`);
          }
        }
      }

      if (partialErrors.length > 0) {
        setError(`Alterações parciais aplicadas, mas ocorreram falhas (clique em Aplicar novamente para tentar só o que faltou): ${partialErrors.join(' | ')}`);
        return;
      }

      try {
        if (typeof window !== 'undefined') {
          window.sessionStorage.removeItem(getDraftKey(targetCase?.id || 'new', text));
        }
      } catch (_) {}

      setSuccessMsg(
        isNewCase
          ? `Novo caso "${activeCaseTitle}" e cliente "${clientDetails.name || 'Cliente'}" cadastrados na aba Clientes com sucesso!`
          : `Ato processual analisado e aplicado ao caso "${activeCaseTitle}"!`
      );

      setTimeout(() => {
        if (onRefresh) onRefresh();
        onClose();
      }, 1500);
    } catch (err) {
      setError(err.message || 'Erro ao aplicar alterações ao caso.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 md:p-6 overflow-y-auto">
      <div className="bg-[#1B1D1E] rounded-2xl shadow-2xl border border-gray-800 w-full max-w-3xl overflow-hidden my-auto text-white animate-fadeIn">
        {/* Header */}
        <div className="bg-[#1B1D1E] text-white p-5 flex items-center justify-between border-b border-white/[0.08]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl nc-badge nc-badge-neutral flex items-center justify-center shadow-inner">
              <NavIcon name="bot" size={20} />
            </div>
            <div>
              <h3 className="font-bold text-lg leading-tight">Agente IA de Decisões e Despachos</h3>
              <p className="text-xs text-gray-400 mt-0.5">
                {targetCase
                  ? `Caso: ${(targetCase.title && String(targetCase.title).trim()) || targetCase.process_number || targetCase.client_name || 'processo identificado'}${targetCase.title ? ` (${targetCase.process_number || 'Sem CNJ'})` : ''}`
                  : 'Análise automática de ato judicial (identifica ou cadastra novos casos)'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white text-xl p-1 rounded-lg hover:bg-white/10 transition">
            <NavIcon name="x" size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {inTrial && !isMasterOrMatriz && profile?.role !== 'estagiario' && (
            <div className="-mx-2 mb-2">
              <TrialBanner
                requiredPlan="Enterprise"
                daysLeft={daysLeft}
                onUpgrade={() => setShowSubscription(true)}
              />
            </div>
          )}

          {inAiTrial && (
            <div className="flex items-start sm:items-center gap-2 rounded-lg border px-3 py-2 text-xs nc-notice-amber" data-testid="ai-trial-notice">
              <NavIcon name="sparkles" size={14} className="shrink-0 mt-0.5 sm:mt-0" />
              <span className="leading-snug">
                Degustação gratuita: <strong>{aiTrialRemaining} de {AI_TRIAL_LIMIT} análises restantes</strong> • Uso ilimitado no Plano Enterprise
              </span>
            </div>
          )}

          {!canUseAi ? (
            <div className="p-8 bg-[#1B1D1E] border-2 border-amber-500/70 rounded-2xl text-center space-y-4 shadow-xl">
              <div className="w-14 h-14 mx-auto rounded-2xl nc-badge nc-badge-amber flex items-center justify-center text-3xl">
                <NavIcon name="crown" size={28} />
              </div>
              <h4 className="text-white font-black text-lg">Agente de IA Exclusivo do Plano Enterprise</h4>
              <p className="text-gray-300 text-xs sm:text-sm max-w-md mx-auto leading-relaxed">
                {aiTrialUsed >= AI_TRIAL_LIMIT
                  ? <>Você utilizou suas <strong>3 análises gratuitas</strong> do Agente IA. Faça upgrade para o <strong>Plano Enterprise</strong> e continue extraindo decisões, audiências e sentenças sem limites.</>
                  : <>A extração inteligente de decisões, audiências e sentenças com IA faz parte do <strong>Plano Enterprise</strong>.</>}
              </p>
              {profile?.role === 'estagiario' ? (
                <p className="text-xs text-gray-400">
                  Entre em contato com o administrador ou advogado do escritório para solicitar a liberação deste recurso.
                </p>
              ) : (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setShowSubscription(true)}
                    className="px-6 py-2.5 bg-gradient-to-r from-amber-400 via-amber-500 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 font-black rounded-xl text-xs sm:text-sm shadow-lg shadow-amber-500/30 transition transform hover:scale-105 active:scale-95"
                  >
                    <span className="inline-flex items-center gap-1.5"><NavIcon name="rocket" size={15} /> Solicitar Upgrade para Enterprise</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs font-medium">
                  <span className="inline-flex items-center gap-1.5"><NavIcon name="warning" size={14} /> {error}</span>
                </div>
              )}

              {successMsg && (
                <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-green-700 text-xs font-bold flex items-center gap-2">
                  <NavIcon name="check" size={13} /> {successMsg}
                </div>
              )}

          {/* Form de entrada */}
          {!analysis && (
            <form onSubmit={handleAnalyze} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1.5 flex items-center justify-between">
                  <span>Cole aqui o texto da decisão, despacho, certidão ou ata do Projudi / PJe:</span>
                  <span className="text-[11px] font-normal text-gray-500">A IA identificará o processo e suas decisões</span>
                </label>
                <textarea
                  required
                  rows={8}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Cole aqui o texto completo copiado do Projudi ou PJe (com número de processo, partes, decisão, etc)..."
                  className="w-full p-3 border border-[#2A2D2F] rounded-xl text-sm focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 font-mono text-gray-100 bg-[#181A1B]/50"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 border border-[#2A2D2F] rounded-lg text-xs font-semibold text-gray-300 hover:bg-[#2A2D2F]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={analyzing || !text.trim()}
                  className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {analyzing ? (
                    <>
                      <span className="animate-spin text-sm">⏳</span> Analisando juridicamente...
                    </>
                  ) : (
                    <>
                      <NavIcon name="bot" size={14} /> Analisar com Inteligência Artificial
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Resultado da Análise */}
          {analysis && (
            <div className="space-y-4 animate-fadeIn">
              {/* CARD DE IDENTIFICAÇÃO OU NOVO CADASTRO */}
              {isNewCase ? (
                <div className="p-4 bg-[#181A1B] border border-amber-800/50 rounded-xl space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="px-2.5 py-1 rounded nc-badge nc-badge-amber font-bold text-xs flex items-center gap-1.5">
                      <NavIcon name="sparkles" size={14} /> Novo Processo Identificado (Não Cadastrado)
                    </span>
                    <span className="text-xs text-amber-300 font-semibold">
                      O sistema criará este caso automaticamente no banco
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs pt-1">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-gray-300 mb-1">Título do Novo Caso:</label>
                      <input
                        type="text"
                        value={newCaseData.title}
                        onChange={(e) => setNewCaseData({ ...newCaseData, title: e.target.value })}
                        className="w-full p-2 border border-amber-300 rounded-lg bg-[#1B1D1E] text-xs font-semibold text-white"
                        placeholder="Ex: Cumprimento de Sentença — Beatriz Soares Andrade"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-gray-300 mb-1">Número CNJ:</label>
                      <input
                        type="text"
                        value={newCaseData.process_number}
                        onChange={(e) => setNewCaseData({ ...newCaseData, process_number: e.target.value })}
                        className="w-full p-2 border border-amber-300 rounded-lg bg-[#1B1D1E] text-xs font-mono text-white"
                        placeholder="0001620-89.2025.8.05.0120"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-gray-300 mb-1">Tribunal:</label>
                      <input
                        type="text"
                        value={newCaseData.court}
                        onChange={(e) => setNewCaseData({ ...newCaseData, court: e.target.value })}
                        className="w-full p-2 border border-[#2A2D2F] rounded-lg bg-[#1B1D1E] text-xs text-white"
                        placeholder="Ex: TJ, TRT"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-gray-300 mb-1">Comarca:</label>
                      <input
                        type="text"
                        value={newCaseData.judicial_district}
                        onChange={(e) => setNewCaseData({ ...newCaseData, judicial_district: e.target.value })}
                        className="w-full p-2 border border-[#2A2D2F] rounded-lg bg-[#1B1D1E] text-xs text-white"
                        placeholder="Ex: Itamaraju"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-gray-300 mb-1">Vara / Juízo:</label>
                      <input
                        type="text"
                        value={newCaseData.court_division}
                        onChange={(e) => setNewCaseData({ ...newCaseData, court_division: e.target.value })}
                        className="w-full p-2 border border-[#2A2D2F] rounded-lg bg-[#1B1D1E] text-xs text-white"
                        placeholder="Ex: Vara do Sistema dos Juizados"
                      />
                    </div>
                  </div>

                  {allCases && allCases.length > 0 && (
                    <div className="pt-1 flex items-center gap-2 text-[11px] text-gray-400">
                      <span>Ou vincular a um caso existente:</span>
                      <select
                        className="p-1 border border-[#2A2D2F] rounded bg-[#1B1D1E] text-gray-100 text-[11px]"
                        onChange={(e) => {
                          const c = allCases.find((x) => String(x.id) === e.target.value);
                          if (c) {
                            setTargetCase(c);
                            setIsNewCase(false);
                          }
                        }}
                        defaultValue=""
                      >
                        <option value="" disabled>Selecione um caso existente...</option>
                        {allCases.map((c) => (
                          <option key={c.id} value={c.id}>{c.title} ({c.process_number || 'Sem CNJ'})</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3.5 bg-emerald-950/30 border border-emerald-500/40 rounded-xl space-y-2 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-bold text-[11px]">
                        <NavIcon name="check" size={13} className="inline" /> Processo Existente Localizado
                      </span>
                      <span className="font-bold text-white">
                        {targetCase?.title || 'Caso do Sistema'}
                      </span>
                      {targetCase?.process_number && (
                        <span className="text-gray-400 font-mono text-[11px]">({targetCase.process_number})</span>
                      )}
                    </div>
                    <span className="text-[11px] text-emerald-400 font-semibold">
                      Fase atual: {targetCase?.procedural_step || 'Em andamento'}
                    </span>
                  </div>

                  {/* Informações Processuais Identificadas pela IA */}
                  {(analysis.dados_processo?.comarca || analysis.dados_processo?.vara || analysis.dados_processo?.orgao_julgador || analysis.dados_processo?.relator) && (
                    <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap items-center gap-2 text-[11px] text-emerald-300">
                      {analysis.dados_processo.comarca && (
                        <span className="bg-emerald-900/40 px-2 py-0.5 rounded font-medium border border-emerald-700/30">
                          <NavIcon name="pin" size={13} className="inline" /> Comarca: <strong className="text-white">{analysis.dados_processo.comarca}</strong>
                        </span>
                      )}
                      {analysis.dados_processo.vara && (
                        <span className="bg-emerald-900/40 px-2 py-0.5 rounded font-medium border border-emerald-700/30">
                          <NavIcon name="scale" size={13} className="inline" /> Vara: <strong className="text-white">{analysis.dados_processo.vara}</strong>
                        </span>
                      )}
                      {analysis.dados_processo.tribunal && (
                        <span className="bg-emerald-900/40 px-2 py-0.5 rounded font-medium border border-emerald-700/30">
                          <NavIcon name="landmark" size={13} className="inline" /> Tribunal: <strong className="text-white">{analysis.dados_processo.tribunal}</strong>
                        </span>
                      )}
                      {analysis.dados_processo.orgao_julgador && (
                        <span className="bg-emerald-900/40 px-2 py-0.5 rounded font-medium border border-emerald-700/30">
                          <NavIcon name="files" size={13} className="inline" /> Órgão: <strong className="text-white">{analysis.dados_processo.orgao_julgador}</strong>
                        </span>
                      )}
                      {analysis.dados_processo.relator && (
                        <span className="bg-emerald-900/40 px-2 py-0.5 rounded font-medium border border-emerald-700/30">
                          <NavIcon name="user" size={13} className="inline" /> Relator(a): <strong className="text-white">{analysis.dados_processo.relator}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* CARD DE SELEÇÃO DE POLO / REPRESENTAÇÃO & CADASTRO DO CLIENTE (ABA CLIENTES) */}
              <div className="p-4 bg-[#1E2022] border border-white/[0.10] rounded-xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="flex items-center gap-2">
                    <NavIcon name="scale" size={16} className="text-yellow-400" />
                    <div>
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                        {isNewCase ? 'Quem o seu escritório está representando?' : 'Parte Representada pelo Escritório no Caso'}
                      </h4>
                      <p className="text-[11px] text-gray-400">
                        {isNewCase ? (
                          <>Selecione para cadastrar ou vincular o cliente na <strong className="text-yellow-400">Aba Clientes</strong>.</>
                        ) : (
                          <>Representação definida no caso: <strong className="text-emerald-400">{representedRole === 'reu' ? 'Polo Passivo (Réu / Executado - Defesa)' : 'Polo Ativo (Autor / Exequente)'}</strong>. Você pode alternar se necessário.</>
                        )}
                      </p>
                    </div>
                  </div>
                  <span className="nc-badge nc-badge-amber text-[10px] px-2 py-0.5 font-bold self-start sm:self-auto">
                    Aba Clientes
                  </span>
                </div>

                {/* Seleção do Polo */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {/* Polo Ativo */}
                  <div
                    onClick={() => handleSwitchRepresentedRole('autor')}
                    className={`p-3 rounded-xl border cursor-pointer transition flex items-start gap-3 ${
                      representedRole === 'autor'
                        ? 'bg-yellow-500/10 border-yellow-500 text-white ring-1 ring-yellow-500/40 shadow-sm'
                        : 'bg-[#181A1B] border-gray-800 hover:border-gray-700 text-gray-300'
                    }`}
                  >
                    <input
                      type="radio"
                      id="role-autor"
                      name="representedRole"
                      checked={representedRole === 'autor'}
                      onChange={() => handleSwitchRepresentedRole('autor')}
                      className="mt-1 text-yellow-500 focus:ring-yellow-400"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-yellow-400">
                          Polo Ativo (Autor / Exequente)
                        </span>
                        {representedRole === 'autor' && (
                          <span className="nc-badge nc-badge-emerald text-[10px] px-1.5 py-0.5 font-bold">
                            <NavIcon name="check" size={11} className="inline" /> Representado
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-white truncate mt-1">
                        {analysis.dados_processo?.autor || 'Parte autora não identificada'}
                      </p>
                    </div>
                  </div>

                  {/* Polo Passivo */}
                  <div
                    onClick={() => handleSwitchRepresentedRole('reu')}
                    className={`p-3 rounded-xl border cursor-pointer transition flex items-start gap-3 ${
                      representedRole === 'reu'
                        ? 'bg-blue-500/10 border-blue-500 text-white ring-1 ring-blue-500/40 shadow-sm'
                        : 'bg-[#181A1B] border-gray-800 hover:border-gray-700 text-gray-300'
                    }`}
                  >
                    <input
                      type="radio"
                      id="role-reu"
                      name="representedRole"
                      checked={representedRole === 'reu'}
                      onChange={() => handleSwitchRepresentedRole('reu')}
                      className="mt-1 text-blue-500 focus:ring-blue-400"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-blue-400">
                          Polo Passivo (Réu / Executado)
                        </span>
                        {representedRole === 'reu' && (
                          <span className="nc-badge nc-badge-emerald text-[10px] px-1.5 py-0.5 font-bold">
                            <NavIcon name="check" size={11} className="inline" /> Representado
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-white truncate mt-1">
                        {analysis.dados_processo?.reu || 'Parte ré não identificada'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Dados do Cliente para a Aba Clientes */}
                <div className="pt-2 border-t border-gray-800 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-gray-300 mb-1">
                      Nome Completo do Cliente *
                    </label>
                    <input
                      type="text"
                      value={clientDetails.name}
                      onChange={(e) => {
                        setClientDetails({ ...clientDetails, name: e.target.value });
                        setNewCaseData({ ...newCaseData, client_name: e.target.value });
                      }}
                      placeholder="Nome do cliente"
                      className="w-full p-2 border border-gray-700 rounded-lg bg-[#181A1B] text-xs font-semibold text-white focus:outline-none focus:border-yellow-500"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-300 mb-1 flex items-center justify-between">
                      <span>Nascimento</span>
                      {clientDetails.birth_date && <span className="text-[10px] text-emerald-400 font-bold inline-flex items-center gap-0.5">IA <NavIcon name="check" size={9} /></span>}
                    </label>
                    <input
                      type="date"
                      value={clientDetails.birth_date}
                      onChange={(e) => setClientDetails({ ...clientDetails, birth_date: e.target.value })}
                      className="w-full p-2 border border-gray-700 rounded-lg bg-[#181A1B] text-xs text-white focus:outline-none focus:border-yellow-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-300 mb-1 flex items-center justify-between">
                      <span>Telefone / WhatsApp</span>
                      {clientDetails.phone && <span className="text-[10px] text-emerald-400 font-bold inline-flex items-center gap-0.5">IA <NavIcon name="check" size={9} /></span>}
                    </label>
                    <input
                      type="text"
                      value={clientDetails.phone}
                      onChange={(e) => setClientDetails({ ...clientDetails, phone: e.target.value })}
                      placeholder="(73) 99934-8552"
                      className="w-full p-2 border border-gray-700 rounded-lg bg-[#181A1B] text-xs text-white focus:outline-none focus:border-yellow-500"
                    />
                  </div>
                </div>
              </div>

              {/* RESUMO DA DECISÃO */}
              <div className="bg-[#181A1B] border border-gray-800 rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded nc-badge nc-badge-blue font-bold text-xs">
                      {analysis.tipo_ato || 'Ato Processual'}
                    </span>
                    {(analysis.data_ato || formatDatePtBr(analysis.data_ato)) && (
                      <span className="nc-badge nc-badge-neutral px-2 py-0.5 font-semibold text-[11px] flex items-center gap-1">
                        <NavIcon name="calendar" size={13} className="inline" /> {formatDatePtBr(analysis.data_ato) || analysis.data_ato}
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-medium text-gray-400">
                    Resultado: <strong className="capitalize">{analysis.resultado?.replace(/_/g, ' ') || 'Processado'}</strong>
                  </span>
                </div>
                <p className="text-xs text-gray-100 leading-relaxed font-medium">
                  {analysis.resumo}
                </p>
              </div>

              {/* Grid com detalhes extraídos */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {/* 1. Audiência */}
                <div className="p-3.5 rounded-xl border border-gray-800 bg-[#1B1D1E]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold flex items-center gap-1.5 text-white">
                      <NavIcon name="calendar" size={13} className="inline" /> Audiência
                    </span>
                    {analysis.audiencia?.identificada ? (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">Identificada</span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-[#181A1B] text-gray-400 border border-gray-700">Sem audiência</span>
                    )}
                  </div>
                  {analysis.audiencia?.identificada ? (
                    <div className="space-y-1 text-gray-300">
                      <p><strong>Tipo:</strong> {analysis.audiencia.tipo || 'Não especificado'}</p>
                      <p><strong>Data/Hora:</strong> {analysis.audiencia.data || 'A definir'} {analysis.audiencia.hora ? `às ${analysis.audiencia.hora}` : ''}</p>
                      {analysis.audiencia.modalidade && <p><strong>Modalidade:</strong> {analysis.audiencia.modalidade}</p>}
                    </div>
                  ) : (
                    <p className="text-gray-400">Nenhuma designação de audiência no texto.</p>
                  )}
                </div>

                {/* 2. Prazos */}
                <div className="p-3.5 rounded-xl border border-gray-800 bg-[#1B1D1E]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold flex items-center gap-1.5 text-white">
                      <NavIcon name="hourglass" size={14} /> Prazo & Providência
                    </span>
                    {analysis.prazo?.para_parte_contraria ? (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-[#181A1B] text-gray-400 border border-gray-700">Parte contrária</span>
                    ) : analysis.prazo?.identificado ? (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">Prazo Ativo</span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-[#181A1B] text-gray-400 border border-gray-700">Sem prazo fixado</span>
                    )}
                  </div>
                  {analysis.prazo?.para_parte_contraria && (
                    <p className="mb-2 text-[11px] text-gray-400 bg-[#181A1B] border border-gray-700 rounded p-1.5">
                      Prazo correndo para a parte contrária — sem prazo para o escritório.
                    </p>
                  )}
                  {analysis.prazo?.identificado ? (
                    <div className="space-y-1 text-gray-300">
                      <p><strong>Ato/Prazo:</strong> {analysis.prazo.tipo || 'Intimação'}</p>
                      <p><strong>Duração:</strong> {analysis.prazo.dias ? `${analysis.prazo.dias} dias ${analysis.prazo.tipo_dias || ''}` : 'Conforme lei'}</p>
                      {analysis.prazo.sugestao_data_limite && !analysis.prazo?.para_parte_contraria && (
                        <p className="text-amber-700 font-bold">Data sugerida: {analysis.prazo.sugestao_data_limite}</p>
                      )}
                    </div>
                  ) : (
                    <p className="text-gray-400">Nenhum prazo recursal ou de manifestação imediato.</p>
                  )}
                </div>

                {/* 3. Valores e Honorários */}
                <div className="p-3.5 rounded-xl border border-gray-800 bg-[#1B1D1E]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold flex items-center gap-1.5 text-white">
                      <NavIcon name="money" size={14} /> Valores & Honorários
                    </span>
                    {analysis.valores?.tem_valores || analysis.valores?.honorarios_percentual ? (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">Fixados / Editáveis</span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-[#181A1B] text-gray-400 border border-gray-700">Opcional</span>
                    )}
                  </div>

                  <div className="space-y-2.5 text-gray-300 text-xs">
                    {/* Discriminativo das Verbas Identificadas */}
                    {(analysis.valores?.valor_dano_material || analysis.valores?.valor_dano_moral) && (
                      <div className="p-2.5 rounded-lg bg-[#181A1B] border border-gray-800 space-y-1.5">
                        <span className="text-[11px] font-bold text-gray-100 block">Composição da Condenação identificada:</span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                          {analysis.valores?.valor_dano_material != null && (
                            <div className="flex justify-between items-center bg-[#1B1D1E] px-2 py-1 rounded border border-gray-100">
                              <span className="text-gray-400 inline-flex items-center gap-1"><NavIcon name="package" size={12} /> Ressarcimento / Dano Material:</span>
                              <strong className="text-white font-mono">{formatBRL(analysis.valores.valor_dano_material)}</strong>
                            </div>
                          )}
                          {analysis.valores?.valor_dano_moral != null && (
                            <div className="flex justify-between items-center bg-[#1B1D1E] px-2 py-1 rounded border border-gray-100">
                              <span className="text-gray-400 inline-flex items-center gap-1"><NavIcon name="scale" size={12} /> Danos Morais:</span>
                              <strong className="text-white font-mono">{formatBRL(analysis.valores.valor_dano_moral)}</strong>
                            </div>
                          )}
                          {analysis.valores?.outras_verbas != null && Number(analysis.valores.outras_verbas) > 0 && (
                            <div className="flex justify-between items-center bg-[#1B1D1E] px-2 py-1 rounded border border-gray-100">
                              <span className="text-gray-400 inline-flex items-center gap-1"><NavIcon name="plus" size={12} /> Outras Verbas:</span>
                              <strong className="text-white font-mono">{formatBRL(analysis.valores.outras_verbas)}</strong>
                            </div>
                          )}
                          <div className="flex justify-between items-center bg-emerald-50 px-2 py-1 rounded border border-emerald-200 sm:col-span-2">
                            <span className="text-emerald-900 font-semibold">∑ Soma Total Condenação:</span>
                            <strong className="text-emerald-900 font-mono font-bold text-xs">
                              {formatBRL(editableCondenacao || (Number(analysis.valores?.valor_dano_material || 0) + Number(analysis.valores?.valor_dano_moral || 0)))}
                            </strong>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-400 mb-0.5">
                          Valor da Condenação / Execução (Total R$):
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={editableCondenacao}
                          onChange={(e) => setEditableCondenacao(e.target.value)}
                          className="w-full p-1.5 border border-[#2A2D2F] rounded text-xs font-semibold bg-[#181A1B] text-white font-mono"
                          placeholder="Ex: 11154.68"
                        />
                        <span className="text-[10px] text-gray-500 mt-0.5 block">
                          Formatado: <strong className="text-emerald-700">{formatBRL(editableCondenacao)}</strong>
                        </span>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-400 mb-0.5">
                          % Honorários Sucumbenciais:
                        </label>
                        <input
                          type="number"
                          step="1"
                          value={analysis?.valores?.sucumbencia_bloqueada_jec ? '' : editableHonorariosPercentual}
                          onChange={(e) => setEditableHonorariosPercentual(e.target.value)}
                          disabled={!!analysis?.valores?.sucumbencia_bloqueada_jec}
                          title={analysis?.valores?.sucumbencia_bloqueada_jec ? 'Sem sucumbência em 1º grau de Juizado Especial (Art. 55, Lei 9.099/95)' : undefined}
                          className="w-full p-1.5 border border-[#2A2D2F] rounded text-xs font-semibold bg-[#181A1B] text-white font-mono disabled:opacity-40 disabled:cursor-not-allowed"
                          placeholder="Ex: 20"
                        />
                        <span className="text-[10px] text-gray-500 mt-0.5 block">
                          Sucumbência estimada: <strong className="text-emerald-700">
                            {formatBRL(editableCondenacao ? (Number(editableCondenacao) * (Number(editableHonorariosPercentual) || 20)) / 100 : 0)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {/* Honorários Contratuais do Escritório (modalidade: percentual / fixo / misto) */}
                    <div className="pt-2.5 border-t border-gray-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-gray-100 inline-flex items-center gap-1.5">
                          <NavIcon name="signature" size={13} /> Honorários Contratuais do Escritório
                        </span>
                        <span className="nc-badge nc-badge-neutral text-[10px] px-2 py-0.5">
                          {(() => {
                            const saved = targetCase ? parseCaseFee(targetCase) : null;
                            if (!saved || !['percentual', 'fixo', 'misto'].includes(saved.fee_type) || saved.fee_contractual_configured === false) return 'Opcional';
                            return saved.fee_type === 'fixo' ? 'Configurado: Valor Fixo' : saved.fee_type === 'misto' ? 'Configurado: Fixo + %' : 'Configurado: Percentual';
                          })()}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-400 mb-0.5">Modalidade contratual:</label>
                          <select
                            value={contractualFeeMode}
                            onChange={(e) => setContractualFeeMode(e.target.value)}
                            className="w-full p-1.5 border border-[#2A2D2F] rounded text-xs font-semibold bg-[#181A1B] text-white"
                          >
                            <option value="percentual">Percentual (%) sobre verba</option>
                            <option value="fixo">Valor Fixo (R$)</option>
                            <option value="misto">Fixo + Percentual (Misto)</option>
                          </select>
                        </div>
                        {contractualFeeMode !== 'fixo' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-gray-400 mb-0.5">
                              {contractualFeeMode === 'misto' ? 'Percentual (%) da parcela variável:' : 'Percentual contratual (%):'}
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={contractualFeePercentage}
                              onChange={(e) => setContractualFeePercentage(e.target.value)}
                              className="w-full p-1.5 border border-[#2A2D2F] rounded text-xs font-semibold bg-[#181A1B] text-white font-mono"
                              placeholder="Ex: 30"
                            />
                          </div>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {contractualFeeMode !== 'percentual' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-gray-400 mb-0.5">Valor Fixo em Reais (R$):</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={contractualFeeFixed}
                              onChange={(e) => setContractualFeeFixed(e.target.value)}
                              className="w-full p-1.5 border border-[#2A2D2F] rounded text-xs font-semibold bg-[#181A1B] text-white font-mono"
                              placeholder="Ex: 3000.00"
                            />
                          </div>
                        )}
                        {contractualFeeMode !== 'fixo' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-gray-400 mb-0.5">Base de Cálculo do %:</label>
                            <select
                              value={contractualFeeBasis}
                              onChange={(e) => setContractualFeeBasis(e.target.value)}
                              className="w-full p-1.5 border border-[#2A2D2F] rounded text-xs font-semibold bg-[#181A1B] text-white"
                            >
                              <option value="condenacao">Sobre Condenação / Acordo (Recomendado)</option>
                              <option value="causa">Sobre o Valor da Causa</option>
                            </select>
                          </div>
                        )}
                      </div>
                      <p className="text-[10px] text-gray-500">
                        {(() => {
                          const condNum = editableCondenacao !== '' ? Number(editableCondenacao) : null;
                          const hasCond = condNum != null && Number.isFinite(condNum) && condNum > 0;
                          const causaNum = targetCase?.case_value != null ? Number(targetCase.case_value) : null;
                          const hasCausa = causaNum != null && Number.isFinite(causaNum) && causaNum > 0;
                          let basisNote = '';
                          if (contractualFeeMode !== 'fixo') {
                            if ((contractualFeeBasis === 'condenacao' || contractualFeeBasis === 'acordo') && hasCond) {
                              basisNote = ' — sobre o Valor da Condenação';
                            } else if (contractualFeeBasis === 'causa' && hasCausa) {
                              basisNote = ' — sobre o Valor da Causa';
                            } else if (hasCausa) {
                              basisNote = ' — sobre Valor da Causa (informe o valor da condenação/execução acima para recalcular)';
                            }
                          }
                          return (
                            <>
                              Total contratual estimado: <strong className="text-emerald-700">
                                {formatBRL(calculateFeeAmount({
                                  fee_type: contractualFeeMode,
                                  fee_percentage: Number(contractualFeePercentage) || 30,
                                  fee_basis: contractualFeeBasis,
                                  awarded_value: condNum,
                                  fee_fixed_value: contractualFeeFixed !== '' ? Number(contractualFeeFixed) : null,
                                  case_value: targetCase?.case_value ?? null
                                }) || 0)}
                              </strong>
                              <span className={basisNote.includes('informe o valor') ? 'text-amber-600' : ''}>{basisNote}</span>
                              {contractualFeeMode === 'misto' && ' (fixo + % sobre a base)'}
                              {' '}— só grava se "Definir Honorários Contratuais" estiver marcado abaixo.
                            </>
                          );
                        })()}
                      </p>
                    </div>

                    {analysis.extincao_sem_merito === true && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300" data-testid="extincao-sem-merito-notice">
                        <p className="text-[11px] text-amber-900 flex items-center gap-1.5">
                          <NavIcon name="warning" size={12} /> {analysis.valores?.extincao_sem_merito_observacao || 'Processo extinto sem resolução do mérito — honorários contratuais não se presumem devidos neste processo (avaliar requerimento nos autos do processo de origem).'}
                        </p>
                      </div>
                    )}

                    {(analysis.valores?.exigibilidade_suspensa_jg || analysis.valores?.sucumbencia_bloqueada_jec || analysis.valores?.justica_gratuita === true) && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 space-y-1" data-testid="valores-jg-notice">
                        {analysis.valores?.justica_gratuita === true && (
                          <p className="text-[11px] text-amber-900 font-semibold flex items-center gap-1.5">
                            <NavIcon name="shield" size={12} /> Justiça Gratuita deferida{analysis.valores?.justica_gratuita_parte ? ` (${analysis.valores.justica_gratuita_parte === 'ambos' ? 'ambas as partes' : `parte ${analysis.valores.justica_gratuita_parte}`})` : ''}
                          </p>
                        )}
                        {analysis.valores?.sucumbencia_observacao && (
                          <p className="text-[11px] text-amber-900 flex items-center gap-1.5">
                            <NavIcon name="warning" size={12} /> {analysis.valores.sucumbencia_observacao}
                          </p>
                        )}
                      </div>
                    )}

                    {analysis.valores?.observacao_correcao_juros && (
                      <p className="text-[11px] text-amber-800 bg-amber-50/80 p-1.5 rounded border border-amber-200">
                        <span className="inline-flex items-center gap-1"><NavIcon name="info" size={13} /> {analysis.valores.observacao_correcao_juros}</span>
                      </p>
                    )}

                    {analysis.valores?.detalhes && (
                      <p className="text-[11px] text-gray-500 italic">{analysis.valores.detalhes}</p>
                    )}
                  </div>
                </div>

                {/* 4. Fase Sugerida */}
                <div className="p-3.5 rounded-xl border border-gray-800 bg-[#1B1D1E]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold flex items-center gap-1.5 text-white">
                      <NavIcon name="target" size={14} /> Fase Processual Sugerida
                    </span>
                  </div>
                  <p className="text-gray-300">
                    O sistema recomenda definir a fase do processo para:
                  </p>
                  <span className="inline-block mt-2 px-3 py-1 rounded-lg nc-badge nc-badge-blue font-bold text-xs uppercase tracking-wide">
                    {analysis.fase_sugerida || 'execucao'}
                  </span>
                </div>
              </div>

              {/* 4b. Revisão humana de tarefas abertas do caso */}
              {existingOpenTasks.length > 0 && (
                <div className="p-4 rounded-xl border border-amber-800/50 bg-amber-950/20">
                  <h4 className="font-bold text-xs text-amber-300 mb-2 flex items-center gap-1.5">
                    <NavIcon name="scale" size={14} /> Tarefas Abertas Anteriores ({existingOpenTasks.length}) — Decisão Humana:
                  </h4>
                  <p className="text-[11px] text-gray-400 mb-2.5">
                    Nenhuma tarefa é encerrada automaticamente. Escolha individualmente o que fazer com cada pendência:
                  </p>
                  <div className="space-y-2">
                    {existingOpenTasks.map((t) => {
                      const cfg = existingTaskActions[t.id] || { action: 'manter', reason: '' };
                      const suggestedObsolete = (analysis?.tarefas_obsoletas_sugeridas || []).some((o) => o && o.id === t.id);
                      return (
                        <div key={t.id} className="p-2.5 bg-[#1B1D1E] rounded-lg border border-gray-800 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-gray-100 font-medium flex items-center gap-2 flex-wrap">
                              {t.title}
                              {suggestedObsolete && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-900/40 text-amber-300 border border-amber-700/50 font-bold">
                                  IA sugere concluir — possível obsoleta
                                </span>
                              )}
                            </span>
                            <select
                              value={cfg.action}
                              onChange={(e) => setExistingTaskActions({
                                ...existingTaskActions,
                                [t.id]: { ...cfg, action: e.target.value }
                              })}
                              className="px-2 py-1 bg-[#141516] border border-gray-700 rounded text-xs text-gray-200"
                            >
                              <option value="manter">Manter aberta</option>
                              <option value="concluir">Concluir</option>
                              <option value="cancelar">Cancelar (com justificativa)</option>
                            </select>
                          </div>
                          {cfg.action === 'cancelar' && (
                            <input
                              type="text"
                              placeholder="Justificativa obrigatória para cancelamento..."
                              value={cfg.reason}
                              onChange={(e) => setExistingTaskActions({
                                ...existingTaskActions,
                                [t.id]: { ...cfg, reason: e.target.value }
                              })}
                              className="w-full px-2.5 py-1.5 bg-[#141516] border border-amber-700/60 rounded text-xs text-white placeholder-gray-500"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 5. Tarefas sugeridas */}
              {analysis.tarefas_sugeridas && analysis.tarefas_sugeridas.length > 0 && (
                <div className="p-4 rounded-xl border border-gray-800 bg-[#181A1B]/70">
                  <h4 className="font-bold text-xs text-white mb-2 flex items-center gap-1.5">
                    <NavIcon name="tasks" size={14} /> Tarefas Operacionais Recomendadas (revise título e data antes de salvar):
                  </h4>
                  <div className="space-y-2.5">
                    {analysis.tarefas_sugeridas.map((tarefa, idx) => {
                      const edit = editedTasks[idx] || { title: tarefa, due_date: '', dateSource: 'Sem data definida (opcional)' };
                      return (
                        <div key={idx} className="p-2.5 bg-[#1B1D1E] rounded-lg border border-gray-800 space-y-2 text-xs">
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={!!selectedTasks[idx]}
                              onChange={(e) => setSelectedTasks({ ...selectedTasks, [idx]: e.target.checked })}
                              className="mt-1.5 rounded text-indigo-600 focus:ring-indigo-500"
                            />
                            <input
                              type="text"
                              value={edit.title}
                              onChange={(e) => setEditedTasks({
                                ...editedTasks,
                                [idx]: { ...edit, title: e.target.value }
                              })}
                              className="flex-1 px-2.5 py-1 bg-[#141516] border border-gray-700 rounded text-xs text-gray-100 focus:outline-none focus:border-indigo-400"
                              aria-label={`Título da tarefa sugerida ${idx + 1}`}
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                            <span className="text-[11px] text-gray-400">
                              Origem da data: <strong className="text-gray-300">{edit.dateSource}</strong>
                            </span>
                            <input
                              type="date"
                              value={edit.due_date || ''}
                              onChange={(e) => setEditedTasks({
                                ...editedTasks,
                                [idx]: {
                                  ...edit,
                                  due_date: e.target.value,
                                  dateSource: e.target.value ? 'Editada manualmente' : 'Sem data definida (opcional)'
                                }
                              })}
                              className="px-2 py-1 bg-[#141516] border border-gray-700 rounded text-xs text-gray-200"
                              aria-label={`Data da tarefa sugerida ${idx + 1}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Opções de aplicação */}
              <div className="p-3.5 bg-[#1B1D1E] border border-gray-800 rounded-xl space-y-2 text-xs">
                <p className="font-bold text-white">Confirmar o que será gravado no processo:</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex items-center gap-2 text-yellow-400 font-semibold sm:col-span-2 bg-yellow-500/10 p-2.5 rounded-lg border border-yellow-500/30">
                    <NavIcon name="check" size={13} className="text-yellow-400" />
                    <span>
                      {isNewCase ? (
                        <>Cadastrar novo cliente na <strong>Aba Clientes</strong>: <strong className="text-white">{clientDetails.name || 'Cliente'}</strong></>
                      ) : (
                        <>Cliente vinculado na <strong>Aba Clientes</strong>: <strong className="text-white">{clientDetails.name || 'Cliente'}</strong> ({representedRole === 'reu' ? 'Polo Passivo / Réu' : 'Polo Ativo / Autor'})</>
                      )}
                      {clientDetails.birth_date && ` • Nascimento: ${clientDetails.birth_date}`}
                      {clientDetails.phone && !clientDetails.phone.startsWith('sem-tel') && ` • Tel: ${clientDetails.phone}`}
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={applyPhase} onChange={(e) => setApplyPhase(e.target.checked)} className="rounded text-indigo-600" />
                    <span>Definir Fase Processual como "{analysis.fase_sugerida || 'execucao'}"</span>
                  </label>
                  <label className={`flex items-center gap-2 ${analysis.prazo?.para_parte_contraria ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      checked={applyDeadline && !analysis.prazo?.para_parte_contraria}
                      disabled={!!analysis.prazo?.para_parte_contraria}
                      onChange={(e) => setApplyDeadline(e.target.checked)}
                      className="rounded text-indigo-600"
                    />
                    <span>
                      Lançar Prazo / Audiência no Caso
                      {analysis.prazo?.para_parte_contraria && (
                        <span className="text-gray-500"> (prazo da parte contrária — não lançado)</span>
                      )}
                    </span>
                  </label>
                  {targetCase?.id && canOfferClearDeadline({ deadlineDate: targetCase?.deadline_date, prazo: analysis.prazo }) && (
                    <label className="flex items-center gap-2 cursor-pointer sm:col-span-2 bg-amber-500/10 p-2.5 rounded-lg border border-amber-500/30">
                      <input
                        type="checkbox"
                        checked={clearPreviousDeadline}
                        onChange={(e) => setClearPreviousDeadline(e.target.checked)}
                        className="rounded text-indigo-600"
                      />
                      <span>
                        Limpar prazo anterior do caso (<strong className="text-white">{formatDateOnlyBR(targetCase.deadline_date)}{targetCase.deadline_type ? ` — ${targetCase.deadline_type}` : ''}</strong>) — movimentação atual sem prazo ativo
                      </span>
                    </label>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={applyFees} onChange={(e) => setApplyFees(e.target.checked)} className="rounded text-indigo-600" />
                    <span>Gravar Sucumbência / Condenação</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={applyContractualFee} onChange={(e) => setApplyContractualFee(e.target.checked)} className="rounded text-indigo-600" />
                    <span>
                      Definir Honorários Contratuais
                      ({contractualFeeMode === 'fixo' ? 'Valor Fixo' : contractualFeeMode === 'misto' ? 'Fixo + Percentual' : 'Percentual'})
                    </span>
                  </label>
                  {(analysis.dados_processo?.comarca || analysis.dados_processo?.vara) && (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={applyCourtDetails} onChange={(e) => setApplyCourtDetails(e.target.checked)} className="rounded text-indigo-600" />
                      <span>Completar Comarca ({analysis.dados_processo.comarca || 'Identificada'}) e Vara no cadastro</span>
                    </label>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={saveMovement} onChange={(e) => setSaveMovement(e.target.checked)} className="rounded text-indigo-600" />
                    <span>Salvar no Histórico de Movimentações</span>
                  </label>
                </div>
              </div>

              {/* Botões de Ação */}
              <div className="flex justify-between items-center pt-2">
                <button
                  type="button"
                  onClick={() => setAnalysis(null)}
                  className="text-xs text-gray-400 hover:text-white underline"
                >
                  ← Analisar outro texto
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 border border-[#2A2D2F] rounded-lg text-xs font-semibold text-gray-300 hover:bg-[#2A2D2F]"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={handleApply}
                    className={`px-5 py-2.5 ${isNewCase ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'} text-white rounded-lg text-xs font-bold shadow-md inline-flex items-center gap-2 transition disabled:opacity-50`}
                  >
                    {applying ? (
                      isNewCase ? 'Cadastrando Caso, Cliente e Tarefas...' : 'Aplicando ao Caso...'
                    ) : isNewCase ? (
                      <span className="inline-flex items-center gap-1.5"><NavIcon name="sparkles" size={13} /> Cadastrar Caso & Cliente na Aba Clientes</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5"><NavIcon name="check" size={13} /> Aplicar ao Caso & Criar Tarefas</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
            </>
          )}
        </div>
      </div>

      <SubscriptionModal
        open={showSubscription}
        onClose={() => setShowSubscription(false)}
      />
    </div>
  );
}
