#!/usr/bin/env node
// Synthetic office users and audits exist only inside a rolled-back transaction.
const fs = require('fs');
if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN required');

const query = `
BEGIN;
CREATE FUNCTION pg_temp.reject_user_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.entity_type = 'user' AND current_setting('app.test_fail_user_audit', true) = 'yes' THEN
    RAISE EXCEPTION 'forced user audit failure';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER trg_user_test_audit BEFORE INSERT ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_user_audit();
DO $test$
DECLARE
  v_office uuid; v_other_office uuid; v_admin uuid; v_intern uuid;
  v_lawyer uuid; v_foreign uuid; v_master uuid; v_master_email uuid; v_auth_uid uuid; v_result jsonb;
  v_failed boolean;
BEGIN
  INSERT INTO public.offices (name) VALUES ('User lifecycle staging office') RETURNING id INTO v_office;
  INSERT INTO public.offices (name) VALUES ('Other lifecycle office') RETURNING id INTO v_other_office;
  INSERT INTO public.users (name, email, role, office_id)
    VALUES ('Admin', gen_random_uuid() || '@example.invalid', 'admin', v_office) RETURNING id INTO v_admin;
  INSERT INTO public.users (name, email, role, office_id)
    VALUES ('Intern', gen_random_uuid() || '@example.invalid', 'estagiario', v_office) RETURNING id INTO v_intern;
  INSERT INTO public.users (name, email, role, office_id)
    VALUES ('Lawyer', gen_random_uuid() || '@example.invalid', 'advogado', v_office) RETURNING id INTO v_lawyer;
  INSERT INTO public.users (name, email, role, office_id)
    VALUES ('Foreign', gen_random_uuid() || '@example.invalid', 'estagiario', v_other_office) RETURNING id INTO v_foreign;
  INSERT INTO public.users (name, email, role, office_id, is_master)
    VALUES ('Master', gen_random_uuid() || '@example.invalid', 'admin', v_other_office, true)
    RETURNING id INTO v_master;
  INSERT INTO public.users (name, email, role, office_id, is_master)
    VALUES ('Master fallback', 'jonatascosta.adv@gmail.com', 'admin', v_office, false)
    RETURNING id INTO v_master_email;
  v_auth_uid := gen_random_uuid();
  UPDATE public.users SET auth_user_id = v_auth_uid, ical_token = gen_random_uuid(),
    ical_token_disabled = false WHERE id = v_intern;
  INSERT INTO public.user_calendar_integrations
    (user_id, provider, access_token_encrypted, refresh_token_encrypted, is_active)
    VALUES (v_intern, 'google', 'synthetic-access', 'synthetic-refresh', true);
  PERFORM set_config('request.jwt.claim.sub', v_auth_uid::text, true);
  IF NOT public.current_user_is_active()
     OR public.current_user_office_id() IS DISTINCT FROM v_office
     OR NOT public.current_user_not_disabled() THEN
    RAISE EXCEPTION 'Active office identity was not recognized';
  END IF;

  IF has_table_privilege('authenticated', 'public.users', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.users', 'DELETE')
     OR has_function_privilege('authenticated',
         'public.manage_office_user(uuid,uuid,text,text,text,text,boolean,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role',
         'public.manage_office_user(uuid,uuid,text,text,text,text,boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Direct user writes or RPC grants are unsafe';
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_intern, v_lawyer, 'edit', 'Other', 'admin', 'advogado', true, NULL);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Intern edited a user'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_lawyer, v_intern, 'edit', 'Intern', 'advogado', 'estagiario', true, NULL);
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Lawyer promoted an intern'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_admin, v_foreign, 'edit', 'Foreign', 'advogado', 'estagiario', true, NULL);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Admin edited another office'; END IF;

  IF NOT public.user_is_platform_master(false, 'jonatascosta.adv@gmail.com') THEN
    RAISE EXCEPTION 'Master email fallback was not recognized';
  END IF;
  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_admin, v_master_email, 'edit', 'Master', 'admin',
                                      'admin', true, NULL);
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Office admin managed a master fallback account'; END IF;

  v_result := public.manage_office_user(v_admin, v_intern, 'edit', 'New lawyer', 'advogado',
                                        'estagiario', true, NULL);
  IF v_result->>'role' <> 'advogado' OR (SELECT role FROM public.users WHERE id=v_intern) <> 'advogado'
     OR (SELECT count(*) FROM public.audit_logs WHERE entity_id=v_intern AND action='edit_office_user') <> 1
  THEN RAISE EXCEPTION 'Promotion or audit failed'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_admin, v_intern, 'edit', 'Old', 'advogado',
                                      'estagiario', true, NULL);
  EXCEPTION WHEN serialization_failure THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Stale role accepted'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_master, v_admin, 'disable', NULL, NULL,
                                      'admin', true, 'Leaving');
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Last admin disabled'; END IF;

  v_result := public.manage_office_user(v_admin, v_intern, 'disable', NULL, NULL,
                                        'advogado', true, 'Leaving office');
  IF v_result->>'is_active' <> 'false' OR
     (SELECT count(*) FROM public.audit_logs WHERE entity_id=v_intern AND action='disable_office_user') <> 1
     OR public.current_user_is_active()
     OR public.current_user_office_id() IS NOT NULL
     OR public.current_user_not_disabled()
     OR (SELECT ical_token FROM public.users WHERE id=v_intern) IS NOT NULL
     OR (SELECT ical_token_disabled FROM public.users WHERE id=v_intern) IS NOT TRUE
     OR (SELECT count(*) FROM public.user_calendar_integrations
         WHERE user_id=v_intern AND is_active IS TRUE) <> 0
     OR (SELECT count(*) FROM public.user_calendar_integrations
         WHERE user_id=v_intern AND (access_token_encrypted IS NOT NULL OR refresh_token_encrypted IS NOT NULL)) <> 0
  THEN RAISE EXCEPTION 'Disable, audit or calendar revocation failed'; END IF;
  v_result := public.manage_office_user(v_admin, v_intern, 'enable', NULL, NULL,
                                        'advogado', false, 'Returning');
  IF v_result->>'is_active' <> 'true' OR NOT public.current_user_is_active()
     OR (SELECT ical_token FROM public.users WHERE id=v_intern) IS NOT NULL
     OR (SELECT ical_token_disabled FROM public.users WHERE id=v_intern) IS NOT TRUE
  THEN RAISE EXCEPTION 'Reactivation failed or restored revoked calendar access'; END IF;

  PERFORM set_config('app.test_fail_user_audit', 'yes', true);
  v_failed := false;
  BEGIN
    PERFORM public.manage_office_user(v_admin, v_intern, 'edit', 'Should not persist',
                                      'advogado', 'advogado', true, NULL);
  EXCEPTION WHEN raise_exception THEN v_failed := true;
  END;
  IF NOT v_failed OR (SELECT name FROM public.users WHERE id=v_intern) <> 'New lawyer'
  THEN RAISE EXCEPTION 'Audit failure did not roll back the user update'; END IF;
END;
$test$;
ROLLBACK;
`;

fetch('https://api.supabase.com/v1/projects/cdihmlvsnncftzjdwaoq/database/query', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ query })
}).then(async (response) => {
  if (!response.ok) throw new Error(`Staging lifecycle verification failed: ${response.status} ${await response.text()}`);
  console.log('Staging user roles, tenant boundary, audit and rollback: passed');
}).catch((error) => { console.error(error.message); process.exitCode = 1; });
