-- Nightly clock-out: at 23:00 Ghana time (UTC) every day, anyone still clocked in is clocked out.
-- Runs on the server (pg_cron), so it works even when phones are off. Safe to re-run.

alter table public.attendance_sessions drop constraint if exists attendance_sessions_clock_out_method_check;
alter table public.attendance_sessions add constraint attendance_sessions_clock_out_method_check
  check (clock_out_method = any (array['manual','auto_geofence','owner','auto_nightly']));

create or replace function public.process_nightly_clockouts()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; names text[] := '{}'; cut timestamptz;
begin
  for r in select * from public.attendance_sessions where status = 'open' order by clock_in_device_at for update skip locked loop
    -- 11 pm (Ghana) on the day they clocked in; a session left open from an earlier day closes at that day's 11 pm.
    cut := (date_trunc('day', r.clock_in_device_at at time zone 'Africa/Accra') + interval '23 hours') at time zone 'Africa/Accra';
    if cut <= r.clock_in_device_at then cut := cut + interval '1 day'; end if;
    continue when cut > now();
    update public.attendance_sessions set
      status = 'auto_closed', clock_out_method = 'auto_nightly',
      clock_out_device_at = cut, clock_out_server_at = now(),
      pending_exit_at = null, auto_clockout_due_at = null, geofence_active = false,
      flags = array_append(array_remove(r.flags, 'nightly_clock_out'), 'nightly_clock_out')
    where id = r.id;
    perform public.notify(r.employee_id, 'auto_clock_out', 'Clocked out at 11 pm',
      format('You were still clocked in at 11 pm on %s, so you were clocked out automatically. If you actually left earlier, send an explanation in the app.',
             to_char(cut at time zone 'Africa/Accra', 'DD Mon')), '/attendance');
    names := names || r.employee_name;
    n := n + 1;
  end loop;
  if n > 0 then
    perform public.notify_owners('auto_clock_out', 'Nightly clock-out',
      format('%s still clocked in at 11 pm and clocked out automatically: %s.', case when n = 1 then '1 person was' else n || ' people were' end, array_to_string(names, ', ')),
      '/owner/attendance');
  end if;
  return n;
end $$;
revoke all on function public.process_nightly_clockouts() from public, anon, authenticated;

-- Don't send every staff member a "clocked out" alert at 11 pm; the CEO gets one summary instead.
create or replace function public.attendance_broadcast()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record; t text; msg text; kind text;
begin
  if tg_op = 'INSERT' then
    kind := 'team_clock_in'; t := new.employee_name || ' clocked in';
    msg := format('%s clocked in at %s.', new.employee_name, to_char(new.clock_in_device_at at time zone 'Africa/Accra', 'HH24:MI'));
  elsif old.status = 'open' and new.status <> 'open' then
    if new.clock_out_method = 'auto_nightly' then return new; end if;
    kind := 'team_clock_out';
    t := new.employee_name || case when new.status = 'auto_closed' then ' was clocked out automatically' else ' clocked out' end;
    msg := format('%s at %s.', t, to_char(coalesce(new.clock_out_device_at, now()) at time zone 'Africa/Accra', 'HH24:MI'));
  else
    return new;
  end if;
  for p in select id, role from public.profiles where active and id <> new.employee_id loop
    -- owners already get a detailed alert for automatic clock-outs
    if not (new.status = 'auto_closed' and p.role = 'owner') then
      perform public.notify(p.id, kind, t, msg, case when p.role = 'owner' then '/owner/attendance' else null end);
    end if;
  end loop;
  return new;
end $$;

-- 23:00 UTC = 11 pm in Ghana.
select cron.unschedule(jobid) from cron.job where jobname = 'nightly-clockout';
select cron.schedule('nightly-clockout', '0 23 * * *', 'select public.process_nightly_clockouts()');

-- Close anyone still clocked in from earlier days right away (at 11 pm on their clock-in day).
select public.process_nightly_clockouts() as clocked_out_now;
