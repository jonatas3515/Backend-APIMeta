-- Coordinated rollback only: this restores the old, overly broad browser grants.
BEGIN;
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
  END LOOP;
END;
$$;

CREATE POLICY users_isolation_modify ON public.users
  FOR ALL TO authenticated
  USING (office_id = public.current_user_office_id() OR public.current_user_is_master() = true)
  WITH CHECK (office_id = public.current_user_office_id() OR public.current_user_is_master() = true);
GRANT INSERT, UPDATE, DELETE ON public.users TO authenticated;

CREATE OR REPLACE FUNCTION public.current_user_office_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ SELECT office_id FROM public.users WHERE auth_user_id = auth.uid() LIMIT 1; $$;
CREATE OR REPLACE FUNCTION public.current_user_is_master()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ SELECT COALESCE(is_master, false) FROM public.users WHERE auth_user_id = auth.uid() LIMIT 1; $$;
DROP FUNCTION public.current_user_is_active();
DELETE FROM public._agent_migrations WHERE filename = '084_guard_inactive_users_and_direct_user_writes.sql';
NOTIFY pgrst, 'reload schema';
COMMIT;
