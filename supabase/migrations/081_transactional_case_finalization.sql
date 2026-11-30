-- Closing a case, reviewing its tasks and recording the review are one transaction.
-- Fail closed for direct browser and service-role updates alike.
CREATE OR REPLACE FUNCTION public.fn_cases_guard_direct_closure()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IN ('encerrado', 'arquivado')
     AND COALESCE(OLD.status, '') NOT IN ('encerrado', 'arquivado')
     AND COALESCE(current_setting('app.finalizing_case_id', true), '') <> OLD.id::text
  THEN
    RAISE EXCEPTION 'Use o encerramento com revisao de tarefas para fechar o caso.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_case_with_task_review(
  p_case_id uuid,
  p_actor_id uuid,
  p_expected_status text,
  p_expected_notes text,
  p_notes text,
  p_expected_task_ids uuid[],
  p_actions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_case public.cases%ROWTYPE;
  v_actor public.users%ROWTYPE;
  v_actual_ids uuid[];
  v_sorted_expected uuid[];
  v_seen uuid[] := ARRAY[]::uuid[];
  v_decision jsonb;
  v_task_id uuid;
  v_task public.tasks%ROWTYPE;
  v_action text;
  v_reason text;
BEGIN
  IF p_case_id IS NULL OR p_actor_id IS NULL OR p_expected_task_ids IS NULL
     OR p_actions IS NULL OR jsonb_typeof(p_actions) <> 'array'
     OR p_notes IS NULL THEN
    RAISE EXCEPTION 'Dados incompletos para encerramento.' USING ERRCODE = '23514';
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
  IF v_case.status IN ('encerrado', 'arquivado')
     OR v_case.status IS DISTINCT FROM p_expected_status
     OR v_case.notes IS DISTINCT FROM p_expected_notes THEN
    RAISE EXCEPTION 'O caso foi alterado. Recarregue antes de encerrar.' USING ERRCODE = '40001';
  END IF;

  SELECT COALESCE(array_agg(t.id ORDER BY t.id), ARRAY[]::uuid[])
    INTO v_actual_ids
  FROM (
    SELECT id FROM public.tasks
    WHERE case_id = p_case_id AND status IN ('pendente', 'em_andamento')
    FOR UPDATE
  ) AS t;
  SELECT COALESCE(array_agg(e.task_id ORDER BY e.task_id), ARRAY[]::uuid[])
    INTO v_sorted_expected FROM unnest(p_expected_task_ids) AS e(task_id);
  IF v_actual_ids IS DISTINCT FROM v_sorted_expected
     OR cardinality(p_expected_task_ids) <> jsonb_array_length(p_actions) THEN
    RAISE EXCEPTION 'A lista de tarefas mudou. Recarregue a revisao.' USING ERRCODE = '40001';
  END IF;

  FOR v_decision IN SELECT value FROM jsonb_array_elements(p_actions)
  LOOP
    IF jsonb_typeof(v_decision) <> 'object' OR v_decision->>'id' IS NULL THEN
      RAISE EXCEPTION 'Decisao de tarefa invalida.' USING ERRCODE = '23514';
    END IF;
    v_task_id := (v_decision->>'id')::uuid;
    IF NOT v_task_id = ANY(v_actual_ids) OR v_task_id = ANY(v_seen) THEN
      RAISE EXCEPTION 'Tarefa repetida ou nao vinculada ao caso.' USING ERRCODE = '23514';
    END IF;
    v_seen := array_append(v_seen, v_task_id);
    SELECT * INTO v_task FROM public.tasks WHERE id = v_task_id;
    IF v_task.office_id IS DISTINCT FROM v_case.office_id THEN
      RAISE EXCEPTION 'Tarefa pertence a outro escritorio.' USING ERRCODE = '42501';
    END IF;
    v_action := v_decision->>'action';
    v_reason := NULLIF(btrim(v_decision->>'reason'), '');
    IF v_action NOT IN ('manter', 'concluir', 'cancelar') OR v_action IS NULL
       OR (v_action = 'cancelar' AND v_reason IS NULL) THEN
      RAISE EXCEPTION 'Decisao invalida ou cancelamento sem justificativa.' USING ERRCODE = '23514';
    END IF;

    IF v_action <> 'manter' THEN
      UPDATE public.tasks
      SET status = CASE WHEN v_action = 'concluir' THEN 'concluida' ELSE 'cancelada' END,
          done = (v_action = 'concluir'),
          cancellation_reason = CASE WHEN v_action = 'cancelar' THEN v_reason ELSE NULL END,
          resolved_by = p_actor_id,
          updated_at = now()
      WHERE id = v_task_id;
    END IF;

    INSERT INTO public.audit_logs
      (user_id, entity_type, entity_id, action, old_value, new_value, details)
    VALUES
      (p_actor_id, 'task', v_task_id, 'review_at_case_closure',
       v_task.status, CASE WHEN v_action = 'manter' THEN v_task.status
                          WHEN v_action = 'concluir' THEN 'concluida' ELSE 'cancelada' END,
       jsonb_build_object('case_id', p_case_id, 'office_id', v_case.office_id,
                          'decision', v_action, 'reason', v_reason));
  END LOOP;

  PERFORM set_config('app.finalizing_case_id', p_case_id::text, true);
  UPDATE public.cases
  SET status = 'encerrado', procedural_step = 'encerrado',
      deadline_date = NULL, deadline_type = NULL, notes = p_notes, updated_at = now()
  WHERE id = p_case_id;
  PERFORM set_config('app.finalizing_case_id', '', true);

  INSERT INTO public.audit_logs
    (user_id, entity_type, entity_id, action, old_value, new_value, details)
  VALUES
    (p_actor_id, 'case', p_case_id, 'finalize_case',
     v_case.status, 'encerrado',
     jsonb_build_object('office_id', v_case.office_id,
                        'reviewed_tasks', cardinality(v_actual_ids)));

  RETURN jsonb_build_object('id', p_case_id, 'status', 'encerrado');
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_case_with_task_review(
  uuid, uuid, text, text, text, uuid[], jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_case_with_task_review(
  uuid, uuid, text, text, text, uuid[], jsonb
) TO service_role;

NOTIFY pgrst, 'reload schema';
