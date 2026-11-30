-- Reject a closure if ANY case field changed while the lawyer reviewed tasks.
CREATE OR REPLACE FUNCTION public.fn_cases_advance_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := GREATEST(
    clock_timestamp(),
    COALESCE(OLD.updated_at, '-infinity'::timestamptz) + interval '1 microsecond'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_advance_revision ON public.cases;
CREATE TRIGGER trg_cases_advance_revision
  BEFORE UPDATE ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_advance_revision();

-- Keep the 081 implementation as the transaction core. Only this wrapper is
-- callable through PostgREST; it locks the case before checking the revision.
CREATE OR REPLACE FUNCTION public.finalize_case_with_revision(
  p_case_id uuid,
  p_actor_id uuid,
  p_expected_status text,
  p_expected_notes text,
  p_expected_updated_at timestamptz,
  p_notes text,
  p_expected_task_ids uuid[],
  p_actions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated_at timestamptz;
BEGIN
  SELECT updated_at INTO v_updated_at
  FROM public.cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caso nao encontrado.' USING ERRCODE = '42501';
  END IF;
  IF v_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'O caso mudou durante a revisao. Recarregue antes de encerrar.'
      USING ERRCODE = '40001';
  END IF;
  RETURN public.finalize_case_with_task_review(
    p_case_id, p_actor_id, p_expected_status, p_expected_notes,
    p_notes, p_expected_task_ids, p_actions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_case_with_task_review(
  uuid, uuid, text, text, text, uuid[], jsonb
) FROM service_role;
REVOKE ALL ON FUNCTION public.finalize_case_with_revision(
  uuid, uuid, text, text, timestamptz, text, uuid[], jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_case_with_revision(
  uuid, uuid, text, text, timestamptz, text, uuid[], jsonb
) TO service_role;

NOTIFY pgrst, 'reload schema';
