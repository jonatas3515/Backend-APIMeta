-- Per-installment contractual fee receipts and independent sucumbencia fee tracking.
-- Legacy fee configuration remains in the flat [HONORARIOS:] notes payload.
-- Only receipt state and sucumbencia metadata live in cases.fee_management.

ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS fee_management jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.cases
  DROP CONSTRAINT IF EXISTS cases_fee_management_object;
ALTER TABLE public.cases
  ADD CONSTRAINT cases_fee_management_object
  CHECK (jsonb_typeof(fee_management) = 'object');

CREATE OR REPLACE FUNCTION public.fn_cases_guard_fee_management_receipts()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_key text;
  v_succumbency_receipt_keys text[] := ARRAY[
    'paid', 'paid_amount', 'paid_at', 'received_by', 'receipt_idempotency_key', 'receipt_note'
  ];
BEGIN
  IF OLD.fee_management IS NOT DISTINCT FROM NEW.fee_management THEN
    RETURN NEW;
  END IF;

  IF COALESCE(current_setting('app.case_fee_receipt_id', true), '') = OLD.id::text THEN
    RETURN NEW;
  END IF;

  IF COALESCE(OLD.fee_management->'installment_receipts', 'null'::jsonb)
     IS DISTINCT FROM COALESCE(NEW.fee_management->'installment_receipts', 'null'::jsonb) THEN
    RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar parcelas recebidas.'
      USING ERRCODE = '23514';
  END IF;

  FOREACH v_key IN ARRAY v_succumbency_receipt_keys LOOP
    IF COALESCE(jsonb_extract_path(OLD.fee_management, 'succumbency', v_key), 'null'::jsonb)
       IS DISTINCT FROM COALESCE(jsonb_extract_path(NEW.fee_management, 'succumbency', v_key), 'null'::jsonb) THEN
      RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar sucumbencia recebida.'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_guard_fee_management_receipts ON public.cases;
CREATE TRIGGER trg_cases_guard_fee_management_receipts
  BEFORE UPDATE OF fee_management ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_guard_fee_management_receipts();

