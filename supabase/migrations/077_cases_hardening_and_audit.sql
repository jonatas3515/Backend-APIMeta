-- ============================================================================
-- MIGRATION 077: Protecao de Exclusao de Casos (RLS + Auditoria)
-- ============================================================================
-- 1. Substitui policy FOR ALL em public.cases por policies granulares:
--    - SELECT, INSERT, UPDATE restritos ao office_id do usuario (ou master)
--    - DELETE restrito exclusivamente a role = 'admin' do escritorio (ou master)
-- 2. Cria trigger AFTER DELETE em public.cases para registrar exclusoes
--    excepcionais em public.audit_logs com autoria, incluindo contagem de
--    registros cascateados (processos, movimentacoes, tarefas afetadas).
-- 3. Atualiza idx_cases_active_per_conversation para excluir tambem 'arquivado',
--    alinhando o comportamento do indice com a logica de encerramento do modal.
-- NOTA: Nao altera dados existentes de cases nem de tasks.
-- ============================================================================

-- 1. Policies granulares em public.cases
DROP POLICY IF EXISTS "cases_tenant_isolation" ON public.cases;
DROP POLICY IF EXISTS "cases_select_tenant" ON public.cases;
DROP POLICY IF EXISTS "cases_insert_tenant" ON public.cases;
DROP POLICY IF EXISTS "cases_update_tenant" ON public.cases;
DROP POLICY IF EXISTS "cases_delete_admin_only" ON public.cases;

CREATE POLICY "cases_select_tenant" ON public.cases
  FOR SELECT TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

CREATE POLICY "cases_insert_tenant" ON public.cases
  FOR INSERT TO authenticated
  WITH CHECK (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

CREATE POLICY "cases_update_tenant" ON public.cases
  FOR UPDATE TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  )
  WITH CHECK (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

CREATE POLICY "cases_delete_admin_only" ON public.cases
  FOR DELETE TO authenticated
  USING (
    public.current_user_is_master() = true
    OR (
      office_id = public.current_user_office_id()
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.auth_user_id = auth.uid()
          AND u.role = 'admin'
      )
    )
  );

-- 2. Auditoria de exclusao fisica excepcional em cases
-- Registra autoria, dados do caso e contagem de registros cascateados
CREATE OR REPLACE FUNCTION public.fn_cases_audit_delete()
RETURNS TRIGGER AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_actor_id UUID;
  v_process_count INT;
  v_movement_count INT;
  v_task_count INT;
BEGIN
  IF v_auth_uid IS NOT NULL THEN
    SELECT id INTO v_actor_id
    FROM public.users
    WHERE auth_user_id = v_auth_uid
    LIMIT 1;
  END IF;

  -- Conta registros que serão ou foram cascateados
  SELECT COUNT(*) INTO v_process_count FROM public.case_processes WHERE case_id = OLD.id;
  SELECT COUNT(*) INTO v_movement_count
    FROM public.process_movements pm
    JOIN public.case_processes cp ON pm.case_process_id = cp.id
    WHERE cp.case_id = OLD.id;
  SELECT COUNT(*) INTO v_task_count FROM public.tasks WHERE case_id = OLD.id;

  INSERT INTO public.audit_logs (
    user_id,
    entity_type,
    entity_id,
    action,
    old_value,
    new_value,
    details,
    created_at
  ) VALUES (
    v_actor_id,
    'case',
    OLD.id,
    'delete_case',
    OLD.status,
    NULL,
    jsonb_build_object(
      'office_id', OLD.office_id,
      'title', OLD.title,
      'process_number', OLD.process_number,
      'conversation_id', OLD.conversation_id,
      'deleted_at', NOW(),
      'cascaded_processes', v_process_count,
      'cascaded_movements', v_movement_count,
      'affected_tasks', v_task_count
    ),
    NOW()
  );

  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_cases_after_delete_audit ON public.cases;
CREATE TRIGGER trg_cases_after_delete_audit
  AFTER DELETE ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_audit_delete();

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- 3. Alinha idx_cases_active_per_conversation com a logica de encerramento:
--    'arquivado' passa a ser tratado como encerrado para fins de unicidade.
--    Isso impede abrir novo caso em conversa que ja tenha caso arquivado ativo.
-- ============================================================================
DROP INDEX IF EXISTS idx_cases_active_per_conversation;

CREATE UNIQUE INDEX idx_cases_active_per_conversation
ON public.cases(conversation_id)
WHERE status NOT IN ('encerrado', 'arquivado');

COMMENT ON INDEX idx_cases_active_per_conversation IS
'Garante que cada conversa tenha no maximo um caso ativo (status nao encerrado nem arquivado). Atualizado em 077 para incluir arquivado como status terminal.';

-- ============================================================================
-- FIM DA MIGRATION 077
-- ============================================================================
