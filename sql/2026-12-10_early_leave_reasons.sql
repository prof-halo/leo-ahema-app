-- Early leave reasons (Dec 10 2026)
-- When the geofence clocks a staff member out because they left the premises before closing time
-- (Mon-Sat, before 18:00 Ghana time), the session is marked left_early_at. The app then asks the
-- employee why they left; the reason is saved on the session and shown to the CEO in Attendance and Payroll.

alter table public.attendance_sessions
  add column if not exists left_early_at timestamptz,
  add column if not exists early_leave_reason text,
  add column if not exists early_leave_reason_at timestamptz;

-- Is this moment (Ghana time, which is GMT all year) inside working hours Mon-Sat before 18:00?
create or replace function public.is_before_closing(p_at timestamptz)
returns boolean language sql immutable set search_path = public as $$
  select extract(isodow from p_at at time zone 'Africa/Accra') between 1 and 6
     and (p_at at time zone 'Africa/Accra')::time < time '18:00';
$$;

-- Automatic (geofence) clock-out: same as before, plus early-leave marking and a prompt in the notice.
create or replace function public.process_auto_clockouts()
returns integer language plpgsql security definer set search_path = public as $function$
declare r record; n int := 0; v_exit timestamptz; v_early boolean;
begin
  for r in select * from public.attendance_sessions where status = 'open' and auto_clockout_due_at is not null and auto_clockout_due_at <= now() for update skip locked loop
    v_exit := coalesce(r.pending_exit_at, r.auto_clockout_due_at);
    v_early := public.is_before_closing(v_exit);
    update public.attendance_sessions set
      status = 'auto_closed', clock_out_method = 'auto_geofence',
      clock_out_device_at = r.auto_clockout_due_at, clock_out_server_at = now(),
      clock_out_lat = (select lat from public.geofence_events where session_id = r.id and event = 'exit' order by device_at desc limit 1),
      clock_out_lng = (select lng from public.geofence_events where session_id = r.id and event = 'exit' order by device_at desc limit 1),
      flags = case when v_early and not ('early_departure' = any(r.flags)) then array_append(array_append(r.flags, 'auto_clock_out'), 'early_departure') else array_append(r.flags, 'auto_clock_out') end,
      left_early_at = case when v_early then v_exit else null end,
      geofence_active = false
    where id = r.id;
    if v_early then
      perform public.notify(r.employee_id, 'early_leave', 'You left work early',
        format('You left the workplace at %s, before closing time (6 pm), so you were clocked out at %s. Open the app and tell the CEO why you left.',
               to_char(v_exit at time zone 'Africa/Accra', 'HH24:MI'), to_char(r.auto_clockout_due_at at time zone 'Africa/Accra', 'HH24:MI')), '/attendance');
      perform public.notify_owners('auto_clock_out', 'Left work early',
        format('%s left the premises at %s, before closing time, and was clocked out automatically at %s. Their reason will show in Attendance.', r.employee_name,
               to_char(v_exit at time zone 'Africa/Accra', 'HH24:MI'), to_char(r.auto_clockout_due_at at time zone 'Africa/Accra', 'HH24:MI')), '/owner/attendance');
    else
      perform public.notify(r.employee_id, 'auto_clock_out', 'Automatically clocked out',
        format('You were clocked out of %s at %s because you stayed outside the workplace. If this is wrong, send an explanation in the app.',
               r.business_name, to_char(r.auto_clockout_due_at at time zone 'Africa/Accra', 'HH24:MI')), '/attendance');
      perform public.notify_owners('auto_clock_out', 'Automatic clock-out',
        format('%s was automatically clocked out at %s (left the premises at %s).', r.employee_name,
               to_char(r.auto_clockout_due_at at time zone 'Africa/Accra', 'HH24:MI'), to_char(r.pending_exit_at at time zone 'Africa/Accra', 'HH24:MI')), '/owner/attendance');
    end if;
    n := n + 1;
  end loop;
  return n;
end $function$;

-- Employee gives the reason for leaving early (once per session; the CEO sees it).
create or replace function public.explain_early_leave(p_session_id uuid, p_reason text)
returns public.attendance_sessions language plpgsql security definer set search_path = public as $function$
declare s public.attendance_sessions; v text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_active_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.attendance_sessions where id = p_session_id for update;
  if s.id is null or s.employee_id <> auth.uid() then raise exception 'Attendance record not found' using errcode = '42501'; end if;
  if s.left_early_at is null then raise exception 'This day is not marked as leaving early'; end if;
  if s.early_leave_reason is not null then raise exception 'You have already given a reason for this day'; end if;
  if length(v) < 3 then raise exception 'Please write a short reason'; end if;
  if length(v) > 500 then raise exception 'Please keep the reason under 500 characters'; end if;
  update public.attendance_sessions set early_leave_reason = v, early_leave_reason_at = now() where id = s.id returning * into s;
  perform public.notify_owners('early_leave_reason', 'Reason for leaving early',
    format('%s (left %s at %s): %s', s.employee_name, to_char(s.left_early_at at time zone 'Africa/Accra', 'Dy DD Mon'),
           to_char(s.left_early_at at time zone 'Africa/Accra', 'HH24:MI'), v), '/owner/attendance');
  return s;
end $function$;

revoke all on function public.explain_early_leave(uuid, text) from public, anon;
grant execute on function public.explain_early_leave(uuid, text) to authenticated;

-- Mark earlier automatic clock-outs since payroll started (9 Dec) that were before closing time.
update public.attendance_sessions
   set left_early_at = coalesce(pending_exit_at, clock_out_device_at),
       flags = case when 'early_departure' = any(flags) then flags else array_append(flags, 'early_departure') end
 where clock_out_method = 'auto_geofence' and left_early_at is null
   and clock_in_device_at >= '2026-12-09'
   and public.is_before_closing(coalesce(pending_exit_at, clock_out_device_at));
