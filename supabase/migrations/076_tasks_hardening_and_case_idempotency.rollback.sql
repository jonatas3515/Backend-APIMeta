-- ============================================================================
-- ROLLBACK DA MIGRATION 076
-- ============================================================================
-- ATENCAO (CONTINGENCIA COM PERDA DE TOKENS):
-- 1. Este rollback restaura as policies da 070, o DEFAULT da 067 e a versao
--    exata da funcao fn_tasks_enforce_status_rules() da Migration 075.
-- 2. Ao remover a coluna cases.idempotency_key, os tokens de idempotencia de
--    casos gravados apos a 076 serao descartados (nao e reversao sem perda
--    de metadados para casos criados apos a 076).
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

-- Restaura a versao exata da Migration 075 para fn_tasks_enforce_status_rules()
CREATE OR REPLACE FUNCTION public.fn_tasks_enforce_status_rules()
RETURNS TRIGGER AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_user_id UUID;
BEGIN
  IF v_auth_uid IS NOT NULL THEN
    SELECT id INTO v_user_id
    FROM public.users
    WHERE auth_user_id = v_auth_uid
    LIMIT 1;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD.done IS DISTINCT FROM NEW.done THEN
    IF NEW.done = true THEN
      NEW.status := 'concluida';
    ELSIF OLD.status = 'concluida' THEN
      NEW.status := 'pendente';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status IS NULL THEN
    NEW.status := CASE WHEN COALESCE(NEW.done, false) THEN 'concluida' ELSE 'pendente' END;
  END IF;

  IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.done IS DISTINCT FROM NEW.done THEN
    IF NEW.status IN ('pendente', 'em_andamento') THEN
      NEW.done := false;
      NEW.resolved_at := NULL;
      NEW.resolved_by := NULL;
      NEW.cancellation_reason := NULL;

    ELSIF NEW.status = 'concluida' THEN
      NEW.done := true;
      NEW.cancellation_reason := NULL;
      IF TG_OP = 'INSERT' THEN
        NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
      ELSE
        NEW.resolved_at := NOW();
      END IF;
      NEW.resolved_by := CASE WHEN v_auth_uid IS NOT NULL THEN v_user_id ELSE NEW.resolved_by END;

    ELSIF NEW.status = 'cancelada' THEN
      NEW.done := false;
      IF NEW.cancellation_reason IS NULL OR TRIM(NEW.cancellation_reason) = '' THEN
        RAISE EXCEPTION 'O cancelamento de uma tarefa exige justificativa fundamentada.';
      END IF;
      IF TG_OP = 'INSERT' THEN
        NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
      ELSE
        NEW.resolved_at := NOW();
      END IF;
      NEW.resolved_by := CASE WHEN v_auth_uid IS NOT NULL THEN v_user_id ELSE NEW.resolved_by END;

    ELSE
      RAISE EXCEPTION 'Status de tarefa invalido: %', NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DELETE FROM public._agent_migrations
WHERE filename = '076_tasks_hardening_and_case_idempotency.sql';

NOTIFY pgrst, 'reload schema';

COMMIT;
