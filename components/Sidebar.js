import { useState, useEffect } from 'react';
import { useAuth } from '../lib/useAuth';
import { apiJson } from '../lib/apiClient';
import { NAV_ITEMS } from '../lib/tabResolver';
import OfficeBadge from './OfficeBadge';
import UserRoleBadge from './UserRoleBadge';

const MOBILE_PRIMARY_KEYS = ['dashboard', 'chat', 'cases', 'monthly-calendar'];

export default function Sidebar({ activeTab, onChangeTab, widthClass = 'w-24' }) {
  const { canAccess, signOut, profile } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const [officeLogo, setOfficeLogo] = useState(null);
  const [officeName, setOfficeName] = useState('JusJNC');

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

  const visibleItems = NAV_ITEMS.filter((item) => canAccess(item.minRole));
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
        className={`hidden md:flex ${widthClass} bg-nc-black flex-col items-center py-4 border-r border-nc-gray-800 flex-shrink-0`}
      >
        <div className="w-12 h-12 flex items-center justify-center p-1 rounded-xl bg-nc-gray-900/80 border border-nc-gray-800 shadow-inner group relative" title={officeName}>
          {officeLogo ? (
            <img
              src={officeLogo}
              alt={officeName}
              className="max-w-full max-h-full object-contain rounded"
            />
          ) : (
            <img src="/JNC.png" alt="JNC Logo" className="w-9 h-9 object-contain" />
          )}
        </div>

        <nav className="flex-1 flex flex-col space-y-1 mt-5 w-full px-2 overflow-y-auto scrollbar-thin">
          {visibleItems.map((item) => (
            <button
              key={item.key}
              onClick={() => handleClick(item)}
              className={`w-full h-11 min-h-[44px] rounded-lg transition relative flex flex-col items-center justify-center p-1 gap-0.5 ${
                activeTab === item.key
                  ? 'text-white bg-neutral-800/80 border border-neutral-600 shadow-sm'
                  : 'text-nc-gray-400 hover:text-nc-white hover:bg-nc-gray-800/40'
              }`}
              title={item.label}
            >
              <span className="text-[11px] leading-none">{item.icon}</span>
              <span className="text-[10px] w-full text-center leading-tight truncate px-0.5 font-medium">{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="w-full px-2 pb-2 mt-2 border-t border-nc-gray-800 pt-2 flex flex-col items-center">
          {!profile?.is_master && (
            <div className="mb-1">
              <UserRoleBadge role={profile?.role} isMaster={false} compact className="text-[9px] px-1.5 py-0.5" />
            </div>
          )}
          <OfficeBadge />
          <button
            onClick={handleSignOut}
            className="w-full h-11 min-h-[44px] rounded-lg transition text-nc-gray-500 hover:text-red-400 hover:bg-nc-gray-800/50 flex flex-col items-center justify-center gap-0.5 p-1"
            title="Sair"
          >
            <span className="text-[11px] leading-none">🚪</span>
            <span className="text-[10px] font-medium">Sair</span>
          </button>
        </div>
      </div>

      {/* Mobile bottom nav */}
      <div className="md:hidden fixed bottom-0 left-0 right-0 h-16 bg-nc-black border-t border-nc-gray-800 z-50 flex items-stretch justify-around px-1">
        {primaryItems.map((item) => (
          <button
            key={item.key}
            onClick={() => handleClick(item)}
            className={`flex-1 flex flex-col items-center justify-center min-w-0 min-h-[44px] px-1 py-1 rounded transition ${
              activeTab === item.key
                ? 'text-white bg-neutral-800/80 border border-neutral-600'
                : 'text-nc-gray-400'
            }`}
            title={item.label}
          >
            <span className="text-[11px] leading-none">{item.icon}</span>
            <span className="text-[9px] mt-0.5 leading-tight whitespace-nowrap">{item.label}</span>
          </button>
        ))}
        <button
          onClick={() => setMoreOpen((open) => !open)}
          className={`flex-1 flex flex-col items-center justify-center min-w-0 min-h-[44px] px-1 py-1 rounded transition ${
            moreOpen ? 'text-white bg-neutral-800/80 border border-neutral-600' : 'text-nc-gray-400'
          }`}
          title="Mais opções"
          aria-expanded={moreOpen}
          aria-haspopup="true"
        >
          <span className="text-[11px] leading-none">☰</span>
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
          className="md:hidden fixed bottom-16 left-0 right-0 bg-nc-black border-t border-nc-gray-800 z-50 max-h-[60vh] overflow-y-auto"
          aria-label="Mais opções"
        >
          {overflowItems.map((item) => (
            <button
              key={item.key}
              onClick={() => handleClick(item)}
              className={`w-full flex items-center gap-3 px-4 min-h-[44px] py-2 text-left transition border-b border-nc-gray-800/50 ${
                activeTab === item.key
                  ? 'text-white bg-neutral-800/80'
                  : 'text-nc-gray-300 hover:bg-nc-gray-800/30'
              }`}
            >
              <span className="text-[12px] leading-none">{item.icon}</span>
              <span className="text-sm">{item.label}</span>
            </button>
          ))}
          <button
            onClick={handleSignOut}
            className="w-full flex items-center gap-3 px-4 min-h-[44px] py-2.5 text-left transition text-nc-gray-300 hover:text-red-400 hover:bg-nc-gray-800/30"
          >
            <span className="text-[12px] leading-none">🚪</span>
            <span className="text-sm">Sair</span>
          </button>
        </nav>
      )}
    </>
  );
}
