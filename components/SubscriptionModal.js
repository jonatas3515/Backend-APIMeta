import { useEffect, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import NavIcon from './NavIcons';
import { PLANS } from '../lib/plans';
import { formatFeatureLabel } from '../lib/featureLabels';
import { safeError } from '../lib/safeLogger';

const PLAN_ORDER = ['basico', 'profissional', 'enterprise'];
const PLAN_MATCHES = { basico: 'basico', basic: 'basico', profissional: 'profissional', pro: 'profissional', enterprise: 'enterprise', trial: null };

function formatPrice(value) {
  const num = Number(value) || 0;
  return num.toLocaleString('pt-BR', {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2
  });
}

export default function SubscriptionModal({ open, onClose }) {
  const [data, setData] = useState(null);
  const [planCatalog, setPlanCatalog] = useState([]);
  const [planCatalogAvailable, setPlanCatalogAvailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(null);
  const [billingCycle, setBillingCycle] = useState('monthly');
  const [message, setMessage] = useState(null);
  const [cupomCode, setCupomCode] = useState('');
  const [cupomValidado, setCupomValidado] = useState(null);
  const [cupomChecking, setCupomChecking] = useState(false);

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    setLoading(true);
    setMessage(null);
    setBillingCycle('monthly');
    setPlanCatalog([]);
    setPlanCatalogAvailable(false);
    apiJson('/api/subscriptions/current')
      .then((result) => {
        if (mounted) setData(result);
      })
      .catch((err) => {
        safeError('subscription_current_error', err, { component: 'SubscriptionModal' });
        if (mounted) setMessage({ type: 'error', text: 'Não foi possível carregar a assinatura.' });
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    apiJson('/api/admin/landing-content')
      .then((result) => {
        if (mounted && Array.isArray(result?.content?.planos)) {
          setPlanCatalog(result.content.planos);
          setPlanCatalogAvailable(true);
        }
      })
      .catch((err) => {
        safeError('subscription_plan_catalog_error', err, { component: 'SubscriptionModal' });
      });
    return () => { mounted = false; };
  }, [open]);

  if (!open) return null;

  const planCatalogByType = new Map(planCatalog.map((plano) => [plano.tipo, plano]));
  const currentPlanKey = PLAN_MATCHES[data?.plan] || (planCatalogByType.has(data?.plan) ? data.plan : null);
  const configuredPlanEntries = planCatalog
    .filter((plano) => plano.tipo !== 'trial')
    .map((plano) => [
      plano.tipo,
      {
        name: plano.nome,
        monthlyPrice: Number(plano.precoMensal ?? 0),
        yearlyPrice: Number(plano.precoAnual ?? Number(plano.precoMensal ?? 0) * 10),
        referenceMonthlyPrice: plano.precoReferenciaMensal,
        referenceYearlyPrice: plano.precoReferenciaAnual,
        promoBadge: plano.seloPromocional || plano.tagDestaque || null,
        description: plano.descricaoLanding || '',
        highlights: plano.funcionalidades || []
      }
    ]);
  const planEntries = planCatalogAvailable
    ? configuredPlanEntries
    : PLAN_ORDER.map((key) => {
      const fallback = PLANS[key];
      const monthlyPrice = Number(fallback?.price ?? 0);
      return [key, {
        ...fallback,
        monthlyPrice,
        yearlyPrice: monthlyPrice > 0 ? monthlyPrice * 10 : 0,
        referenceMonthlyPrice: fallback?.referencePrice,
        referenceYearlyPrice: fallback?.referenceYearlyPrice
      }];
    });
  const isTrialing =
    (data?.trial?.active && data?.trial?.days_remaining > 0) ||
    data?.subscription?.status === 'trialing' ||
    data?.plan === 'trial' ||
    data?.office?.status === 'trial';

  const handleMigrateBasic = async () => {
    setCheckoutLoading('basico');
    setMessage(null);
    try {
      const result = await apiJson('/api/subscriptions/migrate-basic', { method: 'POST' });
      const migratedOffice = result?.office;
      setData((current) => ({
        ...current,
        office: migratedOffice || current?.office,
        subscription: result?.subscription || null,
        plan: 'basico',
        trial: { active: false, days_remaining: 0, ends_at: null }
      }));
      if (typeof window !== 'undefined' && migratedOffice) {
        window.dispatchEvent(new CustomEvent('nc:office-updated', { detail: { office: migratedOffice } }));
      }
      setMessage({ type: 'success', text: result?.message || 'Escritório migrado para o Básico gratuito.' });
    } catch (err) {
      safeError('subscription_basic_migration_error', err, { component: 'SubscriptionModal' });
      setMessage({ type: 'error', text: err?.message || 'Não foi possível migrar para o Básico.' });
    } finally {
      setCheckoutLoading(null);
    }
  };

  const handleValidarCupom = async () => {
    const code = cupomCode.trim().toUpperCase();
    if (!code) {
      setCupomValidado(null);
      return;
    }
    setCupomChecking(true);
    setMessage(null);
    try {
      const result = await apiJson('/api/subscriptions/validate-cupom', {
        method: 'POST',
        body: JSON.stringify({ codigo: code })
      });
      setCupomValidado(result);
      setMessage({ type: 'success', text: `Cupom ${result.codigo} aplicado: ${result.descricao}` });
    } catch (err) {
      setCupomValidado(null);
      setMessage({ type: 'error', text: err?.message || 'Cupom inválido.' });
    } finally {
      setCupomChecking(false);
    }
  };

  const handleCheckout = async (planKey, plan) => {
    if (checkoutLoading) return;
    if (Number(plan?.price) <= 0) {
      if (planKey === 'basico' && isTrialing) {
        await handleMigrateBasic();
      } else {
        setMessage({ type: 'error', text: 'A migração gratuita está disponível apenas para escritórios em trial.' });
      }
      return;
    }
    setCheckoutLoading(planKey);
    setMessage(null);
    try {
      const result = await apiJson('/api/subscriptions/create-checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: planKey, billing_cycle: billingCycle, cupom: cupomValidado?.codigo || cupomCode || undefined })
      });
      if (result?.checkoutUrl) {
        window.location.href = result.checkoutUrl;
      } else {
        setMessage({ type: 'success', text: result?.message || 'Stripe em modo demonstração' });
      }
    } catch (err) {
      safeError('subscription_checkout_error', err, { component: 'SubscriptionModal' });
      setMessage({ type: 'error', text: err?.message || 'Não foi possível iniciar o checkout.' });
    } finally {
      setCheckoutLoading(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div
        className="bg-[#1B1D1E] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b flex justify-between items-center">
          <div>
            <h3 className="font-bold text-lg">Planos e Assinatura</h3>
            <p className="text-xs text-gray-500">{data?.office?.name || 'Seu escritório'}</p>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300" aria-label="Fechar"><NavIcon name="x" size={14} /></button>
        </div>

        <div className="p-4">
          {isTrialing && (
            <div className="mb-4 p-3.5 bg-neutral-900 border border-neutral-700 rounded-xl text-sm text-neutral-200 flex items-center gap-2" data-testid="trial-banner">
              <span className="inline-block h-2 w-2 rounded-full bg-red-500" aria-hidden="true"></span>
              <span>Você está em período de teste: <strong className="text-white font-black">{data.trial.days_remaining} dia(s) restante(s)</strong>.</span>
            </div>
          )}

          {message && (
            <div
              className={`mb-4 p-3 rounded text-sm border ${message.type === 'error' ? 'bg-red-950/40 text-red-300 border-red-500/40' : 'bg-neutral-800 text-neutral-100 border-neutral-700'}`}
              role="status"
            >
              {message.text}
            </div>
          )}

          <div className="mb-5 flex justify-center">
            <div className="inline-flex rounded-lg border border-neutral-700 bg-neutral-900 p-1" role="group" aria-label="Ciclo de cobrança">
              {[
                ['monthly', 'Mensal'],
                ['yearly', 'Anual']
              ].map(([cycle, label]) => (
                <button
                  key={cycle}
                  type="button"
                  onClick={() => setBillingCycle(cycle)}
                  className={`rounded-md px-4 py-1.5 text-xs font-bold transition ${
                    billingCycle === cycle
                      ? 'bg-red-600 text-white'
                      : 'text-neutral-400 hover:bg-neutral-800 hover:text-white'
                  }`}
                  aria-pressed={billingCycle === cycle}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Cupom de desconto */}
          <div className="mb-5 flex items-center justify-center gap-2">
            <input
              type="text"
              value={cupomCode}
              onChange={(e) => { setCupomCode(e.target.value.toUpperCase()); setCupomValidado(null); }}
              placeholder="Cupom de desconto (opcional)"
              className="w-56 px-3 py-2 bg-neutral-900 border border-neutral-700 rounded-lg text-xs text-white font-mono uppercase placeholder:normal-case placeholder:text-neutral-500 focus:border-red-500 outline-none"
              maxLength={32}
            />
            <button
              type="button"
              onClick={handleValidarCupom}
              disabled={cupomChecking || !cupomCode.trim()}
              className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-100 rounded-lg text-xs font-bold border border-neutral-700 transition disabled:opacity-50"
            >
              {cupomChecking ? 'Validando...' : cupomValidado ? `✓ ${cupomValidado.codigo}` : 'Aplicar'}
            </button>
          </div>

          {loading ? (
            <p className="text-center text-sm text-gray-500 py-8">Carregando planos...</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {planEntries.map(([key, planSource]) => {
                const isYearly = billingCycle === 'yearly';
                const monthlyPrice = Number(planSource.monthlyPrice ?? planSource.price ?? 0);
                const yearlyPrice = Number(planSource.yearlyPrice ?? monthlyPrice * 10);
                const plan = {
                  ...planSource,
                  price: isYearly ? yearlyPrice : monthlyPrice,
                  referencePrice: isYearly ? planSource.referenceYearlyPrice : planSource.referenceMonthlyPrice,
                  interval: isYearly ? 'ano' : 'mês'
                };
                const isCurrent = currentPlanKey === key;
                const isEnterprise = key === 'enterprise';
                const isFreeBasic = key === 'basico' && Number(plan.price) <= 0;
                const freeMigrationDisabled = isFreeBasic && !isTrialing && !isCurrent;

                let buttonText = Number(plan.price) > 0 ? 'Assinar Plano' : 'Migrar para plano gratuito';
                if (isCurrent) {
                  buttonText = isEnterprise ? 'Plano Máximo Ativo' : 'Plano Atual';
                } else if (isTrialing) {
                  buttonText = Number(plan.price) > 0 ? `Contratar ${plan.name}` : `Migrar para ${plan.name}`;
                } else if (freeMigrationDisabled) {
                  buttonText = 'Disponível para trial';
                } else if (currentPlanKey === 'basico') {
                  buttonText = `Solicitar Upgrade para ${plan.name}`;
                } else if (currentPlanKey === 'profissional' && isEnterprise) {
                  buttonText = `Solicitar Upgrade para ${plan.name}`;
                }

                return (
                  <div
                    key={key}
                    className={`border rounded-xl p-4 flex flex-col justify-between transition ${
                      isCurrent
                        ? 'border-red-500/60 ring-1 ring-red-500/40 bg-red-950/10 shadow-md'
                        : 'border-neutral-800 bg-neutral-900 hover:border-neutral-700'
                    }`}
                    data-testid={`plan-card-${key}`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="font-bold text-base text-white">{plan.name}</h4>
                        {isCurrent && (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-neutral-800 text-white border border-neutral-600 font-extrabold">
                            PLANO ATUAL
                          </span>
                        )}
                        {!isCurrent && plan.promoBadge && (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-red-950/60 text-red-300 border border-red-500/40 font-bold">
                            {plan.promoBadge}
                          </span>
                        )}
                      </div>
                      {Number(plan.referencePrice) > 0 && (
                        <p className="text-[10px] text-neutral-500 line-through">
                          de R$ {formatPrice(plan.referencePrice)}/{plan.interval}
                        </p>
                      )}
                      <p className="text-2xl font-black mb-1 text-white">
                        R$ {formatPrice(plan.price)}
                        <span className="text-xs font-normal text-gray-500">/{plan.interval}</span>
                      </p>
                      <p className="text-xs text-gray-400 mb-4">{plan.description}</p>

                      <div className="border-t border-gray-800 pt-3 mb-4 space-y-1.5">
                        <p className="text-[11px] font-bold text-gray-300 uppercase tracking-wider mb-2">O que inclui:</p>
                        {(plan.highlights || []).map((highlight, idx) => (
                          <div key={idx} className="flex items-start gap-1.5 text-xs text-gray-300">
                            <span className="text-red-400 shrink-0 mt-0.5"><NavIcon name="check" size={11} /></span>
                            <span>{formatFeatureLabel(highlight)}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={() => handleCheckout(key, plan)}
                      disabled={isCurrent || freeMigrationDisabled || !!checkoutLoading}
                      className={`w-full py-2.5 rounded-lg text-xs font-bold transition shadow-sm ${
                        isCurrent || freeMigrationDisabled
                          ? 'bg-[#181A1B] text-gray-500 cursor-default border border-gray-700'
                          : Number(plan.price) > 0
                          ? 'bg-red-600 text-white hover:bg-red-700 font-bold'
                          : 'bg-neutral-800 text-white hover:bg-neutral-700 border border-neutral-700 font-bold'
                      }`}
                    >
                      {checkoutLoading === key ? (isFreeBasic ? 'Migrando...' : 'Abrindo checkout...') : buttonText}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {(data?.subscription || isTrialing) && (
            <div className="mt-4 text-xs text-gray-400 border-t border-gray-800 pt-3 flex flex-wrap items-center justify-between gap-2">
              {isTrialing ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-neutral-800 text-neutral-100 border border-neutral-700">
                    TESTE GRÁTIS
                  </span>
                  <span>
                    Plano atual: <strong className="text-white font-bold">Trial Completo (30 dias)</strong> • Fim do período de teste:{' '}
                    <strong className="text-white font-semibold">
                      {new Date(data?.trial?.ends_at || data?.office?.trial_ends_at || data?.subscription?.current_period_end).toLocaleDateString('pt-BR')}
                    </strong>
                    {data?.trial?.days_remaining > 0 && (
                      <span className="ml-1 text-red-400 font-bold">({data.trial.days_remaining} dias restantes)</span>
                    )}
                  </span>
                </div>
              ) : (
                <span>
                  Assinatura atual: <strong className="text-white capitalize font-semibold">{data?.subscription?.plan || data?.plan}</strong> • Status:{' '}
                  <span className="text-neutral-100 font-semibold">{data?.subscription?.status || 'Ativo'}</span>
                  {data?.subscription?.current_period_end &&
                    ` • Próxima Renovação: ${new Date(data.subscription.current_period_end).toLocaleDateString('pt-BR')}`}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
