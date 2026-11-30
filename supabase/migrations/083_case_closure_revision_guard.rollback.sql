-- Coordinate with the code rollback before restoring the 081 RPC grant.
BEGIN;

REVOKE ALL ON FUNCTION public.finalize_case_with_revision(
  uuid, uuid, text, text, timestamptz, text, uuid[], jsonb
) FROM service_role;
DROP FUNCTION IF EXISTS public.finalize_case_with_revision(
  uuid, uuid, text, text, timestamptz, text, uuid[], jsonb
);
GRANT EXECUTE ON FUNCTION public.finalize_case_with_task_review(
  uuid, uuid, text, text, text, uuid[], jsonb
) TO service_role;

DROP TRIGGER IF EXISTS trg_cases_advance_revision ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_advance_revision();
DELETE FROM public._agent_migrations WHERE filename = '083_case_closure_revision_guard.sql';

NOTIFY pgrst, 'reload schema';
COMMIT;
