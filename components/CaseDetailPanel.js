import { useState } from 'react';
import NavIcon from './NavIcons';
import CourtTag from '../lib/courtTag';
import CollaborationPanel from './CollaborationPanel';
import CaseProcessMonitoring from './CaseProcessMonitoring';
import GeneratedDocumentsPanel from './GeneratedDocumentsPanel';
import { stripFeeFromNotes } from '../lib/caseFeeHelper';
import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import { formatClientSalutation } from '../lib/genderFromName';
import { formatDateOnlyBR, daysUntilDateOnly } from '../lib/dateOnly';

function formatDate(value) {
  if (!value) return '-';
  return formatDateOnlyBR(value);
}

function daysUntilDeadline(date) {
  if (!date) return null;
  return daysUntilDateOnly(date);
}

const cleanPhone = (p) => String(p || '').replace(/\D/g, '');

const STATUS_COLORS = {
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

const PRIORITY_COLORS = {
  baixa: 'nc-prio-baixa',
  media: 'nc-prio-media',
  alta: 'nc-prio-alta'
};

const PROCEDURAL_STEP_LABELS = {
  conciliacao: 'Conciliação',
  instrucao: 'Instrução',
  sentenca: 'Sentença',
  recurso: 'Recurso',
  execucao: 'Execução',
  acordo: 'Acordo',
  outro: 'Outro'
};

function formatCurrency(value) {
  if (value === null || value === undefined || value === '') return '-';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '-';
  return parsed.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function CaseDetailPanel({
  caseItem,
  onBack,
  onChangeView,
  onEditCase,
  onOpenChecklist,
  onOpenDocuments,
  onOpenFee,
  onOpenDecisionExtractor,
  hasAiAccess = true,
  onOpenRequest,
  onFinalizeCase,
  onDeleteCase,
  userRole,
  conversations = [],
  onOpenConversationSelector,
  onUnlinkConversation,
  linking = false,
  unlinking = false,
  userCanEdit = false
}) {
  const { office } = useAuth();
  const [sendingAlert, setSendingAlert] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState(null);
  const [showGenerateDocModal, setShowGenerateDocModal] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailMessage, setEmailMessage] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState(null);

  const handleSendClientEmail = async () => {
    if (sendingEmail || !caseItem?.conversation_id) return;
    setSendingEmail(true);
    setEmailFeedback(null);
    try {
      const res = await apiJson('/api/gmail/send', {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: caseItem.conversation_id,
          case_id: caseItem.id,
          subject: emailSubject,
          message: emailMessage
        })
      });
      setEmailFeedback({ type: 'success', text: `E-mail enviado para ${res?.to || 'cliente'}!` });
      setTimeout(() => {
        setShowEmailModal(false);
        setEmailSubject('');
        setEmailMessage('');
        setEmailFeedback(null);
      }, 1500);
    } catch (err) {
      setEmailFeedback({ type: 'error', text: err?.message || 'Erro ao enviar e-mail.' });
    } finally {
      setSendingEmail(false);
    }
  };

  const handleSendAdvogadoAlert = async () => {
    if (sendingAlert || !caseItem?.id) return;
    setSendingAlert(true);
    setAlertFeedback(null);
    try {
      const res = await apiJson('/api/cases/send-alert-whatsapp', {
        method: 'POST',
        body: JSON.stringify({ caseId: caseItem.id, target: 'advogado' })
      });
      setAlertFeedback({ type: 'success', text: res?.message || 'Alerta enviado com sucesso para seu WhatsApp!' });
    } catch (err) {
      setAlertFeedback({ type: 'error', text: err?.message || 'Erro ao enviar alerta pelo WhatsApp.' });
    } finally {
      setSendingAlert(false);
      setTimeout(() => setAlertFeedback(null), 5000);
    }
  };
  if (!caseItem || typeof caseItem !== 'object') {
    return (
      <div className="flex-1 h-full flex items-center justify-center bg-[#1B1D1E] rounded-lg shadow p-6 text-center">
        <div>
          <p className="text-sm text-gray-400">Nenhum caso selecionado.</p>
          {onBack && (
            <button
              onClick={onBack}
              className="mt-2 px-3 py-1.5 nc-btn-accent rounded text-sm hover:brightness-110"
            >
              Voltar para lista
            </button>
          )}
        </div>
      </div>
    );
  }

  const daysLeft = daysUntilDeadline(caseItem?.deadline_date);
  const isClosed = caseItem?.status === 'encerrado' || caseItem?.status === 'arquivado';
  const linkedConversation = conversations?.find((c) => c.id === caseItem?.conversation_id);
  const hasProcessData = Boolean(
    caseItem?.process_number ||
    caseItem?.court ||
    caseItem?.court_division ||
    caseItem?.judicial_district ||
    caseItem?.procedural_step ||
    caseItem?.case_value ||
    caseItem?.distribution_date
  );

  return (
    <div className="flex-1 h-full flex flex-col bg-[#1B1D1E] rounded-lg shadow overflow-hidden">
      {/* Header com navegação */}
      <div className="p-4 border-b border-white/[0.06] bg-[#1E2022]">
        <div className="flex items-center justify-between mb-3">
          <button
            onClick={onBack}
            className="text-sm text-[var(--office-accent-fg)] hover:underline shrink-0"
          >
            ← Voltar para lista
          </button>
          <h2 className="text-lg font-bold text-gray-100 truncate px-2">{caseItem.title}</h2>
          <span className={`text-xs px-2 py-1 rounded font-semibold ${STATUS_COLORS[caseItem.status] || 'nc-badge nc-badge-neutral'}`}>
            {STATUS_LABELS[caseItem.status] || caseItem.status || 'sem status'}
          </span>
        </div>
      </div>

      {/* Conteúdo — visão unificada em 2 colunas no desktop */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 w-full">
            {/* Feedback do Envio de Alerta WhatsApp */}
            {alertFeedback && (
              <div
                className={`p-3 rounded-lg text-xs font-bold flex items-center justify-between border ${
                  alertFeedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-red-50 text-red-800 border-red-300'
                }`}
              >
                <span>{alertFeedback.type === 'success' ? <NavIcon name="check" size={12} className="inline" /> : <NavIcon name="warning" size={12} className="inline" />} {alertFeedback.text}</span>
                <button onClick={() => setAlertFeedback(null)} className="text-gray-500 hover:text-gray-300"><NavIcon name="x" size={14} /></button>
              </div>
            )}

            {/* Painel Superior de Ações Rápidas do Processo */}
            <div className="p-4 bg-[#1E2022] border border-white/[0.06] rounded-xl space-y-3 shadow-xs">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-bold text-gray-100 flex items-center gap-1.5">
                  <NavIcon name="bolt" size={13} /> Ações do Processo:
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded font-bold nc-badge ${
                  caseItem.status === 'encerrado' || caseItem.status === 'arquivado'
                    ? 'nc-badge-neutral'
                    : 'nc-badge-emerald'
                }`}>
                  {caseItem.status === 'encerrado' || caseItem.status === 'arquivado' ? <span className="inline-flex items-center gap-1"><NavIcon name="folder" size={10} /> Caso Encerrado</span> : <span className="inline-flex items-center gap-1"><NavIcon name="bolt" size={10} /> Caso Ativo</span>}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {userCanEdit && onEditCase && (
                  <button
                    type="button"
                    onClick={onEditCase}
                    className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                    title="Editar informações cadastrais do caso"
                  >
                    <NavIcon name="pencil" size={13} /> Editar Caso
                  </button>
                )}

                {onOpenDecisionExtractor && (
                  <button
                    type="button"
                    onClick={onOpenDecisionExtractor}
                    className={`px-2.5 py-1.5 ${
                      hasAiAccess
                        ? 'bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10]'
                        : 'bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-amber-500/40'
                    } rounded-md text-xs font-semibold shadow-xs transition flex items-center gap-1.5`}
                    title={
                      hasAiAccess
                        ? 'Analisar ato ou acórdão com o Agente de IA'
                        : 'Recurso exclusivo do Plano Enterprise. Clique para solicitar upgrade.'
                    }
                  >
                    <NavIcon name="bot" size={13} /> IA Decisão / Despacho
                    {!hasAiAccess && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] bg-amber-400 text-neutral-900 font-black uppercase">
                        <NavIcon name="crown" size={10} className="inline" /> Enterprise
                      </span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenChecklist}
                  className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                  title="Gerenciar checklist de pendências"
                >
                  <NavIcon name="tasks" size={13} /> Checklist
                </button>

                <button
                  type="button"
                  onClick={onOpenDocuments}
                  className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                  title="Visualizar documentos anexados"
                >
                  <NavIcon name="file" size={13} /> Documentos
                </button>

                <button
                  type="button"
                  onClick={() => setShowGenerateDocModal(true)}
                  className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                  title="Gerar documento do processo a partir de modelos"
                >
                  <NavIcon name="files" size={13} /> Gerar Documento
                </button>

                <button
                  type="button"
                  onClick={onOpenFee}
                  className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                  title="Simulador e gestão de honorários"
                >
                  <NavIcon name="money" size={13} /> Honorários
                </button>

                {onChangeView && (
                  <button
                    type="button"
                    onClick={() => onChangeView('insights')}
                    className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                    title="Central de Conhecimento: insights, casos similares e análise"
                  >
                    <NavIcon name="book" size={13} /> Conhecimento
                  </button>
                )}

                {onOpenRequest && (
                  <button
                    type="button"
                    onClick={onOpenRequest}
                    className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                    title="Solicitar informações ou documentos ao cliente"
                  >
                    <NavIcon name="chat" size={13} /> Solicitar
                  </button>
                )}

                {/* Disparo do Escritório direto para o WhatsApp do Dr. Jônatas */}
                <button
                  type="button"
                  onClick={handleSendAdvogadoAlert}
                  disabled={sendingAlert}
                  className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                  title="Disparar resumo e alertas deste caso para o WhatsApp de alertas do escritório"
                >
                  <NavIcon name="bell" size={13} /> {sendingAlert ? 'Enviando Alerta...' : 'Alerta p/ Meu WhatsApp'}
                </button>

                {/* Disparo direto para o WhatsApp do Cliente sem restrição de 24h da Meta */}
                {linkedConversation?.client_phone && (() => {
                  const rawName = (linkedConversation.client_name || '').trim();
                  const salutation = formatClientSalutation(rawName);
                  const processDetail = caseItem.process_number
                    ? `trazer informações sobre o andamento do seu processo nº ${caseItem.process_number}.`
                    : 'trazer informações sobre o andamento do seu processo.';
                  const text = `${salutation} Aqui é do escritório ${office?.name || 'do escritório'}. Gostaria de ${processDetail}`;

                  return (
                    <a
                      href={`https://wa.me/55${cleanPhone(linkedConversation.client_phone)}?text=${encodeURIComponent(text)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                      title="Abrir WhatsApp para falar com o cliente com texto pronto (sem bloqueio de 24h)"
                    >
                      <NavIcon name="smartphone" size={13} /> Avisar Cliente (WhatsApp)
                    </a>
                  );
                })()}

                {/* Envio de e-mail via Gmail conectado (destinatário = e-mail cadastrado do cliente) */}
                {linkedConversation?.email && (
                  <button
                    type="button"
                    onClick={() => { setShowEmailModal(true); setEmailFeedback(null); }}
                    className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5"
                    title={`Enviar e-mail para ${linkedConversation.email} pela sua conta Google conectada`}
                  >
                    <NavIcon name="mail" size={13} /> E-mail
                  </button>
                )}

                {userCanEdit && caseItem.status !== 'encerrado' && caseItem.status !== 'arquivado' && onFinalizeCase && (
                  <button
                    type="button"
                    onClick={onFinalizeCase}
                    className="px-3 py-1.5 bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 border border-white/[0.10] rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5 ml-auto"
                    title="Encerrar e finalizar caso"
                  >
                    <NavIcon name="flag" size={13} /> Finalizar Processo
                  </button>
                )}

                {userCanEdit && onDeleteCase && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await onDeleteCase();
                      if (ok) onBack();
                    }}
                    className="px-2.5 py-1.5 nc-btn-danger rounded-lg text-xs font-bold transition flex items-center gap-1"
                    title="Excluir caso"
                  >
                    <NavIcon name="trash" size={13} /> Excluir
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[55fr_45fr] gap-4 items-start">
              <div className="space-y-4 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Área jurídica</p>
                <p className="text-sm font-medium">
                  {caseItem.legal_area ? (
                    <span className="capitalize">{caseItem.legal_area}</span>
                  ) : (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Definir</button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Tipo de caso</p>
                <p className="text-sm font-medium">
                  {caseItem.case_type || (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Definir</button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Prioridade</p>
                <p className={`text-sm font-medium ${PRIORITY_COLORS[caseItem.priority] || 'text-gray-400'}`}>
                  {caseItem.priority ? (
                    <span className="capitalize">{caseItem.priority}</span>
                  ) : (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Definir</button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Prazo</p>
                <p className="text-sm font-medium">
                  {caseItem.deadline_date ? (
                    <>
                      {formatDate(caseItem.deadline_date)}
                      {daysLeft !== null && !isClosed && (
                        <span className={`ml-2 ${daysLeft < 0 ? 'text-red-600 font-bold' : daysLeft < 7 ? 'text-orange-600 font-medium' : 'text-gray-400'}`}>
                          ({daysLeft < 0 ? `${Math.abs(daysLeft)}d atrasado` : `${daysLeft}d restantes`})
                        </span>
                      )}
                    </>
                  ) : (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium flex items-center gap-1">
                      <span>+ Definir prazo</span>
                    </button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Município</p>
                <p className="text-sm font-medium">
                  {caseItem.municipality || (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Preencher</button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Órgão</p>
                <p className="text-sm font-medium">
                  {(caseItem.agency || caseItem.court_division) ? (
                    <span>{caseItem.agency || caseItem.court_division}</span>
                  ) : (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Definir órgão</button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Papel do cliente</p>
                <p className="text-sm font-medium">
                  {caseItem.client_role ? (
                    <span className="capitalize">{caseItem.client_role}</span>
                  ) : (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Definir papel</button>
                  )}
                </p>
              </div>
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500">Tipo de prazo</p>
                <p className="text-sm font-medium">
                  {caseItem.deadline_type || (
                    <button type="button" onClick={onEditCase} className="text-xs text-[var(--office-accent-fg)] hover:underline font-medium">+ Definir tipo</button>
                  )}
                </p>
              </div>
            </div>

            {hasProcessData && (
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500 mb-2 font-bold">Dados processuais</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {caseItem.process_number && (
                    <div>
                      <p className="text-xs text-gray-500">Número do processo</p>
                      <p className="text-sm font-medium font-mono text-white">{caseItem.process_number}</p>
                    </div>
                  )}
                  {caseItem.court && (
                    <div>
                      <p className="text-xs text-gray-500">Tribunal</p>
                      <p className="text-sm font-medium"><CourtTag value={caseItem.court} /></p>
                    </div>
                  )}
                  {caseItem.court_division && (
                    <div>
                      <p className="text-xs text-gray-500">Vara / Juizado</p>
                      <p className="text-sm font-medium">{caseItem.court_division}</p>
                    </div>
                  )}
                  {caseItem.judicial_district && (
                    <div>
                      <p className="text-xs text-gray-500">Comarca</p>
                      <p className="text-sm font-medium">{caseItem.judicial_district}</p>
                    </div>
                  )}
                  {caseItem.procedural_step && (
                    <div>
                      <p className="text-xs text-gray-500">Fase processual</p>
                      <p className="text-sm font-medium">
                        {PROCEDURAL_STEP_LABELS[caseItem.procedural_step] || caseItem.procedural_step}
                      </p>
                    </div>
                  )}
                  {caseItem.case_value !== null && caseItem.case_value !== undefined && caseItem.case_value !== '' && (
                    <div>
                      <p className="text-xs text-gray-500">Valor da causa</p>
                      <p className="text-sm font-medium">{formatCurrency(caseItem.case_value)}</p>
                    </div>
                  )}
                  {caseItem.distribution_date && (
                    <div>
                      <p className="text-xs text-gray-500">Data de distribuição</p>
                      <p className="text-sm font-medium">{formatDate(caseItem.distribution_date)}</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
              <p className="text-xs text-gray-500 mb-1 font-bold">Conversa vinculada</p>
              {linkedConversation ? (
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{linkedConversation.client_name || 'Sem nome'}</p>
                    <p className="text-xs text-gray-500">{linkedConversation.client_phone || 'Sem telefone'}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={onOpenConversationSelector}
                      disabled={linking || unlinking}
                      title={linking ? 'Vinculando...' : 'Trocar conversa vinculada'}
                      className="px-3 py-1.5 nc-btn-accent rounded text-xs font-semibold hover:brightness-110 disabled:opacity-60"
                    >
                      {linking ? 'Vinculando...' : 'Trocar'}
                    </button>
                    <button
                      onClick={onUnlinkConversation}
                      disabled={linking || unlinking}
                      title={unlinking ? 'Removendo...' : 'Remover vínculo da conversa'}
                      className="px-3 py-1.5 nc-btn-danger rounded text-xs font-semibold disabled:opacity-60"
                    >
                      {unlinking ? 'Removendo...' : 'Remover'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-gray-400">Nenhuma conversa vinculada.</p>
                    <p className="text-xs text-gray-500" aria-live="polite" role="status">
                      Vincule uma conversa para solicitar documentos ou interagir com o cliente.
                    </p>
                  </div>
                  {userCanEdit && (
                    <button
                      onClick={onOpenConversationSelector}
                      disabled={linking}
                      title={linking ? 'Vinculando...' : 'Vincular uma conversa ativa a este caso'}
                      className="px-3 py-1.5 nc-btn-accent rounded text-xs font-semibold hover:brightness-110 disabled:opacity-60"
                    >
                      {linking ? 'Vinculando...' : 'Vincular conversa'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {stripFeeFromNotes(caseItem.notes) && (
              <div className="p-3 bg-[#1E2022] rounded-lg border border-white/[0.06]">
                <p className="text-xs text-gray-500 font-bold mb-1">Notas e Observações</p>
                <p className="text-sm whitespace-pre-wrap text-gray-100">{stripFeeFromNotes(caseItem.notes)}</p>
              </div>
            )}
              </div>

              {/* Coluna direita (~45%): Andamentos Processuais + Anotações da Equipe */}
              <div className="space-y-4 min-w-0">
                <div className="bg-[#1E2022] rounded-lg border border-white/[0.06] overflow-hidden">
                  <CaseProcessMonitoring caseId={caseItem.id} userRole={userRole} />
                </div>
                <div className="bg-[#1E2022] rounded-lg border border-white/[0.06] overflow-hidden">
                  <CollaborationPanel conversationId={caseItem.conversation_id} caseId={caseItem.id} />
                </div>
              </div>
            </div>
        </div>
      </div>

      {/* Modal de Gerar Documento do Processo */}
      {showGenerateDocModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-[#1B1D1E] rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-white/[0.06] bg-[#1E2022] flex items-center justify-between">
              <h3 className="font-bold text-gray-100 text-base flex items-center gap-2">
                <NavIcon name="files" size={13} /> Gerar Documento do Processo
              </h3>
              <button
                type="button"
                onClick={() => setShowGenerateDocModal(false)}
                className="text-gray-400 hover:text-gray-400 text-lg font-bold p-1 rounded hover:bg-gray-200"
              >
                <NavIcon name="x" size={18} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              <GeneratedDocumentsPanel 
                caseId={caseItem.id} 
                conversationId={caseItem.conversation_id}
                userRole={userRole}
                onClose={() => setShowGenerateDocModal(false)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Modal de Enviar E-mail ao Cliente (Gmail conectado) */}
      {showEmailModal && linkedConversation?.email && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-[#1B1D1E] rounded-xl shadow-2xl max-w-lg w-full flex flex-col overflow-hidden border border-white/[0.08]">
            <div className="p-4 border-b border-white/[0.06] bg-[#1E2022] flex items-center justify-between">
              <h3 className="font-bold text-gray-100 text-base flex items-center gap-2">
                <NavIcon name="mail" size={13} /> Enviar e-mail ao cliente
              </h3>
              <button
                type="button"
                onClick={() => setShowEmailModal(false)}
                className="text-gray-400 hover:text-gray-300 text-lg font-bold p-1 rounded hover:bg-white/[0.06]"
              >
                <NavIcon name="x" size={18} />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <p className="text-xs font-bold text-gray-400 mb-1">Para</p>
                <p className="text-sm text-gray-200 bg-[#1E2022] border border-white/[0.08] rounded-lg px-3 py-2">
                  {linkedConversation.client_name || 'Cliente'} &lt;{linkedConversation.email}&gt;
                </p>
                <p className="text-[11px] text-gray-500 mt-1">
                  O destinatário é o e-mail cadastrado do cliente — enviado pela sua conta Google conectada.
                </p>
              </div>
              <div>
                <p className="text-xs font-bold text-gray-400 mb-1">Assunto</p>
                <input
                  type="text"
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  maxLength={200}
                  placeholder="Ex.: Atualização do seu processo"
                  className="w-full text-sm bg-[#1E2022] border border-white/[0.08] rounded-lg px-3 py-2 text-gray-100 placeholder-gray-500 focus:outline-hidden focus:border-white/[0.2]"
                />
              </div>
              <div>
                <p className="text-xs font-bold text-gray-400 mb-1">Mensagem</p>
                <textarea
                  value={emailMessage}
                  onChange={(e) => setEmailMessage(e.target.value)}
                  maxLength={5000}
                  rows={7}
                  placeholder="Escreva a mensagem para o cliente..."
                  className="w-full text-sm bg-[#1E2022] border border-white/[0.08] rounded-lg px-3 py-2 text-gray-100 placeholder-gray-500 focus:outline-hidden focus:border-white/[0.2] resize-y"
                />
              </div>
              {emailFeedback && (
                <p className={`text-xs ${emailFeedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {emailFeedback.text}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowEmailModal(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-gray-400 hover:text-gray-200"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSendClientEmail}
                  disabled={sendingEmail || !emailSubject.trim() || !emailMessage.trim()}
                  className="px-4 py-1.5 nc-btn-accent rounded text-xs font-semibold hover:brightness-110 disabled:opacity-60"
                >
                  {sendingEmail ? 'Enviando...' : 'Enviar e-mail'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
