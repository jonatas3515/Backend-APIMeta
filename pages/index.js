import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { supabase } from '../lib/supabaseClient';
import { useRouter } from 'next/router';
import { apiJson } from '../lib/apiClient';
import ChatList from '../components/ChatList';
import ChatWindow from '../components/ChatWindow';
import ClientsList from '../components/ClientsList';
import CustomerProfilePanel from '../components/CustomerProfilePanel';
import FunnelKanban from '../components/FunnelKanban';
import SettingsPanel from '../components/SettingsPanel';
import CasesPanel from '../components/CasesPanel';
import ModelsAndRoutinesPanel from '../components/ModelsAndRoutinesPanel';
import ProcessTriagePanel from '../components/ProcessTriagePanel';
import FeeAdminPanel from '../components/FeeAdminPanel';
import OfficeAIAssistant from '../components/OfficeAIAssistant';
import KnowledgeBaseManager from '../components/KnowledgeBaseManager';
import { resolveLegacyQuery, buildInternalUrl } from '../lib/router';
import { officeThemeVars, normalizeThemeColor } from '../lib/officeTheme';
import NavIcon from '../components/NavIcons';
import { NAV_ITEMS } from '../lib/tabResolver';
import Login from '../components/Login';
import LandingPage from '../components/LandingPage';
import ExecutiveDashboard from '../components/ExecutiveDashboard';
import PrioridadesPanel from '../components/PrioridadesPanel';
import TarefasPanel from '../components/TarefasPanel';
import MonthlyCalendarPanel from '../components/MonthlyCalendarPanel';
import RelatoriosPanel from '../components/RelatoriosPanel';
import Setup from './setup';
import { useAuth } from '../lib/useAuth';
import { useThemeMode, applyThemeMode } from '../lib/themeMode';
import useAreaFilter from '../hooks/useAreaFilter';
import { normalizeLegalArea } from '../lib/legalAreas';
import Head from 'next/head';
import Sidebar from '../components/Sidebar';
import ConfirmModal from '../components/ConfirmModal';
import { useToast } from '../lib/useToast';
import AreaFilterSelector from '../components/AreaFilterSelector';
import ActiveFilterBanner from '../components/ActiveFilterBanner';
import NotificationPermissionPrompt from '../components/NotificationPermissionPrompt';
import FeatureGate from '../components/FeatureGate';
import NotificationBell from '../components/NotificationBell';
import NotificationPanel from '../components/NotificationPanel';
import { NotificationProvider } from '../components/NotificationProvider';
import { maybeNotify, getPermission, isSupported } from '../lib/notifications';
import { getAuthHeaders } from '../lib/api';
import { normalizePhoneForMatch } from '../lib/formatters';
import { isTrialExpired, canAccessFeature } from '../lib/plans';
import TrialExpiredBlocker from '../components/TrialExpiredBlocker';
import UserRoleBadge from '../components/UserRoleBadge';
import BetaFeedbackBanner from '../components/BetaFeedbackBanner';
import OfficeSupportPanel from '../components/OfficeSupportPanel';
import SubscriptionModal from '../components/SubscriptionModal';
import { DEFAULT_OFFICE_ID } from '../lib/officeContext';

