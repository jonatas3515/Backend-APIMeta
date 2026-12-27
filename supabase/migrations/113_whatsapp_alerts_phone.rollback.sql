-- Rollback da migration 113
ALTER TABLE public.office_assistant_settings
  DROP COLUMN IF EXISTS whatsapp_alerts_phone;
