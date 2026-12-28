import { useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import axios from 'axios';
import { FUNNEL_STAGES, normalizeFunnelStage, getFunnelStageLabel } from '../lib/funnelStages';
import { useToast } from '../lib/useToast';
import ConfirmModal from './ConfirmModal';
import NavIcon from './NavIcons';

export default function LegalClassification({ conversation, onUpdate }) {
  const { addToast } = useToast();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    legal_area: conversation.legal_area || '',
    legal_situation: conversation.legal_situation || '',
    client_status: conversation.client_status || 'lead',
    priority: conversation.priority || 'normal',
    assigned_to: conversation.assigned_to || '',
    notes: conversation.notes || '',
    funnel_stage: normalizeFunnelStage(conversation.funnel_stage) || 'lead_novo',
    case_type: conversation.case_type || '',
    municipality: conversation.municipality || '',
    state: conversation.state || '',
    agency: conversation.agency || '',
    client_role: conversation.client_role || '',
    is_public_employee: conversation.is_public_employee || false,
    source: conversation.source || '',
    campaign: conversation.campaign || ''
  });

  const legalAreas = [
    { value: 'trabalhista', label: 'Trabalhista' },
    { value: 'previdenciario', label: 'Previdenciário' },
    { value: 'civel', label: 'Cível' },
    { value: 'consumidor', label: 'Consumidor' },
    { value: 'administrativo', label: 'Administrativo' }
  ];

  const legalSituations = [
    { value: 'consulta_rapida', label: 'Consulta Rápida' },
    { value: 'potencial_acao', label: 'Potencial Ação' },
    { value: 'acompanhamento_processo', label: 'Acompanhamento' },
    { value: 'caso_encerrado', label: 'Caso Encerrado' }
  ];

  const clientStatuses = [
    { value: 'lead', label: 'Lead' },
    { value: 'cliente_ativo', label: 'Cliente Ativo' },
    { value: 'cliente_antigo', label: 'Cliente Antigo' },
    { value: 'caso_recusado', label: 'Caso Recusado' },
    { value: 'spam', label: 'Telemarketing / Spam' }
  ];

  const priorities = [
    { value: 'baixa', label: 'Baixa' },
    { value: 'normal', label: 'Normal' },
    { value: 'alta', label: 'Alta' },
    { value: 'urgente', label: 'Urgente' }
  ];

  // Etapas oficiais do funil (fonte única em lib/funnelStages.js, mesmas do Kanban)
  const funnelStages = FUNNEL_STAGES.map(stage => ({ value: stage.id, label: stage.label }));

  const agencies = [
    { value: 'prefeitura', label: 'Prefeitura' },
    { value: 'camara', label: 'Câmara' },
    { value: 'autarquia', label: 'Autarquia' },
    { value: 'empresa_privada', label: 'Empresa Privada' },
    { value: 'outro', label: 'Outro' }
  ];

  const clientRoles = [
    { value: 'servidor_efetivo', label: 'Servidor Efetivo' },
    { value: 'servidor_contratado', label: 'Servidor Contratado' },
    { value: 'servidor_comissionado', label: 'Servidor Comissionado' },
    { value: 'empregado_clt', label: 'Empregado CLT' },
    { value: 'empregador', label: 'Empregador / Empresa' },
    { value: 'autonomo', label: 'Autônomo' },
    { value: 'beneficiario', label: 'Beneficiário / Cidadão' },
    { value: 'outro', label: 'Outro' }
  ];

  const sources = [
    { value: 'whatsapp_organico', label: 'WhatsApp Orgânico' },
    { value: 'indicacao', label: 'Indicação' },
    { value: 'facebook', label: 'Facebook' },
    { value: 'instagram', label: 'Instagram' },
    { value: 'google', label: 'Google' },
    { value: 'campanha', label: 'Campanha' }
  ];

  const getFunnelLabel = (stage) => getFunnelStageLabel(stage);
  const getAgencyLabel = (agency) => agencies.find(a => a.value === agency)?.label || agency;
  const getClientRoleLabel = (clientRole) => clientRoles.find(r => r.value === clientRole)?.label || clientRole;
  const getSourceLabel = (source) => sources.find(s => s.value === source)?.label || source;

  const handleSave = async () => {
    setSaving(true);
    try {
      const { error } = await supabase
        .from('conversations')
        .update(formData)
        .eq('id', conversation.id);

      if (error) throw error;

      setEditing(false);
      onUpdate();
      addToast('Classificação atualizada com sucesso!', 'success');
    } catch (error) {
      console.error('Erro ao salvar:', error);
      addToast('Erro ao salvar classificação', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = () => setConfirmArchive(true);

  const doArchive = async () => {
    try {
      // Verificar se possui caso vinculado ativo
      const { data: linkedCases } = await supabase
        .from('cases')
        .select('id')
        .eq('conversation_id', conversation.id)
        .neq('status', 'encerrado')
        .limit(1);

      const hasLinkedCase = linkedCases && linkedCases.length > 0;
      const updateData = {
        archived: true,
        archived_at: new Date().toISOString(),
        status: 'closed'
      };

      if (!hasLinkedCase) {
        updateData.funnel_stage = 'encerrado';
      }

      const { error } = await supabase
        .from('conversations')
        .update(updateData)
        .eq('id', conversation.id);

      if (error) throw error;

      onUpdate();
      addToast('Caso arquivado com sucesso!', 'success');
    } catch (error) {
      console.error('Erro ao arquivar:', error);
      addToast('Erro ao arquivar caso', 'error');
    }
  };

  const getBadgeStyle = () => 'bg-[#1E2022] text-gray-100 border border-white/[0.06]';

  if (!editing) {
    return (
      <div className="nc-card p-4 space-y-3">
        <div className="flex justify-between items-center">
          <h3 className="font-bold text-white flex items-center gap-1.5"><NavIcon name="file" size={15} /> Classificação Jurídica</h3>
          <button
            onClick={() => setEditing(true)}
            className="text-sm text-[var(--office-accent-fg)] hover:hover:brightness-125 font-medium transition"
          >
            <NavIcon name="pencil" size={13} className="inline-block mr-1 -mt-0.5" /> Editar
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-gray-500 text-xs mb-1">Área Jurídica</p>
            {formData.legal_area ? (
              <span className={`inline-block px-2 py-1 rounded text-xs font-medium ${getBadgeStyle()}`}>
                {legalAreas.find(a => a.value === formData.legal_area)?.label || formData.legal_area}
              </span>
            ) : (
              <span className="text-gray-400 text-xs">Não definida</span>
            )}
          </div>

          <div>
            <p className="text-gray-500 text-xs mb-1">Situação</p>
            {formData.legal_situation ? (
              <span className="text-xs text-gray-100">
                {legalSituations.find(s => s.value === formData.legal_situation)?.label || formData.legal_situation}
              </span>
            ) : (
              <span className="text-gray-400 text-xs">Não definida</span>
            )}
          </div>

          <div>
            <p className="text-gray-500 text-xs mb-1">Status do Cliente</p>
            <span className={`inline-block px-2 py-1 rounded text-xs font-medium ${getBadgeStyle()}`}>
              {clientStatuses.find(s => s.value === formData.client_status)?.label || formData.client_status}
            </span>
          </div>

          <div>
            <p className="text-gray-500 text-xs mb-1">Prioridade</p>
            <span className={`inline-block px-2 py-1 rounded text-xs font-medium ${getBadgeStyle()}`}>
              {priorities.find(p => p.value === formData.priority)?.label || formData.priority}
            </span>
          </div>

          {formData.assigned_to && (
            <div className="col-span-2">
              <p className="text-gray-500 text-xs mb-1">Responsável</p>
              <span className="text-xs"><NavIcon name="user" size={12} className="inline-block mr-1 -mt-0.5 text-gray-500" />{formData.assigned_to}</span>
            </div>
          )}

          {formData.notes && (
            <div className="col-span-2">
              <p className="text-gray-400 text-xs mb-1">Observações</p>
              <p className="text-xs text-gray-100 bg-[#181A1B] p-2 rounded">{formData.notes}</p>
            </div>
          )}

          <div>
            <p className="text-gray-500 text-xs mb-1">Etapa do Funil</p>
            <span className="inline-block px-2 py-1 rounded bg-blue-100 text-blue-800 text-xs font-semibold">
              {getFunnelLabel(formData.funnel_stage)}
            </span>
          </div>

          <div>
            <p className="text-gray-500 text-xs mb-1">Origem</p>
            <span className="text-xs">{getSourceLabel(formData.source) || 'Não informada'}</span>
          </div>

          {formData.municipality && (
            <div>
              <p className="text-gray-500 text-xs mb-1">Município/UF</p>
              <span className="text-xs">{formData.municipality}{formData.state ? `/${formData.state}` : ''}</span>
            </div>
          )}

          {formData.agency && (
            <div>
              <p className="text-gray-500 text-xs mb-1">Órgão/Entidade</p>
              <span className="text-xs">{getAgencyLabel(formData.agency)}</span>
            </div>
          )}

          {formData.client_role && (
            <div>
              <p className="text-gray-500 text-xs mb-1">Papel do Cliente</p>
              <span className="text-xs">{getClientRoleLabel(formData.client_role)}</span>
            </div>
          )}

          {formData.case_type && (
            <div className="col-span-2">
              <p className="text-gray-500 text-xs mb-1">Tipo do Caso</p>
              <span className="text-xs font-medium">{formData.case_type}</span>
            </div>
          )}

          {formData.campaign && (
            <div>
              <p className="text-gray-500 text-xs mb-1">Campanha</p>
              <span className="text-xs">{formData.campaign}</span>
            </div>
          )}
        </div>

        {!conversation.archived && (
          <button
            onClick={handleArchive}
            className="w-full mt-2 px-3 py-2 bg-red-950/40 text-red-300 border border-red-800/60 rounded-lg text-sm hover:bg-red-900/60 font-semibold transition"
          >
            <NavIcon name="archive" size={14} className="inline-block mr-1 -mt-0.5" /> Arquivar Caso
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-[#1B1D1E] border border-white/[0.06] rounded-lg p-4 space-y-3">
      <div className="flex justify-between items-center">
        <h3 className="font-bold text-white flex items-center gap-1.5"><NavIcon name="pencil" size={15} /> Editar Classificação</h3>
        <button
          onClick={() => setEditing(false)}
          className="text-sm text-gray-400 hover:text-gray-100"
        >
          <NavIcon name="x" size={13} className="inline-block mr-1 -mt-0.5" /> Cancelar
        </button>
      </div>

      <div className="space-y-3">
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Área Jurídica</label>
          <select
            value={formData.legal_area}
            onChange={(e) => setFormData({ ...formData, legal_area: e.target.value })}
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">Selecione...</option>
            {legalAreas.map(area => (
              <option key={area.value} value={area.value}>{area.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Situação</label>
          <select
            value={formData.legal_situation}
            onChange={(e) => setFormData({ ...formData, legal_situation: e.target.value })}
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">Selecione...</option>
            {legalSituations.map(sit => (
              <option key={sit.value} value={sit.value}>{sit.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Status do Cliente</label>
          <select
            value={formData.client_status}
            onChange={(e) => setFormData({ ...formData, client_status: e.target.value })}
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {clientStatuses.map(status => (
              <option key={status.value} value={status.value}>{status.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Prioridade</label>
          <select
            value={formData.priority}
            onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {priorities.map(priority => (
              <option key={priority.value} value={priority.value}>{priority.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Responsável</label>
          <input
            type="text"
            value={formData.assigned_to}
            onChange={(e) => setFormData({ ...formData, assigned_to: e.target.value })}
            placeholder="Nome do advogado responsável"
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          <h4 className="font-semibold text-gray-100 mb-2 text-sm"><NavIcon name="funnel" size={13} className="inline-block mr-1 -mt-0.5" /> Funil de Atendimento</h4>
          <div>
            <label className="block text-xs font-semibold text-gray-300 mb-1">Etapa do Funil</label>
            <select
              value={formData.funnel_stage}
              onChange={(e) => setFormData({ ...formData, funnel_stage: e.target.value })}
              className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {funnelStages.map(stage => (
                <option key={stage.value} value={stage.value}>{stage.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          <h4 className="font-semibold text-gray-100 mb-2 text-sm"><NavIcon name="pin" size={13} className="inline-block mr-1 -mt-0.5" /> Segmentação</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">Município</label>
              <input
                type="text"
                value={formData.municipality}
                onChange={(e) => setFormData({ ...formData, municipality: e.target.value })}
                placeholder="Ex: Eunápolis"
                className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">UF</label>
              <input
                type="text"
                value={formData.state}
                onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                placeholder="Ex: BA"
                maxLength={2}
                className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 mt-3">
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">Órgão/Entidade</label>
              <select
                value={formData.agency}
                onChange={(e) => setFormData({ ...formData, agency: e.target.value })}
                className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Selecione...</option>
                {agencies.map(agency => (
                  <option key={agency.value} value={agency.value}>{agency.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">Papel do Cliente</label>
              <select
                value={formData.client_role}
                onChange={(e) => setFormData({ ...formData, client_role: e.target.value })}
                className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Selecione...</option>
                {clientRoles.map(clientRole => (
                  <option key={clientRole.value} value={clientRole.value}>{clientRole.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={formData.is_public_employee}
                onChange={(e) => setFormData({ ...formData, is_public_employee: e.target.checked })}
                className="w-4 h-4"
              />
              <span className="text-sm">Servidor público</span>
            </label>
          </div>
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          <h4 className="font-semibold text-gray-100 mb-2 text-sm"><NavIcon name="chart" size={13} className="inline-block mr-1 -mt-0.5" /> Marketing</h4>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">Origem</label>
              <select
                value={formData.source}
                onChange={(e) => setFormData({ ...formData, source: e.target.value })}
                className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Selecione...</option>
                {sources.map(source => (
                  <option key={source.value} value={source.value}>{source.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">Campanha</label>
              <input
                type="text"
                value={formData.campaign}
                onChange={(e) => setFormData({ ...formData, campaign: e.target.value })}
                placeholder="Ex: Aposentadoria 2026"
                className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Tipo do Caso</label>
          <input
            type="text"
            value={formData.case_type}
            onChange={(e) => setFormData({ ...formData, case_type: e.target.value })}
            placeholder="Ex: Demissão sem justa causa, Adicional de insalubridade"
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1">Observações Internas</label>
          <textarea
            value={formData.notes}
            onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
            placeholder="Anotações sobre o caso..."
            rows="3"
            className="w-full px-3 py-2 border border-[#2A2D2F] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          />
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full px-4 py-2 bg-nc-yellow text-nc-black rounded-lg font-bold hover:bg-yellow-400 disabled:opacity-50 transition"
        >
          {saving ? 'Salvando...' : <span className="inline-flex items-center gap-1.5"><NavIcon name="save" size={14} /> Salvar Classificação</span>}
        </button>
      </div>

      <ConfirmModal
        isOpen={confirmArchive}
        title="Arquivar caso"
        confirmText="Arquivar"
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => { setConfirmArchive(false); doArchive(); }}
      >
        <p>Deseja arquivar este caso? Ele ficará disponível para consulta, mas não aparecerá na lista principal.</p>
      </ConfirmModal>
    </div>
  );
}
