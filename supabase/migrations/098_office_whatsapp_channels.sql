-- Registry backend-only de canais WhatsApp por escritorio.
-- Nenhum token fica legivel nesta tabela; canais novos usam campos cifrados e
-- apenas a matriz pode continuar no modo legado baseado em variaveis de ambiente.

CREATE TABLE IF NOT EXISTS public.office_whatsapp_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES public.offices(id) ON DELETE RESTRICT,
  channel_key text NOT NULL DEFAULT 'primary',
  provider text NOT NULL DEFAULT 'meta_whatsapp',
  display_name text NOT NULL DEFAULT 'WhatsApp principal',
  phone_number_id text NOT NULL,
  waba_id text NULL,
  display_phone_number text NULL,
  credential_source text NOT NULL DEFAULT 'encrypted_channel',
  access_token_encrypted text NULL,
  verify_token_encrypted text NULL,
  app_secret_encrypted text NULL,
  encryption_key_version text NULL,
  status text NOT NULL DEFAULT 'active',
  last_healthcheck_at timestamptz NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT office_whatsapp_channels_key_format
    CHECK (channel_key ~ '^[a-z0-9][a-z0-9_-]{0,49}$'),
  CONSTRAINT office_whatsapp_channels_provider_supported
    CHECK (provider = 'meta_whatsapp'),
  CONSTRAINT office_whatsapp_channels_display_name_length
    CHECK (length(btrim(display_name)) BETWEEN 2 AND 120),
  CONSTRAINT office_whatsapp_channels_phone_number_id_format
    CHECK (phone_number_id ~ '^[0-9]{5,32}$'),
  CONSTRAINT office_whatsapp_channels_waba_id_format
    CHECK (waba_id IS NULL OR waba_id ~ '^[0-9]{5,32}$'),
  CONSTRAINT office_whatsapp_channels_display_phone_format
    CHECK (display_phone_number IS NULL OR display_phone_number ~ '^\+?[0-9]{8,20}$'),
  CONSTRAINT office_whatsapp_channels_credential_source_supported
    CHECK (credential_source IN ('encrypted_channel', 'legacy_matrix_env')),
  CONSTRAINT office_whatsapp_channels_legacy_matrix_env_only_matrix
    CHECK (
      credential_source <> 'legacy_matrix_env'
      OR office_id = '00000000-0000-0000-0000-000000000001'::uuid
    ),
  CONSTRAINT office_whatsapp_channels_key_version_supported
    CHECK (encryption_key_version IS NULL OR encryption_key_version = 'whatsapp_channel_key_v1'),
  CONSTRAINT office_whatsapp_channels_access_token_is_ciphertext
    CHECK (access_token_encrypted IS NULL OR access_token_encrypted ~ '^[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]+$'),
  CONSTRAINT office_whatsapp_channels_verify_token_is_ciphertext
    CHECK (verify_token_encrypted IS NULL OR verify_token_encrypted ~ '^[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]+$'),
  CONSTRAINT office_whatsapp_channels_app_secret_is_ciphertext
    CHECK (app_secret_encrypted IS NULL OR app_secret_encrypted ~ '^[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]+$'),
  CONSTRAINT office_whatsapp_channels_status_supported
    CHECK (status IN ('active', 'inactive', 'disabled')),
  CONSTRAINT office_whatsapp_channels_metadata_object
    CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT office_whatsapp_channels_metadata_size
    CHECK (octet_length(metadata::text) <= 8192),
  CONSTRAINT office_whatsapp_channels_office_key_unique
    UNIQUE (office_id, channel_key),
  CONSTRAINT office_whatsapp_channels_phone_number_id_unique
    UNIQUE (phone_number_id)
);

COMMENT ON TABLE public.office_whatsapp_channels IS 'Canais WhatsApp por escritorio; backend-only, segredos sempre cifrados ou ausentes no modo legacy da matriz.';
COMMENT ON COLUMN public.office_whatsapp_channels.credential_source IS 'encrypted_channel para novos tenants; legacy_matrix_env exclusivamente para transicao da matriz Neves & Costa.';

CREATE UNIQUE INDEX IF NOT EXISTS office_whatsapp_channels_one_legacy_matrix_env
  ON public.office_whatsapp_channels ((credential_source))
  WHERE credential_source = 'legacy_matrix_env';
CREATE INDEX IF NOT EXISTS idx_office_whatsapp_channels_office_status
  ON public.office_whatsapp_channels (office_id, status);
CREATE INDEX IF NOT EXISTS idx_office_whatsapp_channels_phone_number_id
  ON public.office_whatsapp_channels (phone_number_id);

CREATE OR REPLACE FUNCTION public.current_user_is_office_admin(p_office_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND u.is_active IS TRUE
      AND (
        u.is_master IS TRUE
        OR (u.office_id = p_office_id AND u.role = 'admin')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.current_user_is_office_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_is_office_admin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_block_office_id_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.office_id IS DISTINCT FROM OLD.office_id THEN
    RAISE EXCEPTION 'office_id nao pode ser alterado apos a criacao do registro.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_office_whatsapp_channels_block_office_change ON public.office_whatsapp_channels;
CREATE TRIGGER trg_office_whatsapp_channels_block_office_change
  BEFORE UPDATE OF office_id ON public.office_whatsapp_channels
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

DROP TRIGGER IF EXISTS trg_office_whatsapp_channels_updated_at ON public.office_whatsapp_channels;
CREATE TRIGGER trg_office_whatsapp_channels_updated_at
  BEFORE UPDATE ON public.office_whatsapp_channels
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.office_whatsapp_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.office_whatsapp_channels FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.office_whatsapp_channels FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.office_whatsapp_channels TO service_role;

NOTIFY pgrst, 'reload schema';
