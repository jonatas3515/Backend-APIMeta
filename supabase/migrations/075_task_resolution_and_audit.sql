-- ============================================================================
-- MIGRATION 075: Contrato de Estados, Idempotencia e Auditoria de Tarefas
-- ============================================================================
-- 1. Adiciona colunas de resolucao (resolved_at, resolved_by,
--    cancellation_reason) e chave de idempotencia (idempotency_key) em tasks.
-- 2. Adiciona chave de idempotencia (idempotency_key) em process_movements.
-- 3. Cria trigger BEFORE INSERT OR UPDATE em tasks para garantir invariante
--    entre status, done, resolved_at, resolved_by e cancellation_reason.
-- 4. Cria trigger AFTER UPDATE em tasks para registrar transicoes de status
--    em audit_logs usando exclusivamente colunas existentes e autoria da sessao.
-- 5. Revoga UPDATE/DELETE em audit_logs para perfis authenticated e anon.
-- NOTA: Nao executa UPDATE retroativo nas tarefas existentes.
-- ============================================================================

-- 1. Novas colunas e restricao de unicidade em tasks
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100);

ALTER TABLE public.tasks
  DROP CONSTRAINT IF EXISTS uq_tasks_office_idempotency,
  ADD CONSTRAINT uq_tasks_office_idempotency UNIQUE (office_id, idempotency_key);

-- 2. Coluna e restricao de unicidade em process_movements
ALTER TABLE public.process_movements
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100);

ALTER TABLE public.process_movements
  DROP CONSTRAINT IF EXISTS uq_process_movements_process_idempotency,
  ADD CONSTRAINT uq_process_movements_process_idempotency UNIQUE (case_process_id, idempotency_key);

-- 3. Trigger BEFORE INSERT OR UPDATE: Higienizacao de estado e regras de negocio
CREATE OR REPLACE FUNCTION public.fn_tasks_enforce_status_rules()
RETURNS TRIGGER AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_user_id UUID;
BEGIN
  -- Resolve autor confiavel quando houver sessao autenticada
  IF v_auth_uid IS NOT NULL THEN
    SELECT id INTO v_user_id
    FROM public.users
    WHERE auth_user_id = v_auth_uid
    LIMIT 1;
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

  -- Normaliza todos os campos acoplados sempre que for INSERT ou houver transicao/divergencia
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
      -- Cliente autenticado nao pode escolher autor; fallback so em contexto de servico (auth.uid() IS NULL)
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

DROP TRIGGER IF EXISTS trg_tasks_before_status_update ON public.tasks;
CREATE TRIGGER trg_tasks_before_status_update
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_tasks_enforce_status_rules();

-- 4. Trigger AFTER UPDATE: Trilha de auditoria na mesma transacao usando colunas existentes
CREATE OR REPLACE FUNCTION public.fn_tasks_audit_status_transition()
RETURNS TRIGGER AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_actor_id UUID;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF v_auth_uid IS NOT NULL THEN
      SELECT id INTO v_actor_id
      FROM public.users
      WHERE auth_user_id = v_auth_uid
      LIMIT 1;
    ELSE
      v_actor_id := NEW.resolved_by;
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
      NEW.id,
      'update_status',
      OLD.status,
      NEW.status,
      jsonb_build_object(
        'office_id', NEW.office_id,
        'title', NEW.title,
        'cancellation_reason', NEW.cancellation_reason,
        'resolved_at', NEW.resolved_at,
        'resolved_by', NEW.resolved_by
      ),
      NOW()
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_tasks_after_status_audit ON public.tasks;
CREATE TRIGGER trg_tasks_after_status_audit
  AFTER UPDATE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_tasks_audit_status_transition();

-- 5. Protecao de audit_logs contra mutacao por perfis da aplicacao
REVOKE UPDATE, DELETE ON public.audit_logs FROM authenticated, anon;

-- 6. Recarrega o schema cache do PostgREST (supabase-js) imediatamente
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- FIM DA MIGRATION 075
-- ============================================================================
