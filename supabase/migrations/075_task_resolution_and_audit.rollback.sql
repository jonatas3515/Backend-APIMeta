-- ============================================================================
-- ROLLBACK DA MIGRATION 075: Reverte esquema, triggers e constraints da 075
-- ============================================================================
-- Uso exclusivo em caso de necessidade de rollback de esquema apos a 075.
-- Nao apaga dados pre-existentes das tarefas.
-- ============================================================================

BEGIN;

-- 1. Remove triggers e funcoes da 075
DROP TRIGGER IF EXISTS trg_tasks_before_status_update ON public.tasks;
DROP TRIGGER IF EXISTS trg_tasks_after_status_audit ON public.tasks;
DROP FUNCTION IF EXISTS public.fn_tasks_enforce_status_rules();
DROP FUNCTION IF EXISTS public.fn_tasks_audit_status_transition();

-- 2. Remove constraints de idempotencia
ALTER TABLE public.tasks
  DROP CONSTRAINT IF EXISTS uq_tasks_office_idempotency;

ALTER TABLE public.process_movements
  DROP CONSTRAINT IF EXISTS uq_process_movements_process_idempotency;

-- 3. Remove colunas adicionadas pela 075
ALTER TABLE public.tasks
  DROP COLUMN IF EXISTS resolved_at,
  DROP COLUMN IF EXISTS resolved_by,
  DROP COLUMN IF EXISTS cancellation_reason,
  DROP COLUMN IF EXISTS idempotency_key;

ALTER TABLE public.process_movements
  DROP COLUMN IF EXISTS idempotency_key;

-- 4. Remove registro da 075 do rastreador
DELETE FROM public._agent_migrations
WHERE filename = '075_task_resolution_and_audit.sql';

NOTIFY pgrst, 'reload schema';

COMMIT;
