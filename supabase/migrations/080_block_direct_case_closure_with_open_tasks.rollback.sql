BEGIN;

DROP TRIGGER IF EXISTS trg_cases_guard_direct_closure ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_guard_direct_closure();

DELETE FROM public._agent_migrations
WHERE filename = '080_block_direct_case_closure_with_open_tasks.sql';

COMMIT;
