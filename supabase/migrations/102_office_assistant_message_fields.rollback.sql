-- Rollback da migration 102. Remove apenas as colunas adicionadas por ela.

ALTER TABLE public.office_assistant_settings
  DROP CONSTRAINT IF EXISTS office_assistant_settings_lgpd_notice_length,
  DROP CONSTRAINT IF EXISTS office_assistant_settings_privacy_reply_length,
  DROP CONSTRAINT IF EXISTS office_assistant_settings_handoff_reply_length,
  DROP CONSTRAINT IF EXISTS office_assistant_settings_cancel_reply_length;

ALTER TABLE public.office_assistant_settings
  DROP COLUMN IF EXISTS lgpd_notice_text,
  DROP COLUMN IF EXISTS privacy_reply_text,
  DROP COLUMN IF EXISTS handoff_reply_text,
  DROP COLUMN IF EXISTS cancel_reply_text;

NOTIFY pgrst, 'reload schema';
