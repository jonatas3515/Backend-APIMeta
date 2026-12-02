BEGIN;
DROP POLICY IF EXISTS cases_role_visibility_guard ON public.cases;
DROP FUNCTION IF EXISTS public.current_user_can_access_case(uuid, uuid);
DELETE FROM public._agent_migrations WHERE filename = '091_unify_case_visibility_by_role.sql';
NOTIFY pgrst, 'reload schema';
COMMIT;
