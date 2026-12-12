-- ============================================================================
-- MIGRATION 108: Preferência de tema (claro/escuro) por usuário
-- ============================================================================
-- Adiciona users.theme_mode ('dark' | 'light', padrão 'dark') para persistir a
-- escolha de tema da área logada por usuário. Valores existentes viram 'dark',
-- preservando 100% o comportamento visual atual.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS theme_mode TEXT NOT NULL DEFAULT 'dark';

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_theme_mode_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_theme_mode_check
  CHECK (theme_mode IN ('dark', 'light'));
