import { useEffect, useState } from 'react';
import { useAuth } from '../lib/useAuth';
import { apiJson } from '../lib/apiClient';
import { safeError } from '../lib/safeLogger';
import { isTrialActive, calculateTrialDaysRemaining } from '../lib/plans';
import SubscriptionModal from './SubscriptionModal';

const FALLBACK_OFFICE = { name: 'Neves & Costa Advogados', plan: 'enterprise', status: 'active' };

const PLAN_LABELS = {
  trial: 'TRIAL',
  basico: 'BÁSICO',
  basic: 'BÁSICO',
  profissional: 'PRO',
  pro: 'PRO',
  enterprise: 'ENTERPRISE'
};

export default function OfficeBadge() {
  const { profile } = useAuth();
  const [office, setOffice] = useState(null);
  const [showPlans, setShowPlans] = useState(false);
  const canUpgrade = profile?.role !== 'estagiario';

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

  return (
    <>
      <div className="w-full flex flex-col items-center gap-1.5 px-1 py-2 text-center" data-testid="office-badge">
        <span className="text-[10px] font-semibold text-nc-gray-300 leading-tight w-full line-clamp-2 break-words" title={current.name}>
          {current.name}
        </span>

        {inTrial ? (
          <div className="w-full flex flex-col items-center gap-1">
            <span
              className="text-[9px] px-1.5 py-0.5 rounded font-bold bg-red-500/10 text-red-300 border border-red-500/30 w-full truncate text-center"
              data-testid="office-plan-badge"
              title={`${trialDays} dias restantes de teste grátis`}
            >
              {trialDays} dias restantes
            </span>
            {canUpgrade && (
              <button
                type="button"
                onClick={() => setShowPlans(true)}
                className="w-full text-[9px] py-1 px-1 bg-red-600 hover:bg-red-700 text-white font-extrabold rounded shadow-sm transition"
              >
                Fazer Upgrade
              </button>
            )}
          </div>
        ) : (
          <div className="w-full flex flex-col items-center gap-1">
            <span
              className={`text-[8px] px-1.5 py-0.5 rounded font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap max-w-full ${
                isEnterprise
                  ? 'bg-red-950/40 text-red-300 border border-red-500/30'
                  : 'bg-neutral-800 text-neutral-200 border border-neutral-700'
              }`}
              data-testid="office-plan-badge"
            >
              {planLabel}
            </span>
            {!isEnterprise && canUpgrade && (
              <button
                type="button"
                onClick={() => setShowPlans(true)}
                className="text-[9px] text-red-300 hover:text-red-200 underline font-semibold transition"
              >
                Solicitar Upgrade
              </button>
            )}
          </div>
        )}
      </div>
      <SubscriptionModal open={showPlans} onClose={() => setShowPlans(false)} />
    </>
  );
}
