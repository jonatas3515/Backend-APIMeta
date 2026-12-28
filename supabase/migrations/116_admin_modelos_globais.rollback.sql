-- Rollback da migration 116
-- Remove os templates globais migrados a partir da biblioteca legada
DELETE FROM public.document_templates
WHERE is_global = true AND created_by = 'admin-master';

ALTER TABLE public.document_templates
  DROP COLUMN IF EXISTS file_url;
