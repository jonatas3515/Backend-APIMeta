-- Rollback da migration 115
ALTER TABLE public.mensagens_admin
  DROP COLUMN IF EXISTS anexos;

DELETE FROM storage.buckets WHERE id = 'support-files';
