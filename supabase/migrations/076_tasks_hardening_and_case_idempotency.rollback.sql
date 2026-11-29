-- ============================================================================
-- ROLLBACK DA MIGRATION 076
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_tasks_after_delete_audit ON public.tasks;
DROP FUNCTION IF EXISTS public.fn_tasks_audit_delete();

ALTER TABLE public.cases
  DROP CONSTRAINT IF EXISTS uq_cases_office_idempotency,
  DROP COLUMN IF EXISTS idempotency_key;

DROP POLICY IF EXISTS "tasks_select_tenant" ON public.tasks;
DROP POLICY IF EXISTS "tasks_insert_tenant" ON public.tasks;
DROP POLICY IF EXISTS "tasks_update_tenant" ON public.tasks;
DROP POLICY IF EXISTS "tasks_delete_admin_only" ON public.tasks;

CREATE POLICY "tasks_tenant_isolation" ON public.tasks
  FOR ALL TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  )
  WITH CHECK (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

ALTER TABLE public.tasks
  ALTER COLUMN office_id SET DEFAULT '00000000-0000-0000-0000-000000000001'::uuid;

DELETE FROM public._agent_migrations
WHERE filename = '076_tasks_hardening_and_case_idempotency.sql';

NOTIFY pgrst, 'reload schema';

COMMIT;
