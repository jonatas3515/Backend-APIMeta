BEGIN;
DO $$
DECLARE v_table text;
BEGIN
  FOR v_table IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS disabled_office_member_guard ON public.%I', v_table);
  END LOOP;
END;
$$;
DELETE FROM public._agent_migrations WHERE filename = '088_block_disabled_members_in_public_rls.sql';
NOTIFY pgrst, 'reload schema';
COMMIT;
