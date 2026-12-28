import { withAuth, supabaseAdmin } from '@/lib/auth';
import { PLANS, getPlanDetails } from '@/lib/plans';
import { validateCupom, applyCupomDiscount } from '@/lib/coupons';
import logger from '@/lib/logger';
import { safeError } from '@/lib/safeLogger';

const STRIPE_API_URL = 'https://api.stripe.com/v1/checkout/sessions';

async function handler(req, res) {
  const userId = req.user?.id;

  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  const { plan, billing_cycle: billingCycleField, cycle, cupom } = req.body || {};
  const billingCycle = String(billingCycleField || cycle || 'monthly').trim().toLowerCase();
  if (!['monthly', 'yearly'].includes(billingCycle)) {
    return res.status(400).json({ error: 'Ciclo de cobrança inválido' });
  }

  let planDetails = getPlanDetails(plan);
  let configuredPlan = null;
  let planCatalogAvailable = false;

  try {
    const { data, error } = await supabaseAdmin
      .from('planos')
      .select('tipo,nome,descricao,preco_mensal,preco_anual,ativo')
      .eq('tipo', plan)
      .eq('ativo', true)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    planCatalogAvailable = true;
    configuredPlan = data;
  } catch (error) {
    safeError('checkout_plan_catalog_error', error, { plan });
  }

  if (configuredPlan) {
    const configuredPrice = billingCycle === 'yearly'
      ? Number(configuredPlan.preco_anual ?? Number(configuredPlan.preco_mensal) * 10)
      : Number(configuredPlan.preco_mensal);
    planDetails = {
      ...(planDetails || { interval: 'mês', highlights: [] }),
      name: configuredPlan.nome || planDetails?.name || plan,
      description: configuredPlan.descricao || planDetails?.description || '',
      price: configuredPrice,
      interval: billingCycle === 'yearly' ? 'ano' : 'mês',
      billing_cycle: billingCycle
    };
  } else if (planCatalogAvailable) {
    planDetails = null;
  }

  if (!planDetails) {
    return res.status(400).json({
      error: 'Plano inválido',
      valid_plans: Object.keys(PLANS)
    });
  }

  if (!configuredPlan) {
    planDetails = {
      ...planDetails,
      price: billingCycle === 'yearly' ? Number(planDetails.price) * 10 : Number(planDetails.price),
      interval: billingCycle === 'yearly' ? 'ano' : planDetails.interval,
      billing_cycle: billingCycle
    };
  }

  const officeId = req.user?.office_id;
  if (!officeId) {
    return res.status(403).json({ error: 'Escritório do usuário não identificado' });
  }

  // Valida e aplica cupom de desconto (cupons_desconto gerenciados no Painel Admin)
  let cupomAplicado = null;
  const cupomCode = String(cupom || '').trim().toUpperCase();
  if (cupomCode) {
    let cupomRow = null;
    try {
      const result = await validateCupom(supabaseAdmin, cupomCode);
      cupomRow = result.cupom;
      if (result.error) {
        return res.status(400).json({ error: result.error });
      }
    } catch (err) {
      safeError('checkout_cupom_lookup_error', err, { officeId });
    }
    if (!cupomRow) {
      return res.status(400).json({ error: 'Cupom inválido ou inexistente' });
    }

    const { finalPrice, basePrice } = applyCupomDiscount(planDetails.price, cupomRow);
    planDetails = { ...planDetails, price: finalPrice, base_price: basePrice };
    cupomAplicado = {
      id: cupomRow.id,
      codigo: cupomRow.codigo,
      tipo: cupomRow.tipo_desconto,
      valor: Number(cupomRow.valor_desconto) || 0
    };
  }

  const stripeSecret = process.env.STRIPE_SECRET_KEY;

  if (Number(planDetails.price) <= 0) {
    logger('info', 'CHECKOUT_FREE_PLAN', { userId, officeId, plan, billingCycle, httpStatus: 200 });
    return res.status(200).json({
      free: true,
      message: 'Plano gratuito do Beta Aberto',
      plan,
      plan_details: planDetails,
      checkoutUrl: null
    });
  }

  // Modo demonstracao: sem chave Stripe configurada, retorna simulacao segura
  if (!stripeSecret) {
    logger('info', 'CHECKOUT_SIMULATED', { userId, officeId, plan, billingCycle, httpStatus: 200 });
    return res.status(200).json({
      simulated: true,
      message: 'Stripe em modo demonstração',
      plan,
      plan_details: planDetails,
      cupom: cupomAplicado ? { codigo: cupomAplicado.codigo, preco_final: planDetails.price } : null,
      checkoutUrl: null
    });
  }

  try {
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://app.nevesecosta.com.br';

    const params = new URLSearchParams();
    params.append('mode', 'subscription');
    params.append('success_url', `${baseUrl}/?tab=cases&checkout=success`);
    params.append('cancel_url', `${baseUrl}/?tab=cases&checkout=cancelled`);
    params.append('client_reference_id', officeId);
    params.append('metadata[office_id]', officeId);
    params.append('metadata[plan]', plan);
    params.append('metadata[billing_cycle]', billingCycle);
    if (cupomAplicado) {
      params.append('metadata[cupom_id]', cupomAplicado.id);
      params.append('metadata[cupom_codigo]', cupomAplicado.codigo);
    }
    params.append('line_items[0][quantity]', '1');
    params.append('line_items[0][price_data][currency]', 'brl');
    params.append('line_items[0][price_data][unit_amount]', String(Math.round(planDetails.price * 100)));
    params.append('line_items[0][price_data][recurring][interval]', billingCycle === 'yearly' ? 'year' : 'month');
    params.append('line_items[0][price_data][product_data][name]', `Plano ${planDetails.name}${billingCycle === 'yearly' ? ' (anual)' : ''}`);
    params.append('line_items[0][price_data][product_data][description]', planDetails.description);
    params.append('subscription_data[metadata][office_id]', officeId);
    params.append('subscription_data[metadata][plan]', plan);
    params.append('subscription_data[metadata][billing_cycle]', billingCycle);
    if (cupomAplicado) {
      params.append('subscription_data[metadata][cupom_id]', cupomAplicado.id);
    }

    const response = await fetch(STRIPE_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });

    const session = await response.json();

    if (!response.ok) {
      logger('error', 'CHECKOUT_STRIPE_ERROR', { userId, officeId, plan, httpStatus: 502, stripeStatus: response.status });
      return res.status(502).json({ error: 'Não foi possível criar a sessão de pagamento' });
    }

    logger('info', 'CHECKOUT_CREATED', { userId, officeId, plan, billingCycle, httpStatus: 200 });
    return res.status(200).json({
      checkoutUrl: session.url,
      session_id: session.id,
      plan,
      cupom: cupomAplicado ? { codigo: cupomAplicado.codigo, preco_final: planDetails.price } : null
    });
  } catch (error) {
    logger('error', 'CHECKOUT_ERROR', { userId, officeId, plan, httpStatus: 500 });
    return res.status(500).json({ error: 'Erro ao criar checkout' });
  }
}

export default withAuth(handler, { minRole: 'advogado' });
