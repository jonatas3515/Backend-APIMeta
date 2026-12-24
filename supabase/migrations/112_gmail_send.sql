-- ============================================================================
-- MIGRATION 112: Envio de e-mails via Gmail API (gmail.send)
-- ============================================================================

-- Escopos efetivamente concedidos no consentimento OAuth (token response.scope)
ALTER TABLE public.user_calendar_integrations
  ADD COLUMN IF NOT EXISTS granted_scopes TEXT;

-- Toggles por escritório (opt-in): notificações automáticas por e-mail ao cliente
ALTER TABLE public.office_assistant_settings
  ADD COLUMN IF NOT EXISTS feature_email_deadline_reminder BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS feature_email_doc_signed BOOLEAN NOT NULL DEFAULT false;

-- Auditoria + idempotência de todos os e-mails enviados pela plataforma
CREATE TABLE IF NOT EXISTS public.office_sent_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id UUID NOT NULL REFERENCES public.offices(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  case_id UUID REFERENCES public.cases(id) ON DELETE SET NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  dedup_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'sent',
  error_message TEXT,
  gmail_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT office_sent_emails_trigger_check
    CHECK (trigger_type IN ('manual', 'deadline_reminder', 'doc_signed')),
  CONSTRAINT office_sent_emails_status_check
    CHECK (status IN ('sent', 'failed', 'skipped'))
);

CREATE INDEX IF NOT EXISTS idx_office_sent_emails_office
  ON public.office_sent_emails(office_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_office_sent_emails_dedup
  ON public.office_sent_emails(dedup_key)
  WHERE dedup_key IS NOT NULL;

ALTER TABLE public.office_sent_emails ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'office_sent_emails' AND policyname = 'service_role_bypass_office_sent_emails'
  ) THEN
    CREATE POLICY service_role_bypass_office_sent_emails
      ON public.office_sent_emails
      FOR ALL TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