CREATE OR REPLACE FUNCTION public.mark_case_fee_installment_received(
  p_case_id uuid,
  p_actor_id uuid,
  p_expected_notes text,
  p_expected_updated_at timestamptz,
  p_idempotency_key text,
  p_receipt_note text,
  p_installment_number integer
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_actor public.users%ROWTYPE;
  v_match text[];
  v_fee jsonb;
  v_management jsonb;
  v_receipts jsonb;
  v_receipt jsonb;
  v_existing_receipt jsonb;
  v_note text;
  v_tag text;
  v_clean_notes text;
  v_new_notes text;
  v_new_updated_at timestamptz;
  v_now_text text;
  v_total numeric(14,2);
  v_entry numeric(14,2);
  v_installment_base numeric(14,2);
  v_count integer;
  v_index integer;
  v_amount numeric(14,2);
  v_total_cents bigint;
  v_base_cents bigint;
  v_all_paid boolean := true;
  v_paid_count integer := 0;
  v_duplicate boolean;
BEGIN
  IF p_case_id IS NULL OR p_actor_id IS NULL
     OR p_installment_number IS NULL OR p_installment_number < 1 OR p_installment_number > 60
     OR p_idempotency_key IS NULL
     OR length(btrim(p_idempotency_key)) < 8
     OR length(p_idempotency_key) > 100
     OR (p_expected_notes IS NOT NULL AND p_expected_updated_at IS NULL) THEN
    RAISE EXCEPTION 'Dados incompletos para registrar recebimento da parcela.' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_case FROM public.cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caso nao encontrado.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor FROM public.users WHERE id = p_actor_id AND is_active = true;
  IF NOT FOUND OR (COALESCE(v_actor.is_master, false) IS NOT TRUE
       AND (COALESCE(v_actor.role, '') NOT IN ('admin', 'advogado')
            OR v_actor.office_id IS NULL OR v_actor.office_id IS DISTINCT FROM v_case.office_id))
     OR v_case.office_id IS NULL THEN
    RAISE EXCEPTION 'Usuario sem permissao no escritorio do caso.' USING ERRCODE = '42501';
  END IF;

  v_match := regexp_match(COALESCE(v_case.notes, ''), '\[HONORARIOS:[[:space:]]*(\{[^]]*\})\]', 's');
  IF v_match IS NOT NULL AND array_length(v_match, 1) > 0 THEN
    BEGIN
      v_fee := v_match[1]::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Dados financeiros do caso estao ilegiveis; correcao manual necessaria.' USING ERRCODE = '40001';
    END;
  ELSE
    v_fee := jsonb_build_object(
      'fee_type', 'percentual', 'fee_percentage', 30, 'fee_basis', 'condenacao',
      'awarded_value', null, 'fee_fixed_value', null, 'fee_final_value', null,
      'fee_paid', false, 'fee_has_entry', false, 'fee_entry_value', null,
      'fee_entry_paid', false, 'fee_entry_date', null, 'fee_is_installment', false,
      'fee_installments_count', 1, 'fee_due_date', null, 'fee_notify_due', true
    );
  END IF;

  v_management := COALESCE(v_case.fee_management, '{}'::jsonb);
  IF jsonb_typeof(v_management) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Dados financeiros estruturados do caso estao ilegiveis.' USING ERRCODE = '40001';
  END IF;

  SELECT true INTO v_duplicate
  FROM public.audit_logs
  WHERE entity_type = 'case'
    AND entity_id = p_case_id
    AND details->>'idempotency_key' = p_idempotency_key
  LIMIT 1;

  IF COALESCE(v_duplicate, false) THEN
    v_receipts := COALESCE(v_management->'installment_receipts', '{}'::jsonb);
    v_existing_receipt := v_receipts->p_installment_number::text;
    RETURN jsonb_build_object(
      'id', v_case.id,
      'status', v_case.status,
      'notes', v_case.notes,
      'updated_at', v_case.updated_at,
      'fee_management', v_management,
      'fee_paid', COALESCE((v_fee->>'fee_paid')::boolean, false),
      'duplicate', true,
      'already_paid', true,
      'installment_number', p_installment_number,
      'installment_paid', COALESCE((v_existing_receipt->>'paid')::boolean, false)
    );
  END IF;

  IF v_case.notes IS DISTINCT FROM p_expected_notes
     OR v_case.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'O caso mudou durante a revisao. Recarregue antes de registrar o recebimento.'
      USING ERRCODE = '40001';
  END IF;

  IF NOT COALESCE((v_fee->>'fee_is_installment')::boolean, false) THEN
    RAISE EXCEPTION 'Este caso nao possui honorarios parcelados.' USING ERRCODE = '23514';
  END IF;

  v_count := LEAST(60, GREATEST(1, COALESCE(NULLIF(v_fee->>'fee_installments_count', '')::integer, 1)));
  IF p_installment_number > v_count THEN
    RAISE EXCEPTION 'Parcela inexistente para este caso.' USING ERRCODE = '23514';
  END IF;

  v_receipts := COALESCE(v_management->'installment_receipts', '{}'::jsonb);
  IF jsonb_typeof(v_receipts) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Dados de parcelas do caso estao ilegiveis.' USING ERRCODE = '40001';
  END IF;
  v_existing_receipt := v_receipts->p_installment_number::text;
  IF COALESCE((v_existing_receipt->>'paid')::boolean, false) THEN
    RAISE EXCEPTION 'Parcela ja registrada como recebida.' USING ERRCODE = '40001';
  END IF;

  IF COALESCE(v_fee->>'fee_type', 'percentual') = 'fixo' THEN
    v_total := COALESCE(NULLIF(v_fee->>'fee_fixed_value', '')::numeric, 0);
  ELSIF COALESCE(v_fee->>'fee_basis', 'condenacao') IN ('condenacao', 'acordo')
        AND NULLIF(v_fee->>'awarded_value', '') IS NOT NULL THEN
    v_total := round((NULLIF(v_fee->>'awarded_value', '')::numeric) * (COALESCE(NULLIF(v_fee->>'fee_percentage', '')::numeric, 30) / 100), 2);
  ELSE
    v_total := COALESCE(
      NULLIF(v_fee->>'fee_final_value', '')::numeric,
      round((COALESCE(v_case.case_value, 0)::numeric) * (COALESCE(NULLIF(v_fee->>'fee_percentage', '')::numeric, 30) / 100), 2)
    );
  END IF;
  v_total := COALESCE(v_total, 0);
  v_entry := CASE WHEN COALESCE((v_fee->>'fee_has_entry')::boolean, false)
    THEN COALESCE(NULLIF(v_fee->>'fee_entry_value', '')::numeric, 0) ELSE 0 END;
  v_installment_base := GREATEST(0, v_total - v_entry);
  v_total_cents := GREATEST(0, round(v_installment_base * 100)::bigint);
  v_base_cents := (v_total_cents / v_count)::bigint;
  IF p_installment_number < v_count THEN
    v_amount := v_base_cents / 100.0;
  ELSE
    v_amount := (v_total_cents - (v_base_cents * (v_count - 1))) / 100.0;
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_receipt_note, '')), '');
  v_now_text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_receipt := jsonb_build_object(
    'paid', true,
    'amount', round(v_amount, 2),
    'paid_at', v_now_text,
    'received_by', p_actor_id::text,
    'receipt_idempotency_key', p_idempotency_key
  );
  IF v_note IS NOT NULL THEN
    v_receipt := jsonb_set(v_receipt, '{receipt_note}', to_jsonb(v_note), true);
  END IF;
  v_receipts := jsonb_set(v_receipts, ARRAY[p_installment_number::text], v_receipt, true);
  v_management := jsonb_set(v_management, '{installment_receipts}', v_receipts, true);

  FOR v_index IN 1..v_count LOOP
    IF COALESCE(((v_receipts->(v_index::text))->>'paid')::boolean, false) THEN
      v_paid_count := v_paid_count + 1;
    ELSE
      v_all_paid := false;
    END IF;
  END LOOP;

  v_new_notes := v_case.notes;
  IF v_all_paid THEN
    v_fee := jsonb_set(v_fee, '{fee_paid}', 'true'::jsonb, true);
    v_fee := jsonb_set(v_fee, '{fee_paid_at}', to_jsonb(v_now_text), true);
    v_fee := jsonb_set(v_fee, '{fee_received_by}', to_jsonb(p_actor_id::text), true);
    v_fee := jsonb_set(v_fee, '{fee_receipt_idempotency_key}', to_jsonb(p_idempotency_key), true);
    IF v_note IS NULL THEN
      v_fee := v_fee - 'fee_receipt_note';
    ELSE
      v_fee := jsonb_set(v_fee, '{fee_receipt_note}', to_jsonb(v_note), true);
    END IF;

    v_tag := '[HONORARIOS: ' || v_fee::text || ']';
    v_clean_notes := btrim(regexp_replace(COALESCE(v_case.notes, ''), '\[HONORARIOS:[[:space:]]*\{[^]]*\}\][[:space:]]*', '', 'gs'));
    IF v_clean_notes = '' THEN
      v_new_notes := v_tag;
    ELSE
      v_new_notes := v_clean_notes || E'\n\n' || v_tag;
    END IF;
  END IF;

  PERFORM set_config('app.case_fee_receipt_id', p_case_id::text, true);
  UPDATE public.cases
  SET notes = v_new_notes,
      fee_management = v_management,
      updated_at = now()
  WHERE id = p_case_id
  RETURNING updated_at INTO v_new_updated_at;
  PERFORM set_config('app.case_fee_receipt_id', '', true);

  IF v_all_paid THEN
    UPDATE public.tasks
    SET status = 'cancelada',
        done = false,
        cancellation_reason = 'Honorarios recebidos',
        resolved_by = p_actor_id,
        updated_at = now()
    WHERE case_id = p_case_id
      AND office_id = v_case.office_id
      AND idempotency_key = 'case-fee-due:' || p_case_id::text
      AND status IN ('pendente', 'em_andamento');
  END IF;

  INSERT INTO public.audit_logs
    (user_id, entity_type, entity_id, action, old_value, new_value, details)
  VALUES
    (p_actor_id, 'case', p_case_id, 'case_fee_installment_received',
     'installment_unpaid', CASE WHEN v_all_paid THEN 'fee_paid' ELSE 'fee_partially_paid' END,
     jsonb_build_object(
       'office_id', v_case.office_id,
       'idempotency_key', p_idempotency_key,
       'receipt_note_present', v_note IS NOT NULL,
       'case_status_unchanged', v_case.status,
       'installment_number', p_installment_number,
       'installment_amount', round(v_amount, 2),
       'paid_installments_count', v_paid_count,
       'installments_count', v_count,
       'all_installments_paid', v_all_paid
     ));

  RETURN jsonb_build_object(
    'id', v_case.id,
    'status', v_case.status,
    'notes', v_new_notes,
    'updated_at', v_new_updated_at,
    'fee_management', v_management,
    'fee_paid', v_all_paid,
    'duplicate', false,
    'already_paid', false,
    'installment_number', p_installment_number,
    'installment_paid', true,
    'all_installments_paid', v_all_paid,
    'paid_installments_count', v_paid_count,
    'installments_count', v_count,
    'received_amount', round(v_amount, 2)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_case_fee_installment_received(
  uuid, uuid, text, timestamptz, text, text, integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_case_fee_installment_received(
  uuid, uuid, text, timestamptz, text, text, integer
) TO service_role;

CREATE OR REPLACE FUNCTION public.mark_case_succumbency_fee_received(
  p_case_id uuid,
  p_actor_id uuid,
  p_expected_notes text,
  p_expected_updated_at timestamptz,
  p_idempotency_key text,
  p_receipt_note text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_actor public.users%ROWTYPE;
  v_match text[];
  v_fee jsonb;
  v_management jsonb;
  v_succumbency jsonb;
  v_note text;
  v_new_updated_at timestamptz;
  v_now_text text;
  v_percentage numeric(10,4);
  v_awarded numeric(14,2);
  v_total numeric(14,2);
  v_duplicate boolean;
BEGIN
  IF p_case_id IS NULL OR p_actor_id IS NULL
     OR p_idempotency_key IS NULL
     OR length(btrim(p_idempotency_key)) < 8
     OR length(p_idempotency_key) > 100
     OR (p_expected_notes IS NOT NULL AND p_expected_updated_at IS NULL) THEN
    RAISE EXCEPTION 'Dados incompletos para registrar recebimento da sucumbencia.' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_case FROM public.cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caso nao encontrado.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor FROM public.users WHERE id = p_actor_id AND is_active = true;
  IF NOT FOUND OR (COALESCE(v_actor.is_master, false) IS NOT TRUE
       AND (COALESCE(v_actor.role, '') NOT IN ('admin', 'advogado')
            OR v_actor.office_id IS NULL OR v_actor.office_id IS DISTINCT FROM v_case.office_id))
     OR v_case.office_id IS NULL THEN
    RAISE EXCEPTION 'Usuario sem permissao no escritorio do caso.' USING ERRCODE = '42501';
  END IF;

  v_match := regexp_match(COALESCE(v_case.notes, ''), '\[HONORARIOS:[[:space:]]*(\{[^]]*\})\]', 's');
  IF v_match IS NOT NULL AND array_length(v_match, 1) > 0 THEN
    BEGIN
      v_fee := v_match[1]::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      v_fee := '{}'::jsonb;
    END;
  ELSE
    v_fee := '{}'::jsonb;
  END IF;

  v_management := COALESCE(v_case.fee_management, '{}'::jsonb);
  v_succumbency := COALESCE(v_management->'succumbency', '{}'::jsonb);
  IF jsonb_typeof(v_management) IS DISTINCT FROM 'object' OR jsonb_typeof(v_succumbency) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Dados de sucumbencia do caso estao ilegiveis.' USING ERRCODE = '40001';
  END IF;

  SELECT true INTO v_duplicate
  FROM public.audit_logs
  WHERE entity_type = 'case'
    AND entity_id = p_case_id
    AND details->>'idempotency_key' = p_idempotency_key
  LIMIT 1;

  IF COALESCE(v_duplicate, false) THEN
    RETURN jsonb_build_object(
      'id', v_case.id,
      'status', v_case.status,
      'notes', v_case.notes,
      'updated_at', v_case.updated_at,
      'fee_management', v_management,
      'fee_paid', COALESCE((v_fee->>'fee_paid')::boolean, false),
      'duplicate', true,
      'already_paid', true,
      'succumbency_paid', COALESCE((v_succumbency->>'paid')::boolean, false)
    );
  END IF;

  IF v_case.notes IS DISTINCT FROM p_expected_notes
     OR v_case.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'O caso mudou durante a revisao. Recarregue antes de registrar o recebimento.'
      USING ERRCODE = '40001';
  END IF;

  IF COALESCE((v_succumbency->>'paid')::boolean, false) THEN
    RAISE EXCEPTION 'Honorarios de sucumbencia ja foram recebidos.' USING ERRCODE = '40001';
  END IF;

  v_percentage := NULLIF(v_succumbency->>'percentage', '')::numeric;
  v_awarded := NULLIF(v_fee->>'awarded_value', '')::numeric;
  v_total := COALESCE(
    NULLIF(v_succumbency->>'value', '')::numeric,
    CASE WHEN v_percentage IS NOT NULL AND v_awarded IS NOT NULL THEN round(v_awarded * v_percentage / 100, 2) END,
    0
  );
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'Valor de sucumbencia indisponivel para recebimento.' USING ERRCODE = '23514';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_receipt_note, '')), '');
  v_now_text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_succumbency := jsonb_set(v_succumbency, '{paid}', 'true'::jsonb, true);
  v_succumbency := jsonb_set(v_succumbency, '{paid_amount}', to_jsonb(round(v_total, 2)), true);
  v_succumbency := jsonb_set(v_succumbency, '{paid_at}', to_jsonb(v_now_text), true);
  v_succumbency := jsonb_set(v_succumbency, '{received_by}', to_jsonb(p_actor_id::text), true);
  v_succumbency := jsonb_set(v_succumbency, '{receipt_idempotency_key}', to_jsonb(p_idempotency_key), true);
  IF v_note IS NULL THEN
    v_succumbency := v_succumbency - 'receipt_note';
  ELSE
    v_succumbency := jsonb_set(v_succumbency, '{receipt_note}', to_jsonb(v_note), true);
  END IF;
  v_management := jsonb_set(v_management, '{succumbency}', v_succumbency, true);

  PERFORM set_config('app.case_fee_receipt_id', p_case_id::text, true);
  UPDATE public.cases
  SET fee_management = v_management,
      updated_at = now()
  WHERE id = p_case_id
  RETURNING updated_at INTO v_new_updated_at;
  PERFORM set_config('app.case_fee_receipt_id', '', true);

  INSERT INTO public.audit_logs
    (user_id, entity_type, entity_id, action, old_value, new_value, details)
  VALUES
    (p_actor_id, 'case', p_case_id, 'case_succumbency_fee_received',
     'succumbency_fee_unpaid', 'succumbency_fee_paid',
     jsonb_build_object(
       'office_id', v_case.office_id,
       'idempotency_key', p_idempotency_key,
       'receipt_note_present', v_note IS NOT NULL,
       'amount', round(v_total, 2),
       'case_status_unchanged', v_case.status
     ));

  RETURN jsonb_build_object(
    'id', v_case.id,
    'status', v_case.status,
    'notes', v_case.notes,
    'updated_at', v_new_updated_at,
    'fee_management', v_management,
    'fee_paid', COALESCE((v_fee->>'fee_paid')::boolean, false),
    'duplicate', false,
    'already_paid', false,
    'succumbency_paid', true,
    'received_amount', round(v_total, 2)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_case_succumbency_fee_received(
  uuid, uuid, text, timestamptz, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_case_succumbency_fee_received(
  uuid, uuid, text, timestamptz, text, text
) TO service_role;

NOTIFY pgrst, 'reload schema';
