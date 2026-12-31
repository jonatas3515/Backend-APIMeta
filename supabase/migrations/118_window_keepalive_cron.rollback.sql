-- rollback 118_window_keepalive_cron.sql
do $$
begin
  perform cron.unschedule('window-keepalive');
exception when others then null;
end $$;

drop function if exists public.run_window_keepalive();
drop table if exists public._internal_secrets;
-- pg_cron/pg_net permanecem instalados (podem ser usados por outros jobs).
