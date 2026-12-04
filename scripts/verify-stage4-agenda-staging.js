#!/usr/bin/env node
// Synthetic Stage 4 verification. Rows roll back with the transaction.
if (process.platform) {
  try { process.loadEnvFile('.env.local'); } catch (_) {}
}
const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) throw new Error('SUPABASE_ACCESS_TOKEN required');
const query = `
BEGIN;
DO $test$
DECLARE
  v_office uuid;
  v_conv uuid;
  v_rem uuid;
  v_event_date date;
  v_event_time time;
  v_count integer;
BEGIN
  SELECT id INTO v_office FROM public.offices ORDER BY created_at NULLS LAST LIMIT 1;
  IF v_office IS NULL THEN
    INSERT INTO public.offices (name) VALUES ('Stage4 agenda office') RETURNING id INTO v_office;
  END IF;
  INSERT INTO public.conversations (client_phone, client_name, status, mode, office_id)
    VALUES ('s4'||substr(gen_random_uuid()::text,1,14), 'Stage4 agenda', 'open', 'bot', v_office)
    RETURNING id INTO v_conv;
  INSERT INTO public.chat_reminders (conversation_id, client_phone, type, title, message, scheduled_for, status, priority, reminder_type, office_id)
    VALUES (v_conv, 'stage4', 'lembrete', 'Stage4 reminder', 'teste', '2099-01-10T02:30:00Z', 'pending', 'media', 'lembrete_cliente', v_office)
    RETURNING id INTO v_rem;

  SELECT event_date, event_time INTO v_event_date, v_event_time
  FROM public.agenda_consolidada WHERE reminder_id=v_rem;
  IF v_event_date <> DATE '2099-01-09' OR v_event_time <> TIME '23:30:00' THEN
    RAISE EXCEPTION 'Unexpected Brazil civil date/time: % %', v_event_date, v_event_time;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.get_agenda(DATE '2099-01-09', DATE '2099-01-09', NULL, NULL, NULL, NULL, v_office)
  WHERE reminder_id=v_rem;
  IF v_count <> 1 THEN RAISE EXCEPTION 'get_agenda did not return reminder on Brazil civil day'; END IF;

  SELECT count(*) INTO v_count
  FROM public.get_agenda(DATE '2099-01-10', DATE '2099-01-10', NULL, NULL, NULL, NULL, v_office)
  WHERE reminder_id=v_rem;
  IF v_count <> 0 THEN RAISE EXCEPTION 'get_agenda leaked reminder into UTC day'; END IF;
END
$test$;
ROLLBACK;
`;
fetch('https://api.supabase.com/v1/projects/cdihmlvsnncftzjdwaoq/database/query', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query })
}).then(async (res) => {
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  console.log('STAGE4_AGENDA_BRAZIL_DATE_OK');
}).catch((error) => { console.error(error.message); process.exit(1); });
