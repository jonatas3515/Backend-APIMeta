-- A banned Auth session can retain an access token until JWT expiry. Apply a
-- restrictive check to all RLS-enabled public tables, including legacy website
-- tables. Website Auth users without an office profile retain their old access.
DO $$
DECLARE v_table text;
BEGIN
  FOR v_table IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS disabled_office_member_guard ON public.%I', v_table);
    EXECUTE format(
      'CREATE POLICY disabled_office_member_guard ON public.%I
       AS RESTRICTIVE FOR ALL TO authenticated
       USING ((SELECT public.current_user_not_disabled()))
       WITH CHECK ((SELECT public.current_user_not_disabled()))', v_table
    );
  END LOOP;
END;
$$;
NOTIFY pgrst, 'reload schema';
