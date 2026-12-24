-- Rollback da migration 112

DROP POLICY IF EXISTS service_role_bypass_office_sent_emails ON public.office_sent_emails;
DROP TABLE IF EXISTS public.office_sent_emails;

ALTER TABLE public.office_assistant_settings
  DROP COLUMN IF EXISTS feature_email_deadline_reminder,
  DROP COLUMN IF EXISTS feature_email_doc_signed;

ALTER TABLE public.user_calendar_integrations
  DROP COLUMN IF EXISTS granted_scopes;
