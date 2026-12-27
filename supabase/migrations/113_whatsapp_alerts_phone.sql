-- Migration 113: WhatsApp de alertas por escritório (multitenancy)
-- Antes: JONATAS_PHONE/TARGET_PHONE hardcoded nos endpoints de alerta —
-- qualquer escritório cadastrado enviaria seus alertas ao celular da matriz.
-- Agora: cada escritório configura seu próprio número em office_assistant_settings.

ALTER TABLE public.office_assistant_settings
  ADD COLUMN IF NOT EXISTS whatsapp_alerts_phone TEXT;

COMMENT ON COLUMN public.office_assistant_settings.whatsapp_alerts_phone IS
  'Número WhatsApp (somente dígitos, com DDI) que recebe os alertas de prazo/agenda do escritório. NULL = alertas desativados.';

-- Preserva o comportamento atual para a matriz (Neves & Costa):
UPDATE public.office_assistant_settings
SET whatsapp_alerts_phone = '5573999348552'
WHERE office_id = '00000000-0000-0000-0000-000000000001';
