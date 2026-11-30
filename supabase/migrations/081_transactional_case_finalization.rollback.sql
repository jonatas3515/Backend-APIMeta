-- Coordinate with a code rollback: the new UI calls this function.
BEGIN;

REVOKE ALL ON FUNCTION public.finalize_case_with_task_review(
  uuid, uuid, text, text, text, uuid[], jsonb
) FROM service_role;
DROP FUNCTION IF EXISTS public.finalize_case_with_task_review(
  uuid, uuid, text, text, text, uuid[], jsonb
);

-- Restore the guard installed by 080 without removing the other Stage 1 policies.
CREATE OR REPLACE FUNCTION public.fn_cases_guard_direct_closure()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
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

DELETE FROM public._agent_migrations
WHERE filename = '081_transactional_case_finalization.sql';

NOTIFY pgrst, 'reload schema';
COMMIT;
