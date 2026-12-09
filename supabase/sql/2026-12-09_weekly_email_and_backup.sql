-- 7) Monday 07:00 weekly summary email  8) Nightly 02:00 Dropbox backup. Both call Edge Functions from pg_cron with the private dispatch secret.

-- Overwriting config value (push_config_set never overwrites). Service role only.
create or replace function public.private_config_put(p_key text, p_value text) returns void
language sql security definer set search_path = public as $$
  insert into private.push_config(key, value) values (p_key, p_value) on conflict (key) do update set value = excluded.value $$;
revoke all on function public.private_config_put(text, text) from public, anon, authenticated;
grant execute on function public.private_config_put(text, text) to service_role;

-- CEO chooses where the weekly summary goes.
create or replace function public.set_weekly_report_email(p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the CEO can change this' using errcode = '42501'; end if;
  if p_email is not null and p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address.'; end if;
  insert into public.app_settings(key, value, updated_at) values ('weekly_report_email', to_jsonb(lower(trim(p_email))), now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;
revoke all on function public.set_weekly_report_email(text) from public, anon;
grant execute on function public.set_weekly_report_email(text) to authenticated;

-- Lets the CEO's page read the backup/report settings (no secrets live in app_settings).
create or replace function public.reports_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the CEO can see this' using errcode = '42501'; end if;
  return jsonb_build_object(
    'weekly_report_email', (select value from public.app_settings where key = 'weekly_report_email'),
    'last_backup', (select value from public.app_settings where key = 'last_backup'),
    'dropbox_connected', exists (select 1 from private.push_config where key = 'dropbox_refresh_token' and coalesce(value, '') <> ''));
end $$;
revoke all on function public.reports_status() from public, anon;
grant execute on function public.reports_status() to authenticated;

create or replace function private.call_function(p_name text, p_body jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  select value into s from private.push_config where key = 'dispatch_secret';
  perform net.http_post(url := 'https://zpkavnrffeolryyuasmd.supabase.co/functions/v1/' || p_name, body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', s), timeout_milliseconds := 60000);
end $$;
revoke all on function private.call_function(text, jsonb) from public, anon, authenticated;

-- Monday 07:00 Ghana (UTC) and every night at 02:00.
select cron.unschedule(jobid) from cron.job where jobname in ('weekly-summary', 'nightly-backup');
select cron.schedule('weekly-summary', '0 7 * * 1', $$select private.call_function('weekly-summary', '{}'::jsonb)$$);
select cron.schedule('nightly-backup', '0 2 * * *', $$select private.call_function('backup-dropbox', '{"action":"run"}'::jsonb)$$);
