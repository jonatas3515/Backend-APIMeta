REVOKE ALL ON FUNCTION public.mark_case_fee_received(uuid, uuid, text, timestamptz, text, text) FROM service_role;
DROP FUNCTION IF EXISTS public.mark_case_fee_received(uuid, uuid, text, timestamptz, text, text);
NOTIFY pgrst, 'reload schema';
