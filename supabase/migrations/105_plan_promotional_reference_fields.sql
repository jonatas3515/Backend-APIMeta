-- Migration 105: campos promocionais públicos para vitrine de planos.
-- Aditivo e nullable: permite mostrar preço de referência riscado e selo
-- promocional sem alterar os preços reais cobrados em preco_mensal/anual.

ALTER TABLE public.planos
  ADD COLUMN IF NOT EXISTS preco_referencia_mensal NUMERIC(12,2);

ALTER TABLE public.planos
  ADD COLUMN IF NOT EXISTS preco_referencia_anual NUMERIC(12,2);

ALTER TABLE public.planos
  ADD COLUMN IF NOT EXISTS selo_promocional VARCHAR(120);

COMMENT ON COLUMN public.planos.preco_referencia_mensal IS 'Preço mensal de referência exibido como valor riscado na vitrine pública';
COMMENT ON COLUMN public.planos.preco_referencia_anual IS 'Preço anual de referência exibido como valor riscado na vitrine pública';
COMMENT ON COLUMN public.planos.selo_promocional IS 'Selo público opcional para promoções, ex.: Grátis na fase de testes';
