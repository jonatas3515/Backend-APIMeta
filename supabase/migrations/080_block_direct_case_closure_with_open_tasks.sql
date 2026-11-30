-- A browser session cannot bypass task review by updating cases directly.
-- The authenticated API uses service_role and validates reviewed_task_ids.
CREATE OR REPLACE FUNCTION public.fn_cases_guard_direct_closure()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IN ('encerrado', 'arquivado')
     AND OLD.status NOT IN ('encerrado', 'arquivado')
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND EXISTS (
       SELECT 1 FROM public.tasks
       WHERE case_id = OLD.id AND status IN ('pendente', 'em_andamento')
     )
  THEN
    RAISE EXCEPTION 'Revise as tarefas abertas pelo fluxo de encerramento antes de fechar o caso.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_guard_direct_closure ON public.cases;
CREATE TRIGGER trg_cases_guard_direct_closure
  BEFORE UPDATE OF status ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_guard_direct_closure();
