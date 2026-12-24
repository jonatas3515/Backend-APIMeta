import { useState, useEffect } from 'react';
import Image from 'next/image';
import { useAuth } from '../lib/useAuth';
import { apiJson } from '../lib/apiClient';
import { NAV_ITEMS } from '../lib/tabResolver';
import { canAccessFeature } from '../lib/plans';
import { DEFAULT_OFFICE_ID } from '../lib/officeContext';
import OfficeBadge from './OfficeBadge';
import UserRoleBadge from './UserRoleBadge';
import NavIcon from './NavIcons';

const MOBILE_PRIMARY_KEYS = ['dashboard', 'chat', 'cases', 'monthly-calendar'];

export default function Sidebar({ activeTab, onChangeTab, widthClass = 'w-56' }) {
  const { canAccess, signOut, profile } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const [officeLogo, setOfficeLogo] = useState(null);
  const [officeName, setOfficeName] = useState('JusJNC');
  const [unreadSupport, setUnreadSupport] = useState(0);

  // Estagiário só vê a aba "IA" se o escritório tiver o recurso contratado
  // (profissional/enterprise conforme a feature gate rag_custom).
  const estagiarioSemIa = profile?.role === 'estagiario'
    && !profile?.is_master
    && !canAccessFeature(profile?.office?.plan, 'rag_custom', profile?.office);

  // Canal de suporte: visível para admin/advogado de escritórios assinantes
  // (não-matriz). Estagiário não acessa suporte/feedback (API retorna 403).
  const canUseSupport = Boolean(
    profile?.office?.id
    && !profile?.is_master
    && profile.office.id !== DEFAULT_OFFICE_ID
    && canAccess('advogado')
  );

  useEffect(() => {
    if (!canUseSupport) return undefined;
    let mounted = true;
    const fetchUnread = () => {
      apiJson('/api/office/messages')
        .then((data) => {
          if (mounted) setUnreadSupport(Number(data?.nao_lidas_admin) || 0);
        })
        .catch(() => {});
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 60000);
    window.addEventListener('nc:support-unread-refresh', fetchUnread);
    return () => {
      mounted = false;
      clearInterval(interval);
      window.removeEventListener('nc:support-unread-refresh', fetchUnread);
    };
  }, [canUseSupport]);

  const openSupport = () => {
    setMoreOpen(false);
    if (onChangeTab) onChangeTab('support');
    else if (typeof window !== 'undefined') window.location.href = '/?tab=support';
  };

  useEffect(() => {
    let mounted = true;
    apiJson('/api/office/current')
      .then((data) => {
        if (mounted && data) {
          if (data.logo_url) setOfficeLogo(data.logo_url);
          if (data.name) setOfficeName(data.name);
        }
      })
      .catch(() => {});

    const handleOfficeUpdated = (e) => {
      const office = e?.detail?.office || e?.detail;
      if (office?.logo_url !== undefined) setOfficeLogo(office.logo_url || null);
      if (office?.name) setOfficeName(office.name);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('nc:office-updated', handleOfficeUpdated);
    }
    return () => {
      mounted = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('nc:office-updated', handleOfficeUpdated);
      }
    };
  }, []);

  const visibleItems = NAV_ITEMS.filter((item) => (
    canAccess(item.minRole) && !(item.key === 'ai_assistant' && estagiarioSemIa)
  ));
  const primaryItems = MOBILE_PRIMARY_KEYS.map((k) => visibleItems.find((item) => item.key === k)).filter(Boolean);
  const overflowItems = visibleItems.filter((item) => !MOBILE_PRIMARY_KEYS.includes(item.key));

  const handleClick = (item) => {
    setMoreOpen(false);
    if (item.href) {
      if (typeof window !== 'undefined') {
        window.location.href = item.href;
      }
    } else if (onChangeTab) {
      onChangeTab(item.key);
    } else if (typeof window !== 'undefined') {
      window.location.href = `/?tab=${item.key}`;
    }
  };

  const handleSignOut = () => {
    setMoreOpen(false);
    signOut();
  };

  return (
    <>
      {/* Desktop sidebar */}
      <div
        className={`nc-keep-dark hidden md:flex ${widthClass} bg-nc-black flex-col items-stretch py-4 border-r border-white/[0.06] flex-shrink-0`}
      >
        <div className="px-3 flex items-center justify-center gap-2.5" title={officeName}>
          {officeLogo ? (
            <Image
              src={officeLogo}
              alt={officeName}
              width={48}
              height={48}
              className="w-12 h-12 object-contain shrink-0"
            />
          ) : (
            <Image src="/JNC.png" alt="JNC Logo" width={48} height={48} className="w-12 h-12 object-contain shrink-0" />
          )}
          <OfficeBadge layout="header" />
        </div>

        <nav className="flex-1 flex flex-col space-y-1 mt-5 w-full px-3 overflow-y-auto scrollbar-thin">
          {visibleItems.map((item) => (
            <button
              key={item.key}
              onClick={() => handleClick(item)}
              className={`w-full h-11 min-h-[44px] rounded-lg transition relative flex items-center gap-2.5 px-3 ${
                activeTab === item.key
                  ? 'text-white bg-white/[0.06] border-l-[3px] border-l-[var(--office-accent)]'
                  : 'text-nc-gray-400 hover:text-nc-white hover:bg-nc-gray-800/40'
              }`}
              title={item.label}
            >
              <NavIcon name={item.key} size={16} className="shrink-0" />
              <span className="text-[13px] leading-tight truncate font-semibold text-left">{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="w-full px-3 pb-2 mt-2 border-t-0 pt-2 flex flex-col items-stretch gap-1.5">
          {!profile?.is_master && (
            <div className="px-1">
              <UserRoleBadge role={profile?.role} isMaster={false} compact className="text-[9px] px-1.5 py-0.5" />
            </div>
          )}
          <OfficeBadge />
          {canUseSupport && (
            <button
              onClick={openSupport}
              className={`w-full h-11 min-h-[44px] rounded-lg transition flex items-center gap-2.5 px-3 ${
                activeTab === 'support'
                  ? 'text-white bg-white/[0.06] border-l-[3px] border-l-[var(--office-accent)]'
                  : 'text-nc-gray-500 hover:text-nc-white hover:bg-nc-gray-800/50'
              }`}
              title="Mensagens / Suporte com o Admin Master"
            >
              <NavIcon name="chat" size={16} className="shrink-0" />
              <span className="text-[13px] font-semibold">Suporte</span>
              {unreadSupport > 0 && (
                <span className="ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--office-accent)] text-neutral-900 text-[10px] font-black flex items-center justify-center" data-testid="support-unread-badge">
                  {unreadSupport}
                </span>
              )}
            </button>
          )}
          <button
            onClick={handleSignOut}
            className="w-full h-11 min-h-[44px] rounded-lg transition text-nc-gray-500 hover:text-red-400 hover:bg-nc-gray-800/50 flex items-center gap-2.5 px-3"
            title="Sair"
          >
            <NavIcon name="logout" size={16} className="shrink-0" />
            <span className="text-[13px] font-semibold">Sair</span>
          </button>
        </div>
      </div>

      {/* Mobile bottom nav */}
      <div className="nc-keep-dark md:hidden fixed bottom-0 left-0 right-0 h-16 bg-nc-black border-t border-white/[0.06] z-50 flex items-stretch justify-around px-1">
        {primaryItems.map((item) => (
          <button
            key={item.key}
            onClick={() => handleClick(item)}
            className={`flex-1 flex flex-col items-center justify-center min-w-0 min-h-[44px] px-1 py-1 rounded transition ${
              activeTab === item.key
                ? 'text-white bg-neutral-800/80 border border-white/[0.10]'
                : 'text-nc-gray-400'
            }`}
            title={item.label}
          >
            <NavIcon name={item.key} size={16} className="shrink-0" />
            <span className="text-[9px] mt-0.5 leading-tight whitespace-nowrap">{item.label}</span>
          </button>
        ))}
        <button
          onClick={() => setMoreOpen((open) => !open)}
          className={`flex-1 flex flex-col items-center justify-center min-w-0 min-h-[44px] px-1 py-1 rounded transition ${
            moreOpen ? 'text-white bg-neutral-800/80 border border-white/[0.10]' : 'text-nc-gray-400'
          }`}
          title="Mais opções"
          aria-expanded={moreOpen}
          aria-haspopup="true"
        >
          <NavIcon name="menu" size={16} className="shrink-0" />
          <span className="text-[9px] mt-0.5 leading-tight whitespace-nowrap">Mais</span>
        </button>
      </div>

      {/* Backdrop do menu "Mais" */}
      {moreOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/50 z-40"
          onClick={() => setMoreOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Drawer "Mais" — desliza acima da barra inferior */}
      {moreOpen && (
        <nav
          className="nc-keep-dark md:hidden fixed bottom-16 left-0 right-0 bg-nc-black border-t border-white/[0.06] z-50 max-h-[60vh] overflow-y-auto"
          aria-label="Mais opções"
        >
          {overflowItems.map((item) => (
            <button
              key={item.key}
              onClick={() => handleClick(item)}
              className={`w-full flex items-center gap-3 px-4 min-h-[44px] py-2 text-left transition border-b border-white/[0.04] ${
                activeTab === item.key
                  ? 'text-white bg-white/[0.06] border-l-[3px] border-l-[var(--office-accent)]'
                  : 'text-nc-gray-300 hover:bg-nc-gray-800/30'
              }`}
            >
              <NavIcon name={item.key} size={16} className="shrink-0" />
              <span className="text-sm font-semibold">{item.label}</span>
            </button>
          ))}
          {canUseSupport && (
            <button
              onClick={openSupport}
              className={`w-full flex items-center gap-3 px-4 min-h-[44px] py-2.5 text-left transition ${
                activeTab === 'support'
                  ? 'text-white bg-white/[0.06] border-l-[3px] border-l-[var(--office-accent)]'
                  : 'text-nc-gray-300 hover:bg-nc-gray-800/30'
              }`}
            >
              <NavIcon name="chat" size={16} className="shrink-0" />
              <span className="text-sm font-semibold">Suporte</span>
              {unreadSupport > 0 && (
                <span className="ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--office-accent)] text-neutral-900 text-[10px] font-black flex items-center justify-center">
                  {unreadSupport}
                </span>
              )}
            </button>
          )}
          <button
            onClick={handleSignOut}
            className="w-full flex items-center gap-3 px-4 min-h-[44px] py-2.5 text-left transition text-nc-gray-300 hover:text-red-400 hover:bg-nc-gray-800/30"
          >
            <NavIcon name="logout" size={16} className="shrink-0" />
            <span className="text-sm font-semibold">Sair</span>
          </button>
        </nav>
      )}
    </>
  );
}
