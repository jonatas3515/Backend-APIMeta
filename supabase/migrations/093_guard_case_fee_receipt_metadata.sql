-- Receipt metadata embedded in case notes may only change through the audited
-- transactional receipt function. Ordinary case edits preserve the metadata.

CREATE OR REPLACE FUNCTION public.fn_cases_guard_fee_receipt_metadata()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old_match text[];
  v_new_match text[];
  v_old_fee jsonb;
  v_new_fee jsonb;
  v_key text;
  v_receipt_keys text[] := ARRAY[
    'fee_paid',
    'fee_paid_at',
    'fee_received_by',
    'fee_receipt_idempotency_key',
    'fee_receipt_note'
  ];
BEGIN
  IF OLD.notes IS NOT DISTINCT FROM NEW.notes THEN
    RETURN NEW;
  END IF;

  v_old_match := regexp_match(COALESCE(OLD.notes, ''), '\[HONORARIOS:[[:space:]]*(\{[^]]*\})\]', 's');
  v_new_match := regexp_match(COALESCE(NEW.notes, ''), '\[HONORARIOS:[[:space:]]*(\{[^]]*\})\]', 's');

  IF v_old_match IS NOT NULL AND array_length(v_old_match, 1) > 0 THEN
    BEGIN
      v_old_fee := v_old_match[1]::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      v_old_fee := NULL;
    END;
  END IF;
  IF v_new_match IS NOT NULL AND array_length(v_new_match, 1) > 0 THEN
    BEGIN
      v_new_fee := v_new_match[1]::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      v_new_fee := NULL;
    END;
  END IF;

  FOREACH v_key IN ARRAY v_receipt_keys LOOP
    IF v_key = 'fee_paid' THEN
      -- Missing, null and false all mean unpaid. Do not block the first ordinary
      -- fee configuration; block only transitions involving a paid receipt.
      IF (CASE WHEN jsonb_extract_path_text(v_old_fee, v_key) = 'true' THEN 'paid' ELSE 'unpaid' END)
         IS DISTINCT FROM
         (CASE WHEN jsonb_extract_path_text(v_new_fee, v_key) = 'true' THEN 'paid' ELSE 'unpaid' END)
         AND COALESCE(current_setting('app.case_fee_receipt_id', true), '') <> OLD.id::text THEN
        RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar honorarios recebidos.'
          USING ERRCODE = '23514';
      END IF;
    ELSIF COALESCE(jsonb_extract_path_text(v_old_fee, v_key), '<absent>') IS DISTINCT FROM
       COALESCE(jsonb_extract_path_text(v_new_fee, v_key), '<absent>')
       AND COALESCE(current_setting('app.case_fee_receipt_id', true), '') <> OLD.id::text THEN
      RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar honorarios recebidos.'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_guard_fee_receipt_metadata ON public.cases;
CREATE TRIGGER trg_cases_guard_fee_receipt_metadata
  BEFORE UPDATE OF notes ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_guard_fee_receipt_metadata();

-- Allow the audited function to update receipt metadata and close the system
-- reminder in the same transaction.
CREATE OR REPLACE FUNCTION public.mark_case_fee_received(
  p_case_id uuid,
  p_actor_id uuid,
  p_expected_notes text,
  p_expected_updated_at timestamptz,
  p_idempotency_key text,
  p_receipt_note text DEFAULT NULL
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
  v_note text;
  v_tag text;
  v_clean_notes text;
  v_new_notes text;
  v_new_updated_at timestamptz;
  v_now_text text;
BEGIN
  IF p_case_id IS NULL OR p_actor_id IS NULL
     OR p_idempotency_key IS NULL
     OR length(btrim(p_idempotency_key)) < 8
     OR length(p_idempotency_key) > 100
     OR (p_expected_notes IS NOT NULL AND p_expected_updated_at IS NULL) THEN
    RAISE EXCEPTION 'Dados incompletos para registrar recebimento.' USING ERRCODE = '23514';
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
      'fee_type', 'percentual',
      'fee_percentage', 30,
      'fee_basis', 'condenacao',
      'awarded_value', null,
      'fee_fixed_value', null,
      'fee_final_value', null,
      'fee_paid', false,
      'fee_has_entry', false,
      'fee_entry_value', null,
      'fee_entry_paid', false,
      'fee_entry_date', null,
      'fee_is_installment', false,
      'fee_installments_count', 1,
      'fee_due_date', null,
      'fee_notify_due', true
    );
  END IF;

  -- Idempotency: a retry after a committed receipt must not duplicate audit
  -- entries, notes, tasks or financial indicators.
  IF COALESCE((v_fee->>'fee_paid')::boolean, false) THEN
    RETURN jsonb_build_object(
      'id', v_case.id,
      'status', v_case.status,
      'notes', v_case.notes,
      'updated_at', v_case.updated_at,
      'fee_paid', true,
      'duplicate', true,
      'already_paid', true
    );
  END IF;

  IF v_case.notes IS DISTINCT FROM p_expected_notes
     OR v_case.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'O caso mudou durante a revisao. Recarregue antes de registrar o recebimento.'
      USING ERRCODE = '40001';
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_receipt_note, '')), '');
  v_now_text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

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

  PERFORM set_config('app.case_fee_receipt_id', p_case_id::text, true);
  UPDATE public.cases
  SET notes = v_new_notes,
      updated_at = now()
  WHERE id = p_case_id
  RETURNING updated_at INTO v_new_updated_at;
  PERFORM set_config('app.case_fee_receipt_id', '', true);

  -- The fee was received: close only the system-generated collection reminder.
  -- This is part of the same transaction and never deletes the task history.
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

  INSERT INTO public.audit_logs
    (user_id, entity_type, entity_id, action, old_value, new_value, details)
  VALUES
    (p_actor_id, 'case', p_case_id, 'case_fee_received',
     'fee_unpaid', 'fee_paid',
     jsonb_build_object(
       'office_id', v_case.office_id,
       'idempotency_key', p_idempotency_key,
       'receipt_note_present', v_note IS NOT NULL,
       'case_status_unchanged', v_case.status
     ));

  RETURN jsonb_build_object(
    'id', v_case.id,
    'status', v_case.status,
    'notes', v_new_notes,
    'updated_at', v_new_updated_at,
    'fee_paid', true,
    'duplicate', false,
    'already_paid', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_case_fee_received(
  uuid, uuid, text, timestamptz, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_case_fee_received(
  uuid, uuid, text, timestamptz, text, text
) TO service_role;

NOTIFY pgrst, 'reload schema';
