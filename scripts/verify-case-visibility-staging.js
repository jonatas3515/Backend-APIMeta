#!/usr/bin/env node
// Synthetic rows exist only inside a rolled-back transaction.
const fs = require('fs');
if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN required');

const query = `
BEGIN;
DO $setup$
DECLARE
  v_office uuid; v_other uuid; v_intern uuid; v_lawyer uuid;
  v_intern_auth uuid := gen_random_uuid(); v_lawyer_auth uuid := gen_random_uuid();
  v_conv_intern uuid; v_conv_lawyer uuid;
BEGIN
  INSERT INTO public.offices (name) VALUES ('Case visibility office') RETURNING id INTO v_office;
  INSERT INTO public.offices (name) VALUES ('Case visibility other office') RETURNING id INTO v_other;
  INSERT INTO public.users (name,email,role,office_id,auth_user_id) VALUES
    ('Intern',gen_random_uuid()||'@example.invalid','estagiario',v_office,v_intern_auth) RETURNING id INTO v_intern;
  INSERT INTO public.users (name,email,role,office_id,auth_user_id) VALUES
    ('Lawyer',gen_random_uuid()||'@example.invalid','advogado',v_office,v_lawyer_auth) RETURNING id INTO v_lawyer;
  INSERT INTO public.conversations (client_phone,client_name,office_id,assigned_user_id)
    VALUES ('000','Intern client',v_office,v_intern) RETURNING id INTO v_conv_intern;
  INSERT INTO public.conversations (client_phone,client_name,office_id,assigned_user_id)
    VALUES ('001','Lawyer client',v_office,v_lawyer) RETURNING id INTO v_conv_lawyer;
  INSERT INTO public.cases (title,office_id,conversation_id,status) VALUES
    ('Intern conversation case',v_office,v_conv_intern,'em_analise'),
    ('Lawyer conversation case',v_office,v_conv_lawyer,'em_analise');
  INSERT INTO public.cases (title,office_id,assigned_user_id,status)
    VALUES ('Intern direct case',v_office,v_intern,'em_analise');
  INSERT INTO public.cases (title,office_id,status)
    VALUES ('Foreign case',v_other,'em_analise');
  PERFORM set_config('test.intern_auth', v_intern_auth::text, true);
  PERFORM set_config('test.lawyer_auth', v_lawyer_auth::text, true);
END
$setup$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', current_setting('test.intern_auth'), true);
DO $intern$
DECLARE v_titles text[];
BEGIN
  SELECT coalesce(array_agg(title ORDER BY title), '{}') INTO v_titles FROM public.cases;
  IF NOT ('Intern conversation case' = ANY(v_titles) AND 'Intern direct case' = ANY(v_titles))
     OR 'Lawyer conversation case' = ANY(v_titles) OR 'Foreign case' = ANY(v_titles) THEN
    RAISE EXCEPTION 'Intern visibility mismatch: %', v_titles;
  END IF;
END
$intern$;

SELECT set_config('request.jwt.claim.sub', current_setting('test.lawyer_auth'), true);
DO $lawyer$
DECLARE v_titles text[];
BEGIN
  SELECT coalesce(array_agg(title ORDER BY title), '{}') INTO v_titles FROM public.cases;
  IF NOT ('Intern conversation case' = ANY(v_titles) AND 'Intern direct case' = ANY(v_titles)
     AND 'Lawyer conversation case' = ANY(v_titles)) OR 'Foreign case' = ANY(v_titles) THEN
    RAISE EXCEPTION 'Lawyer visibility mismatch: %', v_titles;
  END IF;
END
$lawyer$;
RESET ROLE;
ROLLBACK;
`;

fetch('https://api.supabase.com/v1/projects/cdihmlvsnncftzjdwaoq/database/query', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query })
}).then(async (response) => {
  if (!response.ok) throw new Error(`Staging case visibility verification failed: ${response.status} ${await response.text()}`);
  console.log('Staging case visibility by role and tenant: passed');
}).catch((error) => { console.error(error.message); process.exitCode = 1; });
