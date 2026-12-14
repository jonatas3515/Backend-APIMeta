import { useEffect, useState } from 'react';
import { useAuth } from '../lib/useAuth';
import { apiJson } from '../lib/apiClient';
import { safeError } from '../lib/safeLogger';
import { isTrialActive, calculateTrialDaysRemaining } from '../lib/plans';

// Placeholder neutro enquanto o escritório carrega — nunca exibir o nome da matriz.
const FALLBACK_OFFICE = { name: 'JusJNC', plan: 'enterprise', status: 'active' };

const PLAN_LABELS = {
  trial: 'TRIAL',
  basico: 'BÁSICO',
  basic: 'BÁSICO',
  profissional: 'PRO',
  pro: 'PRO',
  enterprise: 'ENTERPRISE'
};

export default function OfficeBadge({ layout = 'footer' }) {
  const { profile } = useAuth();
  const [office, setOffice] = useState(null);
  const canUpgrade = profile?.role !== 'estagiario';

  // O modal de planos é montado em pages/index.js dentro de .nc-internal
  // (fora da sidebar .nc-keep-dark) para o Modo Claro funcionar corretamente.
  const openPlans = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nc:open-subscription'));
    }
  };

  useEffect(() => {
    let mounted = true;
    apiJson('/api/office/current')
      .then((data) => {
        if (mounted && data) setOffice(data);
      })
      .catch((err) => {
        safeError('office_badge_load_error', err, { component: 'OfficeBadge' });
      });

    const handleOfficeUpdated = (event) => {
      const updatedOffice = event?.detail?.office || event?.detail;
      if (updatedOffice) setOffice((current) => ({ ...(current || {}), ...updatedOffice }));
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

  const current = office || FALLBACK_OFFICE;
  const planKey = (current.plan || 'pro').toLowerCase();
  const planLabel = PLAN_LABELS[planKey] || String(current.plan || 'PRO').toUpperCase();
  const inTrial = isTrialActive(current);
  const trialDays = calculateTrialDaysRemaining(current.trial_ends_at);
  const isEnterprise = planKey === 'enterprise';
  const showUpgradeButton = canUpgrade && (inTrial || !isEnterprise);

  if (layout === 'header') {
    const nameWords = String(current.name || '').trim().split(/\s+/).filter(Boolean);
    const nameLine1 = nameWords.length > 1 ? nameWords.slice(0, -1).join(' ') : (nameWords[0] || '');
    const nameLine2 = nameWords.length > 1 ? nameWords[nameWords.length - 1] : null;
    return (
      <div className="flex flex-col items-center text-center min-w-0 gap-1" data-testid="office-badge">
        <span
          className="text-[11px] font-semibold text-neutral-200 leading-tight text-center"
          title={current.name}
          data-testid="office-name-lines"
        >
          <span className="block break-words">{nameLine1}</span>
          {nameLine2 && <span className="block break-words">{nameLine2}</span>}
        </span>
        <span
          className={`self-center text-[9px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
            inTrial
              ? 'bg-red-500/10 text-red-300 border border-red-500/30'
              : isEnterprise
                ? 'bg-red-950/40 text-red-300 border border-red-500/30'
                : 'bg-neutral-800 text-neutral-200 border border-white/[0.10]'
          }`}
          data-testid="office-plan-badge"
          title={inTrial ? `${trialDays} dias restantes de teste grátis` : `Plano ${planLabel}`}
        >
          {inTrial ? `${trialDays} dias restantes` : planLabel}
        </span>
      </div>
    );
  }

  return (
    <>
      {showUpgradeButton && (
        <button
          type="button"
          onClick={openPlans}
          className={`w-full rounded-md transition font-extrabold ${
            inTrial
              ? 'text-[10px] py-1.5 px-2 bg-red-600 hover:bg-red-700 text-white shadow-sm'
              : 'text-[10px] py-1 px-2 bg-neutral-800 hover:bg-neutral-700 text-red-300 border border-white/[0.10]'
          }`}
          data-testid="office-upgrade-btn"
        >
          {inTrial ? 'Fazer Upgrade' : 'Solicitar Upgrade'}
        </button>
      )}
    </>
  );
}
