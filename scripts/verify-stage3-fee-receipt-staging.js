#!/usr/bin/env node
// Synthetic Stage 3 verification. All rows and test triggers roll back together.
const fs = require('fs');
if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN required');

const query = `
BEGIN;
DO $test$
DECLARE
  v_office uuid; v_other_office uuid; v_admin uuid; v_intern uuid; v_foreign uuid;
  v_case uuid; v_case2 uuid; v_case3 uuid; v_task uuid; v_task2 uuid;
  v_notes text; v_updated timestamptz; v_result jsonb; v_failed boolean;
  v_match text[];
  v_before_audit integer;
BEGIN
  INSERT INTO public.offices (name) VALUES ('Stage3 fee office') RETURNING id INTO v_office;
  INSERT INTO public.offices (name) VALUES ('Stage3 other office') RETURNING id INTO v_other_office;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage3 admin','stage3-'||gen_random_uuid()||'@example.invalid','admin',v_office)
    RETURNING id INTO v_admin;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage3 intern','stage3-'||gen_random_uuid()||'@example.invalid','estagiario',v_office)
    RETURNING id INTO v_intern;
  INSERT INTO public.users (name,email,role,office_id)
    VALUES ('Stage3 foreign','stage3-'||gen_random_uuid()||'@example.invalid','advogado',v_other_office)
    RETURNING id INTO v_foreign;

  v_notes := 'Notas do cliente' || chr(10) || '[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_basis":"condenacao","fee_paid":false,"fee_due_date":"2026-12-10","fee_notify_due":true}]';
  INSERT INTO public.cases (title,office_id,status,notes,updated_at)
    VALUES ('Stage3 fee case',v_office,'em_execucao',v_notes,now())
    RETURNING id INTO v_case;
  SELECT notes, updated_at INTO v_notes, v_updated FROM public.cases WHERE id=v_case;
  INSERT INTO public.tasks (title,case_id,office_id,status,idempotency_key)
    VALUES ('Cobrança de Honorários — Stage3',v_case,v_office,'pendente','case-fee-due:'||v_case::text)
    RETURNING id INTO v_task;

  IF has_function_privilege('authenticated',
       'public.mark_case_fee_received(uuid,uuid,text,timestamptz,text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role',
       'public.mark_case_fee_received(uuid,uuid,text,timestamptz,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Incorrect fee receipt RPC grants';
  END IF;

  v_result := public.mark_case_fee_received(
    v_case,v_admin,v_notes,v_updated,'stage3-key-00000001','Recebimento sintético');
  IF v_result->>'status' <> 'em_execucao'
     OR (v_result->>'duplicate')::boolean
     OR (SELECT status FROM public.cases WHERE id=v_case) <> 'em_execucao'
     OR (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%Notas do cliente%'
     OR (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%"fee_paid": true%'
     OR (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%Recebimento sintético%'
     OR (SELECT status FROM public.tasks WHERE id=v_task) <> 'cancelada'
     OR (SELECT cancellation_reason FROM public.tasks WHERE id=v_task) <> 'Honorarios recebidos'
     OR (SELECT count(*) FROM public.audit_logs WHERE entity_id=v_case AND action='case_fee_received') <> 1 THEN
    RAISE EXCEPTION 'Fee receipt did not preserve case or complete transaction';
  END IF;

  v_failed := false;
  BEGIN
    UPDATE public.cases
    SET notes = regexp_replace(notes, '"fee_paid": true', '"fee_paid": false')
    WHERE id=v_case;
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  IF NOT v_failed OR (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%"fee_paid": true%' THEN
    RAISE EXCEPTION 'Direct fee_paid tampering was allowed';
  END IF;

  v_match := regexp_match((SELECT notes FROM public.cases WHERE id=v_case), '\[HONORARIOS:[[:space:]]*(\{[^]]*\})\]', 's');
  UPDATE public.cases
  SET notes='Nota editada sem alterar recebimento' || chr(10) || '[HONORARIOS: ' || v_match[1] || ']'
  WHERE id=v_case;
  IF (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%Nota editada sem alterar recebimento%'
     OR (SELECT notes FROM public.cases WHERE id=v_case) NOT LIKE '%"fee_paid": true%' THEN
    RAISE EXCEPTION 'Ordinary notes edit preserving receipt metadata was blocked';
  END IF;

  v_before_audit := (SELECT count(*) FROM public.audit_logs WHERE entity_id=v_case AND action='case_fee_received');
  v_result := public.mark_case_fee_received(
    v_case,v_admin,v_notes,v_updated,'stage3-key-00000001','Recebimento sintético');
  IF NOT (v_result->>'duplicate')::boolean
     OR (SELECT count(*) FROM public.audit_logs WHERE entity_id=v_case AND action='case_fee_received') <> v_before_audit THEN
    RAISE EXCEPTION 'Repeated fee receipt was not idempotent';
  END IF;

  INSERT INTO public.cases (title,office_id,status,notes,updated_at)
    VALUES ('Stage3 stale case',v_office,'em_execucao',NULL,now())
    RETURNING id INTO v_case2;
  SELECT updated_at INTO v_updated FROM public.cases WHERE id=v_case2;
  INSERT INTO public.tasks (title,case_id,office_id,status,idempotency_key)
    VALUES ('Cobrança de Honorários — Stage3 stale',v_case2,v_office,'pendente','case-fee-due:'||v_case2::text)
    RETURNING id INTO v_task2;

  v_failed := false;
  BEGIN
    PERFORM public.mark_case_fee_received(v_case2,v_intern,NULL,v_updated,'stage3-key-00000002',NULL);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Intern was allowed to register receipt'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.mark_case_fee_received(v_case2,v_foreign,NULL,v_updated,'stage3-key-00000003',NULL);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Foreign office was allowed to register receipt'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.mark_case_fee_received(v_case2,v_admin,'stale notes',v_updated,'stage3-key-00000004',NULL);
  EXCEPTION WHEN serialization_failure THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Stale notes were accepted'; END IF;

  CREATE OR REPLACE FUNCTION pg_temp.fail_stage3_fee_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
  BEGIN
    IF NEW.entity_type='case' AND NEW.action='case_fee_received' THEN
      RAISE EXCEPTION 'forced fee audit failure';
    END IF;
    RETURN NEW;
  END $fn$;
  CREATE TRIGGER trg_stage3_fee_audit BEFORE INSERT ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_stage3_fee_audit();

  v_failed := false;
  BEGIN
    PERFORM public.mark_case_fee_received(v_case2,v_admin,NULL,v_updated,'stage3-key-00000005',NULL);
  EXCEPTION WHEN raise_exception THEN v_failed := true;
  END;
  IF NOT v_failed
     OR (SELECT notes FROM public.cases WHERE id=v_case2) IS NOT NULL
     OR (SELECT status FROM public.tasks WHERE id=v_task2) <> 'pendente'
     OR EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id=v_case2 AND action='case_fee_received') THEN
    RAISE EXCEPTION 'Audit failure did not roll back receipt and reminder cancellation';
  END IF;
  DROP TRIGGER trg_stage3_fee_audit ON public.audit_logs;

  INSERT INTO public.cases (title,office_id,status,notes,updated_at)
    VALUES ('Stage3 no fee metadata',v_office,'em_execucao','Notas simples',now())
    RETURNING id INTO v_case3;
  PERFORM set_config('app.finalizing_case_id', v_case3::text, true);
  UPDATE public.cases SET status='encerrado', updated_at=now() WHERE id=v_case3;
  PERFORM set_config('app.finalizing_case_id', '', true);
  SELECT notes, updated_at INTO v_notes, v_updated FROM public.cases WHERE id=v_case3;
  v_result := public.mark_case_fee_received(v_case3,v_admin,v_notes,v_updated,'stage3-key-00000006',NULL);
  IF v_result->>'status' <> 'encerrado'
     OR (SELECT notes FROM public.cases WHERE id=v_case3) NOT LIKE '%"fee_paid": true%' THEN
    RAISE EXCEPTION 'Closed unpaid case could not receive fee without reopening/closing changes';
  END IF;
END
$test$;
ROLLBACK;
`;

async function execSql(queryText) {
  const res = await fetch('https://api.supabase.com/v1/projects/cdihmlvsnncftzjdwaoq/database/query', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query: queryText })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  return text;
}

execSql(query)
  .then(() => console.log('STAGE3_FEE_RECEIPT_STAGING_OK'))
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
