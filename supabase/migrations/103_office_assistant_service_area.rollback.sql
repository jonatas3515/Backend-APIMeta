-- Rollback da migration 103. Remove apenas a coluna adicionada por ela.

ALTER TABLE public.office_assistant_settings
  DROP CONSTRAINT IF EXISTS office_assistant_settings_service_area_length;

ALTER TABLE public.office_assistant_settings
  DROP COLUMN IF EXISTS service_area;

NOTIFY pgrst, 'reload schema';
