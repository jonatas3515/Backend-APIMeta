-- Rollback da migration 108: remove theme_mode de public.users

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_theme_mode_check;

ALTER TABLE public.users
  DROP COLUMN IF EXISTS theme_mode;
