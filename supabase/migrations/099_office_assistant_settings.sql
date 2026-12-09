-- Configuracao estruturada do assistente por escritorio.
-- Nao existe prompt livre: o comportamento usa perfis versionados e campos
-- estruturados, preservando regras globais OAB/LGPD fora do banco.

CREATE TABLE IF NOT EXISTS public.office_assistant_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES public.offices(id) ON DELETE RESTRICT,
  assistant_name text NOT NULL,
  office_display_name text NOT NULL,
  profile_key text NOT NULL DEFAULT 'generic_v1',
  response_style text NOT NULL DEFAULT 'whatsapp_short',
  handoff_mode text NOT NULL DEFAULT 'explicit_only',
  language text NOT NULL DEFAULT 'pt-BR',
  timezone text NOT NULL DEFAULT 'America/Bahia',
  city text NULL,
  state text NULL,
  website_url text NULL,
  privacy_policy_url text NULL,
  identity_notice_enabled boolean NOT NULL DEFAULT false,
  identity_notice_image_path text NULL,
  feature_identity_notice boolean NOT NULL DEFAULT false,
  feature_labor_calculator boolean NOT NULL DEFAULT false,
  feature_process_status_inquiry boolean NOT NULL DEFAULT true,
  feature_document_intake boolean NOT NULL DEFAULT true,
  feature_handoff_human boolean NOT NULL DEFAULT true,
  business_hours jsonb NOT NULL DEFAULT '{"enabled":false}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT office_assistant_settings_office_unique UNIQUE (office_id),
  CONSTRAINT office_assistant_settings_assistant_name_length
    CHECK (length(btrim(assistant_name)) BETWEEN 2 AND 80),
  CONSTRAINT office_assistant_settings_office_name_length
    CHECK (length(btrim(office_display_name)) BETWEEN 2 AND 160),
  CONSTRAINT office_assistant_settings_profile_supported
    CHECK (profile_key IN ('generic_v1', 'neves_costa_legacy_v1')),
  CONSTRAINT office_assistant_settings_response_style_supported
    CHECK (response_style IN ('whatsapp_short')),
  CONSTRAINT office_assistant_settings_handoff_mode_supported
    CHECK (handoff_mode IN ('explicit_only', 'disabled')),
  CONSTRAINT office_assistant_settings_language_supported
    CHECK (language = 'pt-BR'),
  CONSTRAINT office_assistant_settings_timezone_format
    CHECK (timezone ~ '^[A-Za-z]+/[A-Za-z_/-]{2,60}$' AND length(timezone) <= 80),
  CONSTRAINT office_assistant_settings_city_length
    CHECK (city IS NULL OR length(btrim(city)) BETWEEN 2 AND 120),
  CONSTRAINT office_assistant_settings_state_format
    CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),
  CONSTRAINT office_assistant_settings_website_url_https
    CHECK (
      website_url IS NULL OR (
        length(website_url) <= 300
        AND website_url ~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9](/[A-Za-z0-9._~/-]*)?$'
      )
    ),
  CONSTRAINT office_assistant_settings_privacy_url_https
    CHECK (
      privacy_policy_url IS NULL OR (
        length(privacy_policy_url) <= 300
        AND privacy_policy_url ~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9](/[A-Za-z0-9._~/-]*)?$'
      )
    ),
  CONSTRAINT office_assistant_settings_identity_image_anti_ssrf
    CHECK (
      identity_notice_image_path IS NULL OR (
        length(identity_notice_image_path) <= 300
        AND identity_notice_image_path ~ '^/[A-Za-z0-9][A-Za-z0-9._/-]*$'
        AND identity_notice_image_path !~ '//'
        AND identity_notice_image_path !~ '(^|/)\.\.(/|$)'
      )
    ),
  CONSTRAINT office_assistant_settings_identity_image_required
    CHECK (identity_notice_enabled IS FALSE OR identity_notice_image_path IS NOT NULL),
  CONSTRAINT office_assistant_settings_business_hours_object
    CHECK (jsonb_typeof(business_hours) = 'object'),
  CONSTRAINT office_assistant_settings_business_hours_size
    CHECK (octet_length(business_hours::text) <= 4096)
);

COMMENT ON TABLE public.office_assistant_settings IS 'Configuracao estruturada do assistente por escritorio; sem prompt livre editavel na v1.';
COMMENT ON COLUMN public.office_assistant_settings.identity_notice_image_path IS 'Somente path local absoluto iniciado por /, sem host, protocolo, query, encoding ou traversal; nunca URL externa.';

CREATE INDEX IF NOT EXISTS idx_office_assistant_settings_profile
  ON public.office_assistant_settings (profile_key);
CREATE INDEX IF NOT EXISTS idx_office_assistant_settings_office
  ON public.office_assistant_settings (office_id);

DROP TRIGGER IF EXISTS trg_office_assistant_settings_block_office_change ON public.office_assistant_settings;
CREATE TRIGGER trg_office_assistant_settings_block_office_change
  BEFORE UPDATE OF office_id ON public.office_assistant_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

DROP TRIGGER IF EXISTS trg_office_assistant_settings_updated_at ON public.office_assistant_settings;
CREATE TRIGGER trg_office_assistant_settings_updated_at
  BEFORE UPDATE ON public.office_assistant_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.office_assistant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_assistant_settings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.office_assistant_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.office_assistant_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.office_assistant_settings TO service_role;

DROP POLICY IF EXISTS office_assistant_settings_select_office_admin ON public.office_assistant_settings;
CREATE POLICY office_assistant_settings_select_office_admin
  ON public.office_assistant_settings
  FOR SELECT TO authenticated
  USING (public.current_user_is_office_admin(office_id));

NOTIFY pgrst, 'reload schema';
