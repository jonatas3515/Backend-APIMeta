-- 118_window_keepalive_cron.sql
-- Keep-alive da janela de 24h do WhatsApp Business.
-- A Vercel (plano Hobby) so permite cron 1x/dia; agendamos via pg_cron a cada
-- 10 minutos chamando /api/cron/window-keepalive com um Bearer interno gerado
-- aqui (nao commitado). O endpoint valida esse Bearer contra _internal_secrets.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Segredos internos consumidos por jobs do proprio banco.
-- RLS ligada sem policies: somente service_role/postgres leem.
create table if not exists public._internal_secrets (
  name       text primary key,
  value      text not null,
  created_at timestamptz not null default now()
);
alter table public._internal_secrets enable row level security;
revoke all on public._internal_secrets from anon, authenticated;

-- Token interno do keep-alive (gerado por ambiente, nao esta no repo)
insert into public._internal_secrets (name, value)
values ('window_keepalive', gen_random_uuid()::text)
on conflict (name) do nothing;

-- URL do endpoint (por ambiente; ajustar se o dominio mudar)
insert into public._internal_secrets (name, value)
values ('window_keepalive_url', 'https://app.nevesecosta.com.br/api/cron/window-keepalive')
on conflict (name) do nothing;

create or replace function public.run_window_keepalive()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url   text;
  v_token text;
begin
  select value into v_url   from public._internal_secrets where name = 'window_keepalive_url';
  select value into v_token from public._internal_secrets where name = 'window_keepalive';
  if v_url is null or v_token is null then
    raise warning 'window_keepalive: segredos ausentes em _internal_secrets';
    return;
  end if;
  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end;
$$;

-- Recria o agendamento de forma idempotente
do $$
begin
  perform cron.unschedule('window-keepalive');
exception when others then null;
end $$;

select cron.schedule('window-keepalive', '*/10 * * * *', $$select public.run_window_keepalive()$$);
