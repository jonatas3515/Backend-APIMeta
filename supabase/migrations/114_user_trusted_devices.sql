-- Migration 114: Dispositivos confiáveis (pular TOTP por 30 dias)
-- Guarda apenas o hash SHA-256 do token do dispositivo; o token cru fica
-- no localStorage do navegador. Sem policies de RLS = acesso só via service role.

CREATE TABLE IF NOT EXISTS public.user_trusted_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_trusted_devices_token_hash
  ON public.user_trusted_devices(token_hash);

CREATE INDEX IF NOT EXISTS idx_user_trusted_devices_user
  ON public.user_trusted_devices(auth_user_id);

ALTER TABLE public.user_trusted_devices ENABLE ROW LEVEL SECURITY;
