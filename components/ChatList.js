import { useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { formatPhone, getFirstName } from '../lib/formatters';
import { displayClientName } from '../lib/clientDisplay';
import { FUNNEL_STAGES, getFunnelStageShortLabel, getFunnelStageLabel, normalizeFunnelStage } from '../lib/funnelStages';
import { normalizeLegalArea } from '../lib/legalAreas';
import NavIcon from './NavIcons';

function getFilterCounts(conversations) {
  const counts = { all: 0, unread: 0, archived: 0 };
  for (const conv of conversations || []) {
    if (conv.archived) {
      counts.archived += 1;
    } else {
      counts.all += 1;
      if (conv.unread) {
        counts.unread += 1;
      }
    }
  }
  return counts;
}

const FILTERS = [
  { key: 'all', label: 'Tudo' },
  { key: 'unread', label: 'Não lidos' },
  { key: 'archived', label: 'Arquivados' }
];

const LEGAL_AREA_OPTIONS = [
  { value: '', label: 'Área' },
  { value: 'trabalhista', label: 'Trabalhista' },
  { value: 'administrativo', label: 'Administrativo' },
  { value: 'previdenciario', label: 'Previdenciário' },
  { value: 'civel', label: 'Cível' },
  { value: 'consumidor', label: 'Consumidor' }
];

export default function ChatList({ conversations, selectedConversation, onSelectConversation, loading, onNewConversation, onDeleteConversation, deletingId, onConversationUpdate }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeFilter, setActiveFilter] = useState('all');
  const [triageFilters, setTriageFilters] = useState({ legal_area: '', municipality: '', agency: '', client_role: '', funnel_stage: '' });

  const uniqueValues = (field) => {
    const values = [];
    conversations.forEach(c => {
      const v = c[field];
      if (v && !values.includes(v)) values.push(v);
    });
    return values.sort();
  };

  if (loading) {
    return (
      <div className="w-full h-full bg-[#181A1B] border-r border-white/[0.06] flex items-center justify-center">
        <p className="text-gray-400">Carregando conversas...</p>
      </div>
    );
  }

  const filterCounts = getFilterCounts(conversations);

  const filteredConversations = conversations
    .filter(conv => {
      if (activeFilter === 'unread') return conv.unread === true;
      if (activeFilter === 'archived') return conv.archived === true;
      return !conv.archived; // Tudo = ativas (não arquivadas)
    })
    .filter(conv => {
      if (triageFilters.legal_area && normalizeLegalArea(conv.legal_area) !== normalizeLegalArea(triageFilters.legal_area)) return false;
      if (triageFilters.municipality && conv.municipality !== triageFilters.municipality) return false;
      if (triageFilters.agency && conv.agency !== triageFilters.agency) return false;
      if (triageFilters.client_role && conv.client_role !== triageFilters.client_role) return false;
      if (triageFilters.funnel_stage && normalizeFunnelStage(conv.funnel_stage) !== triageFilters.funnel_stage) return false;
      return true;
    })
    .filter(conv => {
      const search = searchTerm.toLowerCase();
      return (
        conv.client_name?.toLowerCase().includes(search) ||
        conv.client_phone?.includes(search) ||
        conv.legal_area?.toLowerCase().includes(search) ||
        conv.case_type?.toLowerCase().includes(search)
      );
    })
    .sort((a, b) => {
      const aUnread = a.unread ? 1 : 0;
      const bUnread = b.unread ? 1 : 0;
      if (bUnread !== aUnread) return bUnread - aUnread;
      const aDate = new Date(a.updated_at || a.created_at || 0).getTime();
      const bDate = new Date(b.updated_at || b.created_at || 0).getTime();
      return bDate - aDate;
    });

  return (
    <div className="w-full h-full bg-[#181A1B] border-r border-white/[0.06] flex flex-col text-gray-100">
      <div className="p-4 border-b border-white/[0.06] bg-[#1B1D1E]">
        <div className="flex justify-between items-center mb-3">
          <h1 className="text-xl font-bold text-white">Conversas</h1>
          <div className="flex items-center gap-1.5">
            <button
              onClick={async () => {
                try {
                  await supabase.from('conversations').update({ unread: false }).eq('unread', true);
                  if (onConversationUpdate) onConversationUpdate();
                } catch (e) {
                  console.error('Erro ao marcar lidas:', e);
                }
              }}
              className="px-2 py-1 bg-[#1E2022] hover:bg-white/[0.08] text-gray-300 border border-white/[0.10] rounded text-[11px] font-medium transition inline-flex items-center gap-1"
              title="Marcar todas as conversas como lidas"
            >
              <NavIcon name="check-double" size={12} /> Lidas
            </button>
            <button
              onClick={onNewConversation}
              className="w-8 h-8 nc-btn-accent rounded-lg hover:brightness-110 flex items-center justify-center text-xl font-bold transition shadow-sm"
              title="Nova conversa"
            >
              <NavIcon name="plus" size={16} />
            </button>
          </div>
        </div>
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Pesquisar..."
          className="nc-input"
        />
        <div className="flex gap-2 mt-3">
          {FILTERS.map(filter => (
            <button
              key={filter.key}
              onClick={() => setActiveFilter(filter.key)}
              className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition border ${
                activeFilter === filter.key
                  ? 'nc-btn-accent shadow-sm'
                  : 'bg-[#1E2022] text-gray-300 border-white/[0.10] hover:border-[var(--office-accent-border)] hover:text-white'
              }`}
              aria-label={`${filter.label} (${filterCounts[filter.key] || 0})`}
            >
              {filter.label}
              <sup className="text-[10px] ml-0.5 align-super font-normal">
                {filterCounts[filter.key] || 0}
              </sup>
            </button>
          ))}
        </div>

        {/* Filtros de triagem jurídica */}
        <div className="grid grid-cols-2 gap-2 mt-3">
          <select
            value={triageFilters.legal_area}
            onChange={(e) => setTriageFilters({ ...triageFilters, legal_area: e.target.value })}
            className="w-full px-2 py-1.5 bg-[#1E2022] border border-white/[0.10] rounded-lg text-xs text-gray-200 focus:outline-none focus:border-[var(--office-accent)]"
          >
            {LEGAL_AREA_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <select
            value={triageFilters.municipality}
            onChange={(e) => setTriageFilters({ ...triageFilters, municipality: e.target.value })}
            className="w-full px-2 py-1.5 bg-[#1E2022] border border-white/[0.10] rounded-lg text-xs text-gray-200 focus:outline-none focus:border-[var(--office-accent)]"
          >
            <option value="">Município</option>
            {uniqueValues('municipality').map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>

          <select
            value={triageFilters.agency}
            onChange={(e) => setTriageFilters({ ...triageFilters, agency: e.target.value })}
            className="w-full px-2 py-1.5 bg-[#1E2022] border border-white/[0.10] rounded-lg text-xs text-gray-200 focus:outline-none focus:border-[var(--office-accent)]"
          >
            <option value="">Órgão</option>
            {uniqueValues('agency').map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>

          <select
            value={triageFilters.client_role}
            onChange={(e) => setTriageFilters({ ...triageFilters, client_role: e.target.value })}
            className="w-full px-2 py-1.5 bg-[#1E2022] border border-white/[0.10] rounded-lg text-xs text-gray-200 focus:outline-none focus:border-[var(--office-accent)]"
          >
            <option value="">Papel</option>
            {uniqueValues('client_role').map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>

          <select
            value={triageFilters.funnel_stage}
            onChange={(e) => setTriageFilters({ ...triageFilters, funnel_stage: e.target.value })}
            className="w-full px-2 py-1.5 bg-[#1E2022] border border-white/[0.10] rounded-lg text-xs text-gray-200 focus:outline-none focus:border-[var(--office-accent)]"
            title="Filtrar por etapa do funil"
            data-testid="funnel-stage-filter"
          >
            <option value="">Etapa do funil</option>
            {FUNNEL_STAGES.map(stage => (
              <option key={stage.id} value={stage.id}>{stage.label}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {filteredConversations.length === 0 ? (
          <div className="p-4 text-center text-gray-400 text-sm">
            {searchTerm ? 'Nenhuma conversa encontrada' : 'Nenhuma conversa ainda'}
          </div>
        ) : (
          filteredConversations.map((conv) => (
            <div
              key={conv.id}
              onClick={() => onSelectConversation(conv)}
              className={`px-3 py-2.5 border-b border-white/[0.04] cursor-pointer transition relative ${
                selectedConversation?.id === conv.id
                  ? 'bg-[#1E2022] before:absolute before:left-0 before:top-0 before:bottom-0 before:w-1 before:bg-[var(--office-accent)] shadow-sm'
                  : `${conv.unread ? 'bg-[var(--office-btn-soft-bg)]' : ''} hover:bg-[#1E2022]/60 ${conv.client_status === 'spam' ? 'bg-red-950/20' : ''}`
              }`}
            >
              <div className="flex justify-between items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <p className={`text-sm truncate ${
                      selectedConversation?.id === conv.id
                        ? 'text-white font-bold'
                        : conv.unread
                          ? 'text-[var(--office-accent-fg)] font-bold'
                          : 'text-gray-100 font-semibold'
                    }`}>
                      {displayClientName(conv, { formatPhone, firstName: getFirstName })}
                    </p>
                    <span className="text-xs text-gray-400 whitespace-nowrap">
                      {(() => {
                        const now = new Date();
                        const updated = new Date(conv.updated_at);
                        const diffMinutes = Math.floor((now - updated) / (1000 * 60));

                        if (diffMinutes < 1) return 'Agora';
                        if (diffMinutes < 60) return `${diffMinutes}m`;
                        if (diffMinutes < 1440) return `${Math.floor(diffMinutes / 60)}h`;
                        return updated.toLocaleDateString('pt-BR');
                      })()}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-0.5 mb-1">
                    {conv.client_status === 'spam' && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-950/50 text-red-300 border border-red-800/60 font-semibold inline-flex items-center gap-1" data-testid="spam-badge">
                        <NavIcon name="ban" size={10} /> Telemarketing
                      </span>
                    )}
                    <span
                      className="text-[9px] px-1 py-0.5 rounded bg-[#181A1B] text-gray-300 border border-white/[0.06]"
                      title={getFunnelStageLabel(conv.funnel_stage)}
                      data-testid="funnel-stage-badge"
                    >
                      {getFunnelStageShortLabel(conv.funnel_stage)}
                    </span>
                    {conv.legal_area && (
                      <span className="text-[9px] px-1 py-0.5 rounded bg-[#181A1B] text-gray-300 border border-white/[0.06]">
                        {conv.legal_area}
                      </span>
                    )}
                    {conv.case_type && (
                      <span className="text-[9px] px-1 py-0.5 rounded bg-[#181A1B] text-gray-300 border border-white/[0.06]">
                        {conv.case_type}
                      </span>
                    )}
                  </div>
                  <p className={`text-xs truncate mt-0.5 ${conv.unread ? 'text-gray-300 font-semibold' : 'text-gray-400'}`}>
                    {conv.last_msg?.[0]?.text || 'Sem mensagens'}
                  </p>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {/* Status de leitura: sutil = lido, destaque = não lido */}
                  <span
                    className={`inline-flex items-center ${conv.unread ? 'text-[var(--office-accent-fg)]' : 'text-gray-500'}`}
                    title={conv.unread ? 'Não lido' : 'Lido'}
                  >
                    <NavIcon name="check-double" size={15} strokeWidth={conv.unread ? 2.6 : 1.75} />
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteConversation(conv);
                    }}
                    disabled={deletingId === conv.id}
                    className="text-gray-400 hover:text-red-500 text-xs transition inline-flex items-center"
                    title="Excluir conversa"
                  >
                    {deletingId === conv.id ? '...' : <NavIcon name="trash" size={13} />}
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
