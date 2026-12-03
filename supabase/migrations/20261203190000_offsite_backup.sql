-- Dış yedek: son tam yedeği her gece Gmail'e gönderen offsite-backup fonksiyonu için
-- zamanlayıcı sırrı, doğrulama fonksiyonu, gönderim günlüğü ve cron işi.

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'godo_offsite_backup_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(48), 'hex'), 'godo_offsite_backup_secret', 'offsite-backup zamanlayıcı sırrı');
  end if;
end $$;

create or replace function public.verify_offsite_backup_secret(p_candidate text)
returns boolean language sql stable security definer set search_path to ''
as $$
  select length(coalesce(p_candidate, '')) >= 64
     and exists (select 1 from vault.decrypted_secrets s
                 where s.name = 'godo_offsite_backup_secret' and s.decrypted_secret = p_candidate);
$$;
revoke all on function public.verify_offsite_backup_secret(text) from public, anon, authenticated;
grant execute on function public.verify_offsite_backup_secret(text) to service_role;

create table if not exists public.offsite_backup_log (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  backup_id bigint,
  kind text not null,
  ok boolean not null,
  bytes integer,
  gmail_id text,
  error text
);
alter table public.offsite_backup_log enable row level security;
drop policy if exists offsite_backup_log_own on public.offsite_backup_log;
create policy offsite_backup_log_own on public.offsite_backup_log for select to authenticated using (user_id = (select auth.uid()));
grant select on public.offsite_backup_log to authenticated;

-- Gece yedeği 23:00 UTC (02:00 TR); e-posta kopyası 23:20 UTC (02:20 TR).
select cron.unschedule('godo-offsite-backup') where exists (select 1 from cron.job where jobname = 'godo-offsite-backup');
select cron.schedule('godo-offsite-backup', '20 23 * * *', $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'godo_project_url') || '/functions/v1/offsite-backup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'godo_publishable_key'),
      'x-offsite-backup-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'godo_offsite_backup_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$cron$);
