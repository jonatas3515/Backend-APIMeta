-- ============================================================================
-- MIGRATION 076: Hardening de RLS, office_id, Auditoria de Delete e Idempotencia de Cases
-- ============================================================================
-- 1. Substitui policy FOR ALL em tasks por policies granulares:
--    - SELECT, INSERT, UPDATE restritos ao office_id do usuario (ou master)
--    - DELETE restrito exclusivamente a role IN ('admin', 'master') do escritorio (ou master)
-- 2. Remove DEFAULT matriz de tasks.office_id (usa current_user_office_id()) e
--    reforca no trigger BEFORE INSERT que:
--    - usuario autenticado nao-master sempre recebe office_id da propria sessao
--    - service_role sem office_id tenta inferir via case_id ou falha explicitamente
-- 3. Adiciona trigger AFTER DELETE em tasks para auditar exclusoes excepcionais.
-- 4. Adiciona idempotency_key + UNIQUE (office_id, idempotency_key) em cases.
-- ============================================================================

-- 1. Policies granulares em public.tasks
DROP POLICY IF EXISTS "tasks_tenant_isolation" ON public.tasks;
DROP POLICY IF EXISTS "tasks_select_tenant" ON public.tasks;
DROP POLICY IF EXISTS "tasks_insert_tenant" ON public.tasks;
DROP POLICY IF EXISTS "tasks_update_tenant" ON public.tasks;
DROP POLICY IF EXISTS "tasks_delete_admin_only" ON public.tasks;

CREATE POLICY "tasks_select_tenant" ON public.tasks
  FOR SELECT TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

CREATE POLICY "tasks_insert_tenant" ON public.tasks
  FOR INSERT TO authenticated
  WITH CHECK (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

CREATE POLICY "tasks_update_tenant" ON public.tasks
  FOR UPDATE TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  )
  WITH CHECK (
    office_id = public.current_user_office_id()
    OR public.current_user_is_master() = true
  );

CREATE POLICY "tasks_delete_admin_only" ON public.tasks
  FOR DELETE TO authenticated
  USING (
    public.current_user_is_master() = true
    OR (
      office_id = public.current_user_office_id()
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.auth_user_id = auth.uid()
          AND u.role IN ('admin', 'master')
      )
    )
  );

-- 2. Default seguro para tasks.office_id (sem hardcoded matriz)
ALTER TABLE public.tasks
  ALTER COLUMN office_id SET DEFAULT public.current_user_office_id();

-- 3. Atualiza trigger BEFORE INSERT OR UPDATE em tasks para impor office_id no servidor
CREATE OR REPLACE FUNCTION public.fn_tasks_enforce_status_rules()
RETURNS TRIGGER AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_user_id UUID;
  v_user_office_id UUID;
  v_is_master BOOLEAN := false;
BEGIN
  IF v_auth_uid IS NOT NULL THEN
    SELECT id, office_id, (role = 'master')
    INTO v_user_id, v_user_office_id, v_is_master
    FROM public.users
    WHERE auth_user_id = v_auth_uid
    LIMIT 1;
  END IF;

  -- Imposicao de office_id no INSERT
  IF TG_OP = 'INSERT' THEN
    IF v_auth_uid IS NOT NULL THEN
      IF v_is_master THEN
        NEW.office_id := COALESCE(NEW.office_id, v_user_office_id);
      ELSE
        -- Usuario nao-master nunca pode escolher outro office_id
        NEW.office_id := v_user_office_id;
      END IF;
    ELSE
      -- Contexto service_role/backend: infere pelo case_id se ausente; nunca deixa sem escritorio
      IF NEW.office_id IS NULL AND NEW.case_id IS NOT NULL THEN
        SELECT office_id INTO NEW.office_id FROM public.cases WHERE id = NEW.case_id LIMIT 1;
      END IF;
      IF NEW.office_id IS NULL THEN
        RAISE EXCEPTION 'office_id obrigatorio ao criar tarefa fora de sessao autenticada.';
      END IF;
    END IF;
  END IF;

  -- Se UPDATE alterou apenas `done` sem alterar `status`, sincroniza `status` primeiro
  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD.done IS DISTINCT FROM NEW.done THEN
    IF NEW.done = true THEN
      NEW.status := 'concluida';
    ELSIF OLD.status = 'concluida' THEN
      NEW.status := 'pendente';
    END IF;
  END IF;

  -- Garante default seguro em INSERT
  IF TG_OP = 'INSERT' AND NEW.status IS NULL THEN
    NEW.status := CASE WHEN COALESCE(NEW.done, false) THEN 'concluida' ELSE 'pendente' END;
  END IF;

  -- Normaliza todos os campos acoplados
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

-- 4. Auditoria de exclusao fisica excepcional em tasks
CREATE OR REPLACE FUNCTION public.fn_tasks_audit_delete()
RETURNS TRIGGER AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_actor_id UUID;
BEGIN
  IF v_auth_uid IS NOT NULL THEN
    SELECT id INTO v_actor_id
    FROM public.users
    WHERE auth_user_id = v_auth_uid
    LIMIT 1;
  END IF;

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
    'task',
    OLD.id,
    'delete_task',
    OLD.status,
    NULL,
    jsonb_build_object(
      'office_id', OLD.office_id,
      'case_id', OLD.case_id,
      'title', OLD.title,
      'deleted_at', NOW()
    ),
    NOW()
  );

  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_tasks_after_delete_audit ON public.tasks;
CREATE TRIGGER trg_tasks_after_delete_audit
  AFTER DELETE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_tasks_audit_delete();

-- 5. Idempotencia para criacao de casos novos (cases)
ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100);

ALTER TABLE public.cases
  DROP CONSTRAINT IF EXISTS uq_cases_office_idempotency,
  ADD CONSTRAINT uq_cases_office_idempotency UNIQUE (office_id, idempotency_key);

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- FIM DA MIGRATION 076
-- ============================================================================
