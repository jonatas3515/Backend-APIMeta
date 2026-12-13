import { useState, useEffect } from 'react';
import NavIcon from './NavIcons';
import { useAuth } from '../lib/useAuth';
import UserManagement from './UserManagement';
import SignatureSettings from './SignatureSettings';
import ProfilePanel from './ProfilePanel';
import OfficeSettingsPanel from './OfficeSettingsPanel';
import AssistantSettingsPanel from './AssistantSettingsPanel';
import FeatureGate from './FeatureGate';

export default function SettingsPanel({ initialView = 'users' }) {
  const { profile } = useAuth();
  const [activeView, setActiveView] = useState(initialView);

  useEffect(() => {
    if (initialView) {
      setActiveView(initialView);
    }
  }, [initialView]);

  const isAdmin = profile?.role === 'admin';
  const isAdvogado = profile?.role === 'advogado';
  const isEstagiario = profile?.role === 'estagiario';

  const canAccessUsers = isAdmin || isAdvogado;
  const canAccessAssistant = isAdmin || profile?.is_master === true;
  // Alinhado com pages/api/signatures/config.js, que exige role === 'admin'
  const canAccessSignatures = isAdmin;

  useEffect(() => {
    if (isEstagiario && activeView !== 'profile') {
      setActiveView('profile');
    }
  }, [isEstagiario, activeView]);

  const tabs = [
    { key: 'users', label: 'Usuários', icon: 'users', visible: canAccessUsers },
    { key: 'signatures', label: 'Assinaturas', icon: 'signature', visible: canAccessSignatures },
    { key: 'office', label: 'Escritório', icon: 'building', visible: canAccessUsers },
    { key: 'assistant', label: 'Assistente IA', icon: 'bot', visible: canAccessAssistant },
    { key: 'profile', label: 'Perfil', icon: 'user', visible: true },
  ].filter(tab => tab.visible);

  return (
    <div className="flex-1 h-full flex flex-col bg-[#1B1D1E] rounded-lg shadow overflow-hidden">
      <div className="border-b border-gray-800 bg-[#181A1B]">
        <div className="flex gap-1 px-2 sm:px-4 overflow-x-auto scrollbar-none whitespace-nowrap">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveView(tab.key)}
              className={`px-3 sm:px-6 py-2 sm:py-3 font-medium text-xs sm:text-sm border-b-2 transition whitespace-nowrap flex-shrink-0 inline-flex items-center gap-1.5 ${
                activeView === tab.key
                  ? 'text-[var(--office-accent-fg)] border-[var(--office-accent)]'
                  : 'text-gray-400 border-transparent hover:text-white'
              }`}
            >
              <NavIcon name={tab.icon} size={14} /> {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeView === 'users' && canAccessUsers && (
          <UserManagement />
        )}
        {activeView === 'signatures' && canAccessSignatures && (
          <FeatureGate feature="signatures" title="Assinatura Eletrônica" requiredPlan="Profissional">
            <SignatureSettings />
          </FeatureGate>
        )}
        {activeView === 'office' && canAccessUsers && (
          <OfficeSettingsPanel />
        )}
        {activeView === 'assistant' && canAccessAssistant && (
          <AssistantSettingsPanel />
        )}
        {activeView === 'profile' && (
          <ProfilePanel />
        )}
      </div>
    </div>
  );
}
