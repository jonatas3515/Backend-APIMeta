BEGIN;

DROP TRIGGER IF EXISTS trg_cases_block_terminal_insert ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_block_terminal_insert();
DELETE FROM public._agent_migrations WHERE filename = '082_block_terminal_case_creation.sql';

COMMIT;