export default function Home() {
  const { addToast } = useToast();
  const router = useRouter();
  const [pendingDeleteConv, setPendingDeleteConv] = useState(null); // conversation
  const [conversations, setConversations] = useState([]);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [supabaseReady, setSupabaseReady] = useState(false);
  const [activeTab, setActiveTab] = useState('chat');
  const [showLogin, setShowLogin] = useState(false);

  // ?login=1 abre a tela de login direto (usado pelo botao Entrar da /landing)
  useEffect(() => {
    if (router.isReady && router.query.login) setShowLogin(true);
  }, [router.isReady, router.query]);
  const [chatView, setChatView] = useState('conversas');
  const [modelsRoutinesView, setModelsRoutinesView] = useState('templates');
  const [configView, setConfigView] = useState('users');
  const [feeView, setFeeView] = useState('services');
  const [selectedClient, setSelectedClient] = useState(null);
  const [isClientProfileOpen, setIsClientProfileOpen] = useState(false);
  const [casesNotice, setCasesNotice] = useState(null);
  const lastProcessedAsPath = useRef('');
  const lastConversationQuery = useRef(null);
  const { authUser, profile, loading: authLoading, signOut, canAccess, isMaster } = useAuth();
  const { themeMode, toggleThemeMode } = useThemeMode();

  // Landing/login permanecem sempre no tema escuro
  useEffect(() => {
    if (!authUser && !authLoading) applyThemeMode('dark');
  }, [authUser, authLoading]);
  const { selectedArea, setSelectedArea } = useAreaFilter();
  const [showNewConvModal, setShowNewConvModal] = useState(false);
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [startingConversation, setStartingConversation] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [showNotifPrompt, setShowNotifPrompt] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState(null);
  const [isNotificationPanelOpen, setIsNotificationPanelOpen] = useState(false);
  const [triageMovementId, setTriageMovementId] = useState(null);
  const notificationBellRef = useRef(null);

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      setLoading(false);
      return;
    }

    setSupabaseReady(true);

    if (authUser) {
      fetchConversations();
    }

    const subscription = supabase
      .channel('conversations')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        (payload) => {
          fetchConversations();
        }
      )
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [authUser]);

  // Mantém a conversa selecionada sincronizada com o array de conversas
  useEffect(() => {
    if (selectedConversation && conversations.length > 0) {
      const updated = conversations.find(c => c.id === selectedConversation.id);
      if (updated && updated !== selectedConversation) {
        setSelectedConversation(updated);
      }
    }
  }, [conversations]);

  // Busca preferências de notificação e agenda prompt de permissão
  useEffect(() => {
    if (!authUser || !profile) return;

    const load = async () => {
      try {
        const data = await apiJson('/api/notification-preferences', { method: 'GET' });
        setNotifPrefs(data || {});

        if (isSupported() && getPermission() === 'default' && (!data || !data.ask_again_after || new Date(data.ask_again_after) < new Date())) {
          setShowNotifPrompt(true);
        }
      } catch (e) {
        console.error('[NOTIFICATIONS] Erro ao carregar preferências:', e);
      }
    };

    load();
  }, [authUser, profile]);

  // O filtro global inicia em "Todas as áreas" (vazio).
  // A preferência é controlada pelo AreaFilterContext + localStorage.
  // Aqui salvamos a preferência normalizada no perfil sem forçar um fallback.
  useEffect(() => {
    if (!authUser || !profile) return;
    if (selectedArea === (profile.preferred_legal_area ? normalizeLegalArea(profile.preferred_legal_area) : '')) return;

    const save = async () => {
      try {
        await apiJson('/api/user-preferences', { method: 'PATCH', body: JSON.stringify({ preferred_legal_area: normalizeLegalArea(selectedArea) }) });
      } catch (e) {
        console.error('[AREA-FILTER] Erro ao salvar preferência:', e);
      }
    };

    save();
  }, [selectedArea, authUser, profile]);

  // Realtime: novas mensagens (conversations.unread)
  useEffect(() => {
    if (!authUser || !profile || !notifPrefs) return;

    const channel = supabase
      .channel('conversations-notifications')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        (payload) => {
          const conv = payload.new;
          if (!conv || !conv.unread || !notifPrefs.enabled || !notifPrefs.notify_messages) return;

          // Admin/advogado recebem também conversas ainda não atribuídas
          // (novos leads chegam com assigned_user_id = null). Estagiário
          // só é notificado do que está atribuído a ele.
          const isAssignedToMe = conv.assigned_user_id === profile.id;
          const canSee = (profile.role === 'admin' || profile.role === 'advogado')
            ? (!conv.assigned_user_id || isAssignedToMe)
            : isAssignedToMe;
          if (!canSee) return;

          const clientName = conv.client_name || 'Cliente';
          maybeNotify({
            title: 'Nova mensagem no WhatsApp',
            body: `${clientName} enviou uma mensagem`,
            tag: `msg-${conv.id}`,
            preferences: notifPrefs,
            onClick: () => {
              setSelectedConversation(conv);
              setActiveTab('chat');
              if (typeof window !== 'undefined') {
                window.history.pushState(null, '', `/?tab=chat&conversation=${conv.id}`);
              }
            }
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [authUser, profile, notifPrefs]);

  const handleTabChange = (newTab, extra = '') => {
    setActiveTab(newTab);
    const viewMatch = /[?&]view=([^&]+)/.exec(extra || '');
    if (newTab === 'fee-services' && viewMatch) setFeeView(viewMatch[1]);
    try {
      localStorage.setItem('jusjnc_active_tab', newTab);
    } catch (e) {}
    if (typeof window !== 'undefined') {
      const newUrl = buildInternalUrl({ tab: newTab }) + (extra || '');
      window.history.pushState(null, '', newUrl);
    }
  };

  const [officeThemeColor, setOfficeThemeColor] = useState('yellow');
  useEffect(() => {
    setOfficeThemeColor(normalizeThemeColor(profile?.office?.theme_color));
  }, [profile?.office?.theme_color]);
  useEffect(() => {
    const handler = (event) => {
      const office = event?.detail?.office || event?.detail;
      if (office?.theme_color) setOfficeThemeColor(normalizeThemeColor(office.theme_color));
    };
    window.addEventListener('nc:office-updated', handler);
    return () => window.removeEventListener('nc:office-updated', handler);
  }, []);

  // Modal "Planos e Assinatura" montado aqui (dentro de .nc-internal, fora da
  // sidebar .nc-keep-dark) para o Modo Claro aplicar as superfícies claras.
  useEffect(() => {
    const openSub = () => setShowSubscriptionModal(true);
    window.addEventListener('nc:open-subscription', openSub);
    return () => window.removeEventListener('nc:open-subscription', openSub);
  }, []);

  // Expõe os tokens do tema também no :root para conteúdo via Portal
  // (ex.: painel de notificações montado em document.body, fora de .nc-internal)
  useEffect(() => {
    const vars = officeThemeVars(officeThemeColor);
    const root = document.documentElement;
    Object.entries(vars).forEach(([key, value]) => root.style.setProperty(key, value));
  }, [officeThemeColor]);

  const isTabAllowed = (tab, view) => {
    if (authLoading || (authUser && !profile)) return true;
    if (!tab) return true;
    if (tab === 'users' || tab === 'profile') {
      return view === 'profile' ? canAccess('estagiario') : canAccess('advogado');
    }
    // Aba "IA": para estagiário só aparece se o escritório tiver o recurso
    // contratado (profissional/enterprise conforme a feature rag_custom).
    if (tab === 'ai_assistant' && profile?.role === 'estagiario' && !profile?.is_master
      && !canAccessFeature(profile?.office?.plan, 'rag_custom', profile?.office)) {
      return false;
    }
    // Aba "Suporte": restrita a admin/advogado de escritórios assinantes.
    if (tab === 'support') {
      return Boolean(
        canAccess('advogado')
        && !profile?.is_master
        && profile?.office?.id
        && profile.office.id !== DEFAULT_OFFICE_ID
      );
    }
    const nav = NAV_ITEMS.find((item) => item.key === tab);
    return nav ? canAccess(nav.minRole) : false;
  };

  const getSafeTab = () => {
    if (canAccess('estagiario')) return 'chat';
    return 'chat';
  };

  // Processa tab/view e redirecionamentos legados de forma reativa
  useEffect(() => {
    if (!router.isReady) return;
    // Se a autenticação ainda estiver carregando, aguarda antes de validar permissões ou redirecionar
    if (authLoading || (authUser && !profile)) return;

    const asPath = router.asPath;
    if (asPath === lastProcessedAsPath.current) return;

    const resolved = resolveLegacyQuery(router.query);
    let {
      tab,
      view,
      caseId,
      caseView,
      redirectTo,
      notice,
      newConversation,
      movementId,
    } = resolved;

    // Sempre que entrar sem tab especificada (ex: raiz puro '/'), abre a aba Chat como boas-vindas para todos os membros
    if (!tab) {
      tab = 'chat';
    }

    // Aplica redirecionamento legado sem loop
    if (redirectTo && redirectTo !== asPath && typeof window !== 'undefined') {
      window.history.replaceState(null, '', redirectTo);
    }

    // Valida permissões
    if (!isTabAllowed(tab, view)) {
      tab = getSafeTab();
      view = undefined;
      caseId = undefined;
      caseView = undefined;
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', buildInternalUrl({ tab }));
      }
    }

    if (tab) {
      setActiveTab(tab);
    }
    setCasesNotice(notice || null);
    setTriageMovementId(movementId || null);

    if (tab === 'chat' && view) {
      setChatView(view === 'clientes' ? 'clientes' : 'conversas');
    }

    if (tab === 'models-routines' && view) {
      setModelsRoutinesView(view);
    }

    if (tab === 'users' && view) {
      setConfigView(view);
    }

    if (tab === 'fee-services' && view) {
      setFeeView(view);
    }

    if (tab === 'chat' && newConversation) {
      setShowNewConvModal(true);
      setSelectedConversation(null);
      const query = { ...router.query };
      delete query.new;
      query.tab = 'chat';
      delete query.conversationId;
      delete query.conversation;
      router.replace({ pathname: router.pathname, query }, undefined, { shallow: true });
    }

    lastProcessedAsPath.current = asPath;
  }, [router.isReady, router.asPath, profile?.role, authLoading, authUser]);

  // Seleciona conversa a partir da query string quando os dados estiverem carregados
  useEffect(() => {
    if (!router.isReady) return;
    const conversationId = router.query.conversationId || router.query.conversation;
    if (conversationId && conversations.length > 0) {
      if (lastConversationQuery.current !== conversationId) {
        const conv = conversations.find((c) => c.id === conversationId);
        if (conv) {
          setSelectedConversation(conv);
          setActiveTab('chat');
          if (conv.unread) {
            supabase
              .from('conversations')
              .update({ unread: false })
              .eq('id', conv.id)
              .then(({ error }) => {
                if (error) {
                  console.error('[FRONTEND] Erro ao marcar como lida:', error);
                } else {
                  setConversations(prev => prev.map(c =>
                    c.id === conv.id ? { ...c, unread: false } : c
                  ));
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('nc:conversation-read'));
                  }
                }
              });
          }
        }
        lastConversationQuery.current = conversationId;
      }
    }
  }, [router.isReady, router.query.conversationId, router.query.conversation, conversations]);

  const fetchConversations = async () => {
    try {
      const { data, error } = await supabase
        .from('conversations')
        .select('*, last_msg:messages(created_at, text)')
        .order('created_at', { referencedTable: 'last_msg', ascending: false })
        .limit(1, { referencedTable: 'last_msg' })
        .order('unread', { ascending: false })
        .order('updated_at', { ascending: false });

      if (error) {
        console.error('[FRONTEND] Erro ao buscar conversas:', error);
        throw error;
      }

      setConversations(data || []);
      setLoading(false);
    } catch (error) {
      console.error('[FRONTEND] Erro ao buscar conversas:', error);
      setLoading(false);
    }
  };

  const handleLogin = () => {
    // Novo login sempre abre na aba Chat (Conversas); o replace limpa ?tab=
    // herdado da sessão anterior tanto da URL quanto do estado do router.
    setActiveTab('chat');
    setChatView('conversas');
    if (router.asPath !== '/') {
      router.replace('/', undefined, { shallow: true });
    }
    fetchConversations();
  };

  const handleLogout = async () => {
    setActiveTab('chat');
    setChatView('conversas');
    await signOut();
  };

  const handleDeleteConversation = (conv) => setPendingDeleteConv(conv);

  const doDeleteConversation = async (conv) => {
    setDeletingId(conv.id);
    try {
      // Deleta mensagens primeiro (CASCADE faz isso, mas por segurança)
      await supabase
        .from('messages')
        .delete()
        .eq('conversation_id', conv.id);

      // Deleta a conversa
      await supabase
        .from('conversations')
        .delete()
        .eq('id', conv.id);

      setConversations(conversations.filter(c => c.id !== conv.id));
      if (selectedConversation?.id === conv.id) {
        setSelectedConversation(null);
      }
    } catch (error) {
      console.error('Erro ao excluir conversa:', error);
      addToast('Erro ao excluir conversa', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleStartConversation = async (e) => {
    e.preventDefault();
    if (!newPhone.trim()) return;

    setStartingConversation(true);
    try {
      // Normaliza o telefone (ignora 9 opcional no mesmo DDD)
      const phone = newPhone.replace(/\D/g, '');
      const phoneNormalized = normalizePhoneForMatch(phone);

      // Busca conversa existente mais antiga com esse número normalizado
      const { data: existing, error: searchError } = await supabase
        .from('conversations')
        .select('*')
        .eq('client_phone_normalized', phoneNormalized)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      let targetConversation = existing;

      if (searchError) throw searchError;

      if (!targetConversation) {
        // Cria nova conversa
        const { data: conversation, error: convError } = await supabase
          .from('conversations')
          .insert({
            client_phone: phone,
            client_phone_normalized: phoneNormalized,
            client_name: newName.trim() || 'Novo contato',
            status: 'open',
            mode: 'human',
            unread: false,
            archived: false
          })
          .select()
          .single();

        if (convError) {
          // Conflito de telefone único: busca a existente
          if (convError.code === '23505') {
            const { data: existingAfter } = await supabase
              .from('conversations')
              .select('*')
              .eq('client_phone_normalized', phoneNormalized)
              .order('created_at', { ascending: true })
              .limit(1)
              .single();
            targetConversation = existingAfter;
          } else {
            throw convError;
          }
        } else {
          targetConversation = conversation;
        }
      }

      if (!targetConversation) throw new Error('Não foi possível localizar ou criar a conversa');

      // Envia mensagem inicial se houver texto
      if (newMessage.trim() && targetConversation?.id) {
        const { data: authData } = await supabase.auth.getSession();
        const headers = authData?.session?.access_token 
          ? { Authorization: `Bearer ${authData.session.access_token}` }
          : {};
        await axios.post('/api/send-message', {
          conversation_id: targetConversation.id,
          text: newMessage,
          media_url: null,
          media_type: null
        }, { headers });
      }

      if (!convError) {
        setConversations([conversation, ...conversations]);
      } else {
        fetchConversations();
      }
      setSelectedConversation(targetConversation);
      setShowNewConvModal(false);
      setNewPhone('');
      setNewName('');
      setNewMessage('');
      setActiveTab('chat');
    } catch (error) {
      console.error('Erro ao iniciar conversa:', error);
      addToast('Erro ao iniciar conversa: ' + error.message, 'error');
    } finally {
      setStartingConversation(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-nc-surface">
        <p className="text-nc-text-secondary">Carregando...</p>
      </div>
    );
  }

  if (!authUser) {
    return showLogin
      ? <Login onLogin={handleLogin} />
      : <LandingPage onOpenLogin={() => setShowLogin(true)} />;
  }

  if (!supabaseReady) {
    return <Setup />;
  }

  // Bloqueio automático caso o período de teste grátis tenha expirado
  if (!isMaster?.() && isTrialExpired(profile?.office)) {
    return <TrialExpiredBlocker office={profile?.office} profile={profile} onSignOut={signOut} />;
  }

  return (
    <>
      <Head>
        <title>{`${profile?.office?.name || 'JusJNC'} - Gestão Jurídica`}</title>
        <link rel="icon" href="/Logo transparente.png" />
      </Head>
      
      <div className="nc-internal flex flex-col md:flex-row h-screen bg-[#181A1B] text-gray-100 overflow-hidden" style={officeThemeVars(officeThemeColor)}>
        <Sidebar activeTab={activeTab} onChangeTab={handleTabChange} />

        {/* Conteúdo principal */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#181A1B]">
          <header className="flex items-center px-2 sm:px-3 py-2 bg-[#1B1D1E] border-b-0 z-10 gap-1.5 sm:gap-2 relative overflow-x-auto scrollbar-none text-white">
            {profile?.office?.logo_url ? (
              <Image src={profile.office.logo_url} alt={profile.office.name || 'Logo'} width={100} height={28} className="md:hidden h-7 w-auto max-w-[100px] object-contain flex-shrink-0 rounded" />
            ) : (
              <h1 className="md:hidden text-base font-bold flex-shrink-0 text-white">{profile?.office?.name?.slice(0, 15) || 'JusJNC'}</h1>
            )}
            {activeTab === 'chat' && (
              <div className="flex gap-1 bg-gray-900/60 p-1 rounded-lg text-xs font-medium border border-white/[0.06]">
                <button
                  onClick={() => setChatView('conversas')}
                  className={`px-3 py-1 rounded transition inline-flex items-center gap-1.5 ${
                    chatView === 'conversas'
                      ? 'nc-btn-accent font-bold shadow-sm'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <NavIcon name="chat" size={14} /> Conversas
                </button>
                <button
                  onClick={() => setChatView('clientes')}
                  className={`px-3 py-1 rounded transition inline-flex items-center gap-1.5 ${
                    chatView === 'clientes'
                      ? 'nc-btn-accent font-bold shadow-sm'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <NavIcon name="people" size={14} /> Clientes
                </button>
              </div>
            )}
            <div className="flex-1" />
            <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
              <UserRoleBadge role={profile?.role} isMaster={isMaster?.()} className="hidden sm:inline-flex" />
              {isMaster?.() && (
                <button
                  onClick={() => router.push('/admin')}
                  className="nc-btn-admin bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs transition"
                  data-testid="header-admin-btn"
                >
                  Painel Admin
                </button>
              )}
              <button
                onClick={() => {
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('nc:open-global-search'));
                  }
                }}
                className="md:hidden p-2 text-gray-400 hover:text-white rounded-full hover:bg-white/[0.08] transition"
                title="Buscar"
              >
                <NavIcon name="search" size={16} />
              </button>
              <button
                onClick={toggleThemeMode}
                className="p-2 text-gray-400 hover:text-white rounded-full hover:bg-white/[0.08] transition"
                title={themeMode === 'dark' ? 'Tema claro' : 'Tema escuro'}
                aria-label={themeMode === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
                data-testid="theme-toggle"
                suppressHydrationWarning
              >
                <NavIcon name={themeMode === 'dark' ? 'sun' : 'moon'} size={16} />
              </button>
              <AreaFilterSelector compact />
              <NotificationProvider>
                <NotificationBell
                  ref={notificationBellRef}
                  userId={authUser?.id}
                  userRole={profile?.role}
                  onOpen={() => setIsNotificationPanelOpen((v) => !v)}
                />
                <NotificationPanel
                  isOpen={isNotificationPanelOpen}
                  onClose={() => setIsNotificationPanelOpen(false)}
                  userId={authUser?.id}
                  userRole={profile?.role}
                  triggerRef={notificationBellRef}
                />
              </NotificationProvider>
            </div>
          </header>
          <BetaFeedbackBanner office={profile?.office} isMaster={isMaster?.()} role={profile?.role} />
          <ActiveFilterBanner />
          <main className={`flex-1 flex flex-col ${activeTab === 'chat' ? 'md:flex-row md:overflow-hidden' : 'overflow-y-auto'} relative min-h-0 pb-16 md:pb-0 w-full min-w-0 max-w-full overflow-x-hidden`}>
          {activeTab === 'chat' ? (
            <>
              {chatView === 'conversas' ? (
                <>
                  <div
                    className={`${
                      selectedConversation ? 'hidden md:flex' : 'flex'
                    } w-full md:w-80 flex-shrink-0 h-full`}
                  >
                    <ChatList
                      conversations={conversations}
                      selectedConversation={selectedConversation}
                      onSelectConversation={async (conv) => {
                        setSelectedConversation(conv);
                        if (conv.unread) {
                          const { error } = await supabase
                            .from('conversations')
                            .update({ unread: false })
                            .eq('id', conv.id);

                          if (error) {
                            console.error('[FRONTEND] Erro ao marcar como lida:', error);
                          } else {
                            setConversations(prev => prev.map(c =>
                              c.id === conv.id ? { ...c, unread: false } : c
                            ));
                          }
                        }
                      }}
                      loading={loading}
                      onNewConversation={() => setShowNewConvModal(true)}
                      onDeleteConversation={handleDeleteConversation}
                      deletingId={deletingId}
                      onConversationUpdate={fetchConversations}
                    />
                  </div>
                  {selectedConversation && (
                    <div className="w-full md:flex-1 h-full flex flex-col">
                      <ChatWindow
                        conversation={selectedConversation}
                        onConversationUpdate={fetchConversations}
                        onBack={() => setSelectedConversation(null)}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="flex-1 h-[calc(100vh-120px)] md:h-[calc(100vh-80px)] flex flex-col overflow-hidden bg-[#181A1B] text-gray-100">
                  <ClientsList
                    onSelectClient={(client) => {
                      setSelectedClient(client);
                      setIsClientProfileOpen(true);
                    }}
                  />
                </div>
              )}
              {isClientProfileOpen && selectedClient && (
                <CustomerProfilePanel
                  conversation={selectedClient}
                  isOpen={isClientProfileOpen}
                  onClose={() => setIsClientProfileOpen(false)}
                  onConversationUpdate={fetchConversations}
                />
              )}
            </>
          ) : activeTab === 'dashboard' ? (
            <ExecutiveDashboard onNavigateTab={(tab, extra) => handleTabChange(tab, extra)} />
          ) : activeTab === 'priorities' ? (
            <PrioridadesPanel />
          ) : activeTab === 'tasks' ? (
            <TarefasPanel />
          ) : activeTab === 'monthly-calendar' || activeTab === 'agenda' ? (
            <MonthlyCalendarPanel initialView={activeTab === 'agenda' ? 'agenda' : 'calendar'} />
          ) : activeTab === 'reports' ? (
            <FeatureGate feature="fee_reports" title="Relatórios Financeiros e Honorários" requiredPlan="Profissional">
              <RelatoriosPanel />
            </FeatureGate>
          ) : activeTab === 'funnel' ? (
            <FunnelKanban
              conversations={conversations}
              onSelectConversation={(conv) => {
                setSelectedConversation(conv);
                setActiveTab('chat');
              }}
            />
          ) : activeTab === 'triage' ? (
            <FeatureGate feature="triage_ai" title="Triagem Automática por IA" requiredPlan="Enterprise">
              <ProcessTriagePanel movementId={triageMovementId} profile={profile} />
            </FeatureGate>
          ) : activeTab === 'cases' ? (
            <CasesPanel notice={casesNotice} />
          ) : activeTab === 'models-routines' ? (
            <FeatureGate feature="document_generator" title="Modelos e Rotinas Jurídicas" requiredPlan="Profissional">
              <ModelsAndRoutinesPanel userRole={profile?.role} />
            </FeatureGate>
          ) : activeTab === 'ai_assistant' ? (
            <FeatureGate feature="rag_custom" title="Assistente Jurídico com IA" requiredPlan="Enterprise">
              <OfficeAIAssistant />
            </FeatureGate>
          ) : activeTab === 'knowledge' ? (
            <FeatureGate feature="rag_custom" title="Base de Conhecimento RAG" requiredPlan="Enterprise">
              <KnowledgeBaseManager />
            </FeatureGate>
          ) : activeTab === 'fee-services' ? (
            <FeatureGate feature="fee_reports" title="Tabelas e Catálogo de Honorários" requiredPlan="Profissional">
              <FeeAdminPanel initialView={feeView} />
            </FeatureGate>
          ) : activeTab === 'support' ? (
            <OfficeSupportPanel />
          ) : activeTab === 'users' ? (
            <SettingsPanel initialView={configView} />
          ) : null}
        </main>

        <SubscriptionModal open={showSubscriptionModal} onClose={() => setShowSubscriptionModal(false)} />
      </div>

        {/* Modal de nova conversa */}
        {showNotifPrompt && (
          <NotificationPermissionPrompt
            profile={profile}
            onClose={() => setShowNotifPrompt(false)}
            onUpdate={async () => {
              try {
                const data = await apiJson('/api/notification-preferences', { method: 'GET' });
                setNotifPrefs(data || {});
              } catch (e) {
                console.error('[NOTIFICATIONS] Erro ao recarregar preferências:', e);
              }
            }}
          />
        )}

        {showNewConvModal && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-[#1B1D1E] rounded-xl p-6 w-full max-w-md shadow-2xl border border-white/[0.06] text-gray-100">
              <h2 className="text-lg font-bold mb-4 text-white">Iniciar conversa</h2>
              <form onSubmit={handleStartConversation} className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-nc-text-secondary mb-1">Número do WhatsApp</label>
                  <input
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="5573999999999"
                    className="nc-input"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-nc-text-secondary mb-1">Nome (opcional)</label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Nome do contato"
                    className="nc-input"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-nc-text-secondary mb-1">Mensagem inicial (opcional)</label>
                  <textarea
                    value={newMessage}
                    onChange={(e) => setNewMessage(e.target.value)}
                    placeholder="Olá, tudo bem?"
                    className="nc-input resize-none"
                    rows="3"
                  />
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowNewConvModal(false)}
                    className="nc-btn flex-1"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={startingConversation}
                    className="nc-btn-primary flex-1 disabled:opacity-50"
                  >
                    {startingConversation ? 'Iniciando...' : 'Iniciar'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <ConfirmModal
          isOpen={!!pendingDeleteConv}
          title="Excluir conversa"
          confirmText="Excluir"
          loading={!!deletingId}
          onCancel={() => setPendingDeleteConv(null)}
          onConfirm={() => {
            const conv = pendingDeleteConv;
            setPendingDeleteConv(null);
            doDeleteConversation(conv);
          }}
        >
          <p>Tem certeza que deseja excluir esta conversa? <strong>Todo o histórico de mensagens será apagado</strong>. Esta ação não pode ser desfeita.</p>
        </ConfirmModal>
      </div>
    </>
  );
}
