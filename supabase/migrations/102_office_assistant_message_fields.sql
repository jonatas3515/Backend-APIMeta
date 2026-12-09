-- ============================================================================
-- MIGRATION 102: mensagens estruturadas do assistente por escritorio
-- ============================================================================
-- Adiciona campos de mensagens operacionais curtas (LGPD, privacidade,
-- handoff e cancelamento). Eles NAO sao prompts livres: o system prompt e as
-- regras globais permanecem em codigo versionado. Esses textos sao somente
-- respostas operacionais deterministicas enviadas ao cliente.
-- Nao destrutiva: colunas novas e nullable; perfis existentes continuam
-- usando os defaults imutaveis ate serem configurados explicitamente.
-- ============================================================================

ALTER TABLE public.office_assistant_settings
  ADD COLUMN IF NOT EXISTS lgpd_notice_text text NULL,
  ADD COLUMN IF NOT EXISTS privacy_reply_text text NULL,
  ADD COLUMN IF NOT EXISTS handoff_reply_text text NULL,
  ADD COLUMN IF NOT EXISTS cancel_reply_text text NULL;

ALTER TABLE public.office_assistant_settings
  DROP CONSTRAINT IF EXISTS office_assistant_settings_lgpd_notice_length,
  DROP CONSTRAINT IF EXISTS office_assistant_settings_privacy_reply_length,
  DROP CONSTRAINT IF EXISTS office_assistant_settings_handoff_reply_length,
  DROP CONSTRAINT IF EXISTS office_assistant_settings_cancel_reply_length;

ALTER TABLE public.office_assistant_settings
  ADD CONSTRAINT office_assistant_settings_lgpd_notice_length
    CHECK (lgpd_notice_text IS NULL OR (length(btrim(lgpd_notice_text)) BETWEEN 10 AND 1000 AND octet_length(lgpd_notice_text) <= 2048)),
  ADD CONSTRAINT office_assistant_settings_privacy_reply_length
    CHECK (privacy_reply_text IS NULL OR (length(btrim(privacy_reply_text)) BETWEEN 10 AND 1000 AND octet_length(privacy_reply_text) <= 2048)),
  ADD CONSTRAINT office_assistant_settings_handoff_reply_length
    CHECK (handoff_reply_text IS NULL OR (length(btrim(handoff_reply_text)) BETWEEN 10 AND 1000 AND octet_length(handoff_reply_text) <= 2048)),
  ADD CONSTRAINT office_assistant_settings_cancel_reply_length
    CHECK (cancel_reply_text IS NULL OR (length(btrim(cancel_reply_text)) BETWEEN 10 AND 1000 AND octet_length(cancel_reply_text) <= 2048));

COMMENT ON COLUMN public.office_assistant_settings.lgpd_notice_text IS 'Mensagem operacional LGPD estruturada; nao e system prompt nem instrucao de modelo.';
COMMENT ON COLUMN public.office_assistant_settings.privacy_reply_text IS 'Resposta operacional de revogacao/exclusao/oposicao; nao e system prompt.';
COMMENT ON COLUMN public.office_assistant_settings.handoff_reply_text IS 'Resposta operacional de handoff humano; nao e system prompt.';
COMMENT ON COLUMN public.office_assistant_settings.cancel_reply_text IS 'Resposta operacional de cancelamento de fluxo; nao e system prompt.';

NOTIFY pgrst, 'reload schema';
