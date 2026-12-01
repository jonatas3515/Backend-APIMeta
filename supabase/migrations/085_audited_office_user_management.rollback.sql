BEGIN;
DROP FUNCTION IF EXISTS public.manage_office_user(uuid, uuid, text, text, text, text, boolean, text);
DELETE FROM public._agent_migrations WHERE filename = '085_audited_office_user_management.sql';
NOTIFY pgrst, 'reload schema';
COMMIT;
