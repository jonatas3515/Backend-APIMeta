DROP POLICY IF EXISTS office_assistant_settings_select_office_admin ON public.office_assistant_settings;
DROP TRIGGER IF EXISTS trg_office_assistant_settings_updated_at ON public.office_assistant_settings;
DROP TRIGGER IF EXISTS trg_office_assistant_settings_block_office_change ON public.office_assistant_settings;
DROP TABLE IF EXISTS public.office_assistant_settings;
NOTIFY pgrst, 'reload schema';
