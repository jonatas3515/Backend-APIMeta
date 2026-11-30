#!/usr/bin/env node
// Synthetic Stage 1 verification. All data and test triggers roll back together.
const fs = require('fs');
if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN required');

const query = `
BEGIN;
CREATE FUNCTION pg_temp.fail_final_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.entity_type = 'case' AND NEW.action = 'finalize_case' THEN
    RAISE EXCEPTION 'forced audit failure';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER trg_stage1_test_audit BEFORE INSERT ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_final_audit();

DO $test$
DECLARE
  v_office uuid; v_other_office uuid; v_actor uuid; v_lawyer uuid; v_intern uuid; v_foreign uuid;
  v_case uuid; v_empty_case uuid; v_done uuid; v_cancel uuid; v_keep uuid;
  v_ids uuid[]; v_actions jsonb; v_failed boolean; v_result jsonb; v_revision timestamptz;
BEGIN
  INSERT INTO public.offices (name) VALUES ('Stage1 test office') RETURNING id INTO v_office;
  INSERT INTO public.offices (name) VALUES ('Stage1 other office') RETURNING id INTO v_other_office;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage1 test admin','stage1-'||gen_random_uuid()||'@example.invalid','admin',v_office)
    RETURNING id INTO v_actor;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage1 test intern','stage1-'||gen_random_uuid()||'@example.invalid','estagiario',v_office)
    RETURNING id INTO v_intern;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage1 test lawyer','stage1-'||gen_random_uuid()||'@example.invalid','advogado',v_office)
    RETURNING id INTO v_lawyer;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage1 other lawyer','stage1-'||gen_random_uuid()||'@example.invalid','advogado',v_other_office)
    RETURNING id INTO v_foreign;
  INSERT INTO public.cases (title,office_id,status,notes)
    VALUES ('Stage1 test case',v_office,'em_execucao','[HONORARIOS: {"fee_paid":true}]')
    RETURNING id INTO v_case;
  SELECT updated_at INTO v_revision FROM public.cases WHERE id=v_case;
  INSERT INTO public.tasks (title,case_id,office_id,status)
    VALUES ('Test complete',v_case,v_office,'pendente') RETURNING id INTO v_done;
  INSERT INTO public.tasks (title,case_id,office_id,status)
    VALUES ('Test cancel',v_case,v_office,'pendente') RETURNING id INTO v_cancel;
  INSERT INTO public.tasks (title,case_id,office_id,status)
    VALUES ('Test keep',v_case,v_office,'pendente') RETURNING id INTO v_keep;
  v_ids := ARRAY[v_done,v_cancel,v_keep];
  v_actions := jsonb_build_array(
    jsonb_build_object('id',v_done,'action','concluir'),
    jsonb_build_object('id',v_cancel,'action','cancelar','reason','Reviewed by lawyer'),
    jsonb_build_object('id',v_keep,'action','manter'));

  IF has_function_privilege('authenticated',
       'public.finalize_case_with_revision(uuid,uuid,text,text,timestamptz,text,uuid[],jsonb)','EXECUTE')
     OR NOT has_function_privilege('service_role',
       'public.finalize_case_with_revision(uuid,uuid,text,text,timestamptz,text,uuid[],jsonb)','EXECUTE')
     OR has_function_privilege('service_role',
       'public.finalize_case_with_task_review(uuid,uuid,text,text,text,uuid[],jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Incorrect RPC grants';
  END IF;
  v_failed := false;
  BEGIN
    UPDATE public.cases SET status='encerrado' WHERE id=v_case;
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Direct closure was allowed'; END IF;

  v_failed := false;
  BEGIN
    INSERT INTO public.cases (title,office_id,status)
      VALUES ('Stage1 forbidden closed insert',v_office,'encerrado');
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Closed case insert was allowed'; END IF;

  UPDATE public.cases SET deadline_date = current_date + 1 WHERE id=v_case;
  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_actor,'em_execucao',
      '[HONORARIOS: {"fee_paid":true}]',v_revision,'same',v_ids,v_actions);
  EXCEPTION WHEN serialization_failure THEN v_failed := true;
  END;
  IF NOT v_failed OR (SELECT deadline_date FROM public.cases WHERE id=v_case) <> current_date + 1 THEN
    RAISE EXCEPTION 'Concurrent deadline edit was overwritten';
  END IF;
  SELECT updated_at INTO v_revision FROM public.cases WHERE id=v_case;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_intern,'em_execucao',
      '[HONORARIOS: {"fee_paid":true}]',v_revision,'same',v_ids,v_actions);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Intern was allowed to finalize'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_foreign,'em_execucao',
      '[HONORARIOS: {"fee_paid":true}]',v_revision,'same',v_ids,v_actions);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Other office was allowed to finalize'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_actor,'em_execucao',
      'stale fee notes',v_revision,'same',v_ids,v_actions);
  EXCEPTION WHEN serialization_failure THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Stale fee notes were accepted'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_actor,'em_execucao',
      '[HONORARIOS: {"fee_paid":true}]',v_revision,'same',ARRAY[v_done],v_actions);
  EXCEPTION WHEN serialization_failure THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Changed task list was accepted'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_actor,'em_execucao',
      '[HONORARIOS: {"fee_paid":true}]',v_revision,'same',v_ids,
      jsonb_build_array(jsonb_build_object('id',v_done,'action','concluir'),
                        jsonb_build_object('id',v_cancel,'action','cancelar'),
                        jsonb_build_object('id',v_keep,'action','manter')));
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  IF NOT v_failed OR (SELECT status FROM public.tasks WHERE id=v_done) <> 'pendente' THEN
    RAISE EXCEPTION 'Cancellation without reason did not roll back the first task';
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_actor,'em_execucao',
      '[HONORARIOS: {"fee_paid":true}]',v_revision,'same',v_ids,v_actions);
  EXCEPTION WHEN raise_exception THEN v_failed := true;
  END;
  IF NOT v_failed OR (SELECT status FROM public.cases WHERE id=v_case) <> 'em_execucao'
     OR EXISTS (SELECT 1 FROM public.tasks WHERE id IN (v_done,v_cancel) AND status <> 'pendente')
     OR EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id IN (v_done,v_cancel,v_keep,v_case)
                AND action IN ('finalize_case','review_at_case_closure','update_status')) THEN
    RAISE EXCEPTION 'Audit failure did not roll back all writes';
  END IF;

  EXECUTE 'DROP TRIGGER trg_stage1_test_audit ON public.audit_logs';
  v_result := public.finalize_case_with_revision(v_case,v_actor,'em_execucao',
    '[HONORARIOS: {"fee_paid":true}]',
    v_revision,'[HONORARIOS: {"fee_paid":true}]' || chr(10) || 'Closed',v_ids,v_actions);
  IF v_result->>'status' <> 'encerrado'
     OR (SELECT status FROM public.tasks WHERE id=v_done) <> 'concluida'
     OR (SELECT status FROM public.tasks WHERE id=v_cancel) <> 'cancelada'
     OR (SELECT status FROM public.tasks WHERE id=v_keep) <> 'pendente'
     OR (SELECT cancellation_reason FROM public.tasks WHERE id=v_cancel) <> 'Reviewed by lawyer'
     OR (SELECT resolved_by FROM public.tasks WHERE id=v_done) <> v_actor
     OR (SELECT count(*) FROM public.audit_logs
         WHERE action='review_at_case_closure' AND entity_id IN (v_done,v_cancel,v_keep)) <> 3
     OR (SELECT count(*) FROM public.audit_logs WHERE action='finalize_case' AND entity_id=v_case) <> 1
     OR (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%"fee_paid":true%' THEN
    RAISE EXCEPTION 'Review, case update, audit or fee state mismatch';
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.finalize_case_with_revision(v_case,v_actor,'em_execucao','stale',v_revision,'stale',v_ids,v_actions);
  EXCEPTION WHEN serialization_failure THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Duplicate closure accepted'; END IF;

  INSERT INTO public.cases (title,office_id,status,notes)
    VALUES ('Stage1 case without tasks',v_office,'em_execucao',NULL)
    RETURNING id INTO v_empty_case;
  SELECT updated_at INTO v_revision FROM public.cases WHERE id=v_empty_case;
  v_result := public.finalize_case_with_revision(
    v_empty_case,v_lawyer,'em_execucao',NULL,v_revision,'Closed without tasks',ARRAY[]::uuid[],'[]'::jsonb);
  IF v_result->>'status' <> 'encerrado'
     OR (SELECT count(*) FROM public.audit_logs WHERE action='finalize_case' AND entity_id=v_empty_case) <> 1 THEN
    RAISE EXCEPTION 'Case without tasks did not close and audit';
  END IF;
END $test$;
ROLLBACK;`;

fetch('https://api.supabase.com/v1/projects/cdihmlvsnncftzjdwaoq/database/query', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ query })
}).then(async (response) => {
  if (!response.ok) throw new Error(`Staging verification HTTP ${response.status}: ${(await response.text()).slice(0, 800)}`);
  console.log('Staging transactional finalization verified; synthetic data rolled back.');
}).catch((error) => { console.error(error.message); process.exitCode = 1; });
