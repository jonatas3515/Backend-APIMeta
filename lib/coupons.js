/**
 * Cupons de desconto (tabela cupons_desconto, gerenciada no Painel Admin).
 * Validação compartilhada entre create-checkout e validate-cupom.
 */

export const MIN_CHARGE_BRL = 0.5; // Stripe exige cobrança mínima — desconto nunca zera o valor

/**
 * Busca e valida um cupom pelo código.
 * @returns {{ cupom: object|null, error: string|null }}
 */
export async function validateCupom(supabaseAdmin, codigo) {
  const code = String(codigo || '').trim().toUpperCase();
  if (!code) return { cupom: null, error: null };

  const { data: cupomRow, error } = await supabaseAdmin
    .from('cupons_desconto')
    .select('id, codigo, tipo_desconto, valor_desconto, validade, uso_maximo, usos_realizados, ativo')
    .eq('codigo', code)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!cupomRow) return { cupom: null, error: 'Cupom inválido ou inexistente' };
  if (cupomRow.ativo === false) return { cupom: null, error: 'Cupom inativo' };
  if (cupomRow.validade && new Date(cupomRow.validade) < new Date()) {
    return { cupom: null, error: 'Cupom expirado' };
  }
  const usoMax = Number(cupomRow.uso_maximo);
  if (Number.isFinite(usoMax) && usoMax > 0 && Number(cupomRow.usos_realizados || 0) >= usoMax) {
    return { cupom: null, error: 'Cupom esgotado (limite de usos atingido)' };
  }
  return { cupom: cupomRow, error: null };
}

/**
 * Aplica o desconto do cupom sobre um preço base.
 * @returns {{ finalPrice: number, basePrice: number }}
 */
export function applyCupomDiscount(basePrice, cupom) {
  const base = Number(basePrice) || 0;
  const valor = Number(cupom?.valor_desconto) || 0;
  const finalPrice = cupom?.tipo_desconto === 'fixo'
    ? base - valor
    : base * (1 - Math.min(Math.max(valor, 0), 100) / 100);
  return { finalPrice: Math.max(MIN_CHARGE_BRL, Number(finalPrice.toFixed(2))), basePrice: base };
}
