-- Active status must apply to browser queries, not just server API calls.
CREATE OR REPLACE FUNCTION public.current_user_is_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND is_active IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_office_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT office_id FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active IS TRUE LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_master()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE((
    SELECT is_master FROM public.users
    WHERE auth_user_id = auth.uid() AND is_active IS TRUE LIMIT 1
  ), false);
$$;

-- The service role API is the only writer of identity, roles and active state.
DROP POLICY IF EXISTS users_isolation_modify ON public.users;
REVOKE INSERT, UPDATE, DELETE ON public.users FROM authenticated;

DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'users', 'cases', 'tasks', 'conversations', 'case_processes',
    'case_documents', 'case_document_checklists', 'case_events',
    'process_movements', 'process_query_logs', 'internal_notes',
    'generated_documents', 'document_checklist_requests', 'fee_simulations',
    'chat_reminders'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS active_user_guard ON public.%I', v_table);
    EXECUTE format(
      'CREATE POLICY active_user_guard ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
       USING (public.current_user_is_active())
       WITH CHECK (public.current_user_is_active())', v_table
    );
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
