-- ============================================================================
-- MIGRATION 103: area de atendimento estruturada do assistente por escritorio
-- ============================================================================
-- Campo descritivo curto usado pela interface e pelo perfil generic_v1. Nao e
-- prompt livre e nao altera regras globais nem o perfil legacy da matriz.
-- Nao destrutiva: coluna nova e nullable.
-- ============================================================================

ALTER TABLE public.office_assistant_settings
  ADD COLUMN IF NOT EXISTS service_area text NULL;

ALTER TABLE public.office_assistant_settings
  DROP CONSTRAINT IF EXISTS office_assistant_settings_service_area_length;

ALTER TABLE public.office_assistant_settings
  ADD CONSTRAINT office_assistant_settings_service_area_length
    CHECK (service_area IS NULL OR (length(btrim(service_area)) BETWEEN 2 AND 120 AND octet_length(service_area) <= 300));

COMMENT ON COLUMN public.office_assistant_settings.service_area IS 'Area de atendimento estruturada e curta informada pelo escritorio; nao e system prompt.';

NOTIFY pgrst, 'reload schema';
