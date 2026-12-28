import { withAuth, supabaseAdmin } from '@/lib/auth';
import { getPlanDetails } from '@/lib/plans';
import { validateCupom, applyCupomDiscount } from '@/lib/coupons';
import logger from '@/lib/logger';
import { safeError } from '@/lib/safeLogger';

/**
 * POST /api/subscriptions/validate-cupom
 * Valida um cupom e retorna o preço com desconto para preview no checkout.
 * body: { codigo, plan, billing_cycle }
 */
async function handler(req, res) {
  const userId = req.user?.id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const { codigo, plan, billing_cycle: billingCycleField } = req.body || {};
  const billingCycle = String(billingCycleField || 'monthly').trim().toLowerCase();

  try {
    const { cupom, error } = await validateCupom(supabaseAdmin, codigo);
    if (error) {
      return res.status(400).json({ valid: false, error });
    }
    if (!cupom) {
      return res.status(400).json({ valid: false, error: 'Informe um código de cupom' });
    }

    // Resolve preço base do plano (mesma lógica do checkout: catálogo ou fallback PLANS)
    let basePrice = null;
    if (plan) {
      const { data: configuredPlan } = await supabaseAdmin
        .from('planos')
        .select('tipo,preco_mensal,preco_anual')
        .eq('tipo', plan)
        .eq('ativo', true)
        .limit(1)
        .maybeSingle();
      if (configuredPlan) {
        basePrice = billingCycle === 'yearly'
          ? Number(configuredPlan.preco_anual ?? Number(configuredPlan.preco_mensal) * 10)
          : Number(configuredPlan.preco_mensal);
      } else {
        const fallback = getPlanDetails(plan);
        if (fallback) {
          basePrice = billingCycle === 'yearly' ? Number(fallback.price) * 10 : Number(fallback.price);
        }
      }
    }

    const payload = {
      valid: true,
      codigo: cupom.codigo,
      tipo_desconto: cupom.tipo_desconto,
      valor_desconto: Number(cupom.valor_desconto) || 0,
      descricao: cupom.tipo_desconto === 'fixo'
        ? `R$ ${(Number(cupom.valor_desconto) || 0).toFixed(2).replace('.', ',')} de desconto`
        : `${cupom.valor_desconto}% de desconto`
    };
    if (Number.isFinite(basePrice)) {
      const { finalPrice } = applyCupomDiscount(basePrice, cupom);
      payload.preco_base = basePrice;
      payload.preco_final = finalPrice;
    }

    logger('info', 'CUPOM_VALIDATED', { userId, httpStatus: 200 });
    return res.status(200).json(payload);
  } catch (err) {
    safeError('cupom_validate_error', err, { userId });
    return res.status(500).json({ valid: false, error: 'Erro ao validar cupom' });
  }
}

export default withAuth(handler, { minRole: 'advogado' });
