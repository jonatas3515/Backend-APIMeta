import { useState } from 'react';
import SubscriptionModal from './SubscriptionModal';

export default function TrialExpiredBlocker({ office, profile, onSignOut }) {
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const isEstagiario = profile?.role === 'estagiario';
  const officeName = office?.name || 'Seu Escritório';

  if (office?.plan === 'basico') return null;

  const handleSupportEmail = () => {
    const subject = encodeURIComponent(`Regularização de assinatura — ${officeName}`);
    const body = encodeURIComponent(
      `Olá! O acesso do meu escritório (${officeName}) está pendente por assinatura no JusJNC e tenho interesse em regularizar o plano. Poderiam me ajudar?`
    );
    window.open(`mailto:contato@nevesecosta.com.br?subject=${subject}&body=${body}`, '_self');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/95 backdrop-blur-md p-4 text-white"
      data-testid="trial-expired-blocker"
    >
      <div className="max-w-xl w-full bg-gray-900 border border-red-500/30 rounded-2xl p-6 sm:p-8 shadow-2xl relative overflow-hidden text-center">
        {/* Glow de fundo */}
        <div className="absolute -top-24 -left-24 w-48 h-48 bg-red-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-neutral-700/20 rounded-full blur-3xl pointer-events-none" />

        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center shadow-lg">
          <svg className="w-7 h-7 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>

        <span className="inline-block px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-red-500/20 text-red-400 border border-red-500/30 mb-3">
          Assinatura Pendente
        </span>

        <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight mb-2">
          {officeName}
        </h1>

        <p className="text-sm sm:text-base text-gray-300 mb-6 leading-relaxed">
          O acesso do escritório está temporariamente pendente por assinatura.{' '}
          <span className="text-gray-400 block mt-1">
            Todos os seus contatos, processos, tarefas e documentos continuam salvos com segurança.
          </span>
        </p>

        {!isEstagiario ? (
          <div className="space-y-3">
            <button
              onClick={() => setShowSubscriptionModal(true)}
              className="w-full py-3.5 px-4 bg-red-600 hover:bg-red-700 text-white font-extrabold rounded-xl shadow-lg shadow-red-500/20 text-sm sm:text-base transition transform hover:-translate-y-0.5"
            >
              Escolher Plano & Renovar Acesso
            </button>

            <button
              onClick={handleSupportEmail}
              className="w-full py-3 px-4 bg-gray-800 hover:bg-gray-750 text-gray-200 hover:text-white font-semibold rounded-xl border border-gray-700 text-xs sm:text-sm transition"
            >
              Falar com Atendimento / Negociar Plano
            </button>
          </div>
        ) : (
          <div className="bg-gray-800/80 border border-gray-700 rounded-xl p-4 text-xs sm:text-sm text-gray-300 mb-4 text-left">
            <p className="font-semibold text-white mb-1">Acesso suspenso para a equipe</p>
            <p className="text-gray-400">
              O acesso do escritório está temporariamente pendente por assinatura. Solicite ao administrador ou advogado titular da sua banca jurídica que renove o plano para restabelecer o acesso.
            </p>
          </div>
        )}

        <div className="mt-6 pt-4 border-t border-gray-800 flex items-center justify-between text-xs text-gray-400">
          <span>JusJNC Advocacia & Tecnologia</span>
          <button
            onClick={onSignOut}
            className="text-red-400 hover:text-red-300 font-medium hover:underline flex items-center gap-1"
          >
            Sair da Conta
          </button>
        </div>
      </div>

      <SubscriptionModal
        open={showSubscriptionModal}
        onClose={() => setShowSubscriptionModal(false)}
      />
    </div>
  );
}
