DELETE FROM public.office_assistant_settings
WHERE office_id = '00000000-0000-0000-0000-000000000001'::uuid
  AND profile_key = 'neves_costa_legacy_v1';
NOTIFY pgrst, 'reload schema';
