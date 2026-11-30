-- ============================================================================
-- ROLLBACK DA MIGRATION 077
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_cases_after_delete_audit ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_audit_delete();

DROP POLICY IF EXISTS "cases_select_tenant" ON public.cases;
DROP POLICY IF EXISTS "cases_insert_tenant" ON public.cases;
DROP POLICY IF EXISTS "cases_update_tenant" ON public.cases;
DROP POLICY IF EXISTS "cases_delete_admin_only" ON public.cases;

CREATE POLICY "cases_tenant_isolation" ON public.cases
  FOR ALL TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  )
  WITH CHECK (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

-- Restaura o índice original (apenas encerrado como status terminal)
DROP INDEX IF EXISTS idx_cases_active_per_conversation;
CREATE UNIQUE INDEX idx_cases_active_per_conversation
ON public.cases(conversation_id)
WHERE status != 'encerrado';

COMMENT ON INDEX idx_cases_active_per_conversation IS
'Garante que cada conversa tenha no maximo um caso ativo (status != encerrado). Versao pre-077.';

DELETE FROM public._agent_migrations
WHERE filename = '077_cases_hardening_and_audit.sql';

NOTIFY pgrst, 'reload schema';

COMMIT;
