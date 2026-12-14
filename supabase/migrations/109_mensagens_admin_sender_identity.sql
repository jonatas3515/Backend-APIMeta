-- ============================================================================
-- MIGRATION 109: Identidade do remetente em public.mensagens_admin
-- ============================================================================
-- Adiciona colunas nullable com a identidade de quem enviou cada mensagem
-- (usuário do escritório ou Admin Master), preenchidas sempre a partir da
-- sessão autenticada — nunca a partir de campos do body.
-- 100% aditiva: registros antigos permanecem com sender_* = NULL e a UI faz
-- fallback para o nome do escritório / "Admin Master".

ALTER TABLE public.mensagens_admin
  ADD COLUMN IF NOT EXISTS sender_user_id UUID NULL,
  ADD COLUMN IF NOT EXISTS sender_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS sender_email TEXT NULL;

ALTER TABLE public.mensagens_admin
  DROP CONSTRAINT IF EXISTS mensagens_admin_sender_user_id_fkey;

ALTER TABLE public.mensagens_admin
  ADD CONSTRAINT mensagens_admin_sender_user_id_fkey
  FOREIGN KEY (sender_user_id)
  REFERENCES public.users(id)
  ON DELETE SET NULL;
