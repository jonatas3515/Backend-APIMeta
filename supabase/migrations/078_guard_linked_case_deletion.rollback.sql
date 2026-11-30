-- Only undo after assessing whether admin deletion of linked cases should be allowed.
BEGIN;

DROP TRIGGER IF EXISTS trg_cases_before_linked_delete ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_prevent_linked_delete();

DELETE FROM public._agent_migrations
WHERE filename = '078_guard_linked_case_deletion.sql';

COMMIT;
