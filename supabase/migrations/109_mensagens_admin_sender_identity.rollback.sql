-- Rollback da migration 109: remove a identidade do remetente de mensagens_admin

ALTER TABLE public.mensagens_admin
  DROP CONSTRAINT IF EXISTS mensagens_admin_sender_user_id_fkey;

ALTER TABLE public.mensagens_admin
  DROP COLUMN IF EXISTS sender_user_id,
  DROP COLUMN IF EXISTS sender_name,
  DROP COLUMN IF EXISTS sender_email;
