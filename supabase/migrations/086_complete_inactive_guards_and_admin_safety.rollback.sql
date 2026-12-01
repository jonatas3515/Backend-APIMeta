BEGIN;
DROP TRIGGER IF EXISTS trg_users_guard_last_active_admin ON public.users;
DROP FUNCTION IF EXISTS public.fn_guard_last_active_office_admin();
DROP POLICY IF EXISTS disabled_office_user_guard ON storage.objects;
DROP FUNCTION IF EXISTS public.current_user_not_disabled();
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'case_insights', 'chat_clients', 'document_checklist_templates',
    'document_review_logs', 'document_signatures', 'document_templates',
    'fee_adjustment_rules', 'fee_service_catalog', 'fee_uploaded_tables',
    'knowledge_chunks', 'knowledge_query_logs', 'legal_routines',
    'messages', 'triage_history'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS active_user_guard ON public.%I', v_table);
  END LOOP;
END;
$$;
DELETE FROM public._agent_migrations WHERE filename = '086_complete_inactive_guards_and_admin_safety.sql';
NOTIFY pgrst, 'reload schema';
COMMIT;
