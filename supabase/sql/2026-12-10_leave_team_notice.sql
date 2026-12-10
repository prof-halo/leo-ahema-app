-- Tell the rest of the team when someone's leave is approved, and remind everyone each morning who is away that day.
-- Run after 2026-12-09_debts_targets_leave.sql. Safe to run more than once.
-- The team message says only who is off and when; it never includes the reason (it may be private, e.g. sick leave).

-- Helper: "Mon 15 Dec" or "Mon 15 Dec - Wed 17 Dec"
create or replace function public.leave_span_text(p_from date, p_to date)
returns text language sql immutable as $$
  select case when p_from = p_to then to_char(p_from, 'Dy DD Mon')
              else to_char(p_from, 'Dy DD Mon') || ' - ' || to_char(p_to, 'Dy DD Mon') end
$$;

-- Same as before, plus: when approved, every other active staff member and owner is notified
-- (not the person on leave, and not the CEO who just approved it).
create or replace function public.review_leave(p_id uuid, p_approve boolean, p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare r public.leave_requests; d date; n int := 0; p record; who text;
begin
  if not public.is_owner() then raise exception 'Only the CEO can review leave' using errcode = '42501'; end if;
  select * into r from public.leave_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'This request has already been dealt with.'; end if;
  update public.leave_requests set status = case when p_approve then 'approved' else 'rejected' end, review_note = nullif(trim(p_note), ''), reviewed_at = now() where id = r.id;
  if p_approve then
    for d in select g::date from generate_series(r.from_date, r.to_date, interval '1 day') g where extract(isodow from g) < 7 loop
      if not exists (select 1 from public.payroll_adjustments where employee_id = r.employee_id and kind = 'excused_day' and work_date = d) then
        insert into public.payroll_adjustments(employee_id, month, kind, work_date, amount, note)
        values (r.employee_id, date_trunc('month', d)::date, 'excused_day', d, 0, initcap(r.kind) || ' (approved request): ' || r.reason);
        n := n + 1;
      end if;
    end loop;
  end if;
  perform public.notify(r.employee_id, 'leave_reviewed', case when p_approve then 'Leave approved' else 'Leave not approved' end,
    format('Your %s request for %s to %s was %s.%s', r.kind, to_char(r.from_date, 'DD Mon'), to_char(r.to_date, 'DD Mon'),
      case when p_approve then 'approved; those days will not reduce your pay' else 'not approved' end, coalesce(' Note: ' || nullif(trim(p_note), ''), '')), '/leave');

  -- Tell the rest of the team, but only for leave that has not already ended.
  if p_approve and r.to_date >= (now() at time zone 'Africa/Accra')::date then
    who := coalesce(nullif(trim(r.employee_name), ''), (select full_name from public.profiles where id = r.employee_id), 'A colleague');
    for p in select id, role from public.profiles where active and id <> r.employee_id and id <> auth.uid() loop
      perform public.notify(p.id, 'team_leave', who || ' will be away',
        format('%s will not be at work on %s. Please plan for it: come early or cover where needed.', who, public.leave_span_text(r.from_date, r.to_date)),
        case when p.role = 'owner' then '/owner/leave' else null end);
    end loop;
  end if;
  return n;
end $$;
revoke all on function public.review_leave(uuid, boolean, text) from public, anon;
grant execute on function public.review_leave(uuid, boolean, text) to authenticated;

-- Each working morning (Mon-Sat, 6:30 am Ghana time) tell everyone at work who is away today.
create or replace function public.leave_morning_notice()
returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Africa/Accra')::date; away text; p record; sent int := 0;
begin
  if extract(isodow from today) = 7 then return 0; end if;
  select string_agg(coalesce(nullif(trim(l.employee_name), ''), pr.full_name), ', ' order by coalesce(l.employee_name, pr.full_name))
    into away
    from public.leave_requests l join public.profiles pr on pr.id = l.employee_id
    where l.status = 'approved' and today between l.from_date and l.to_date;
  if away is null then return 0; end if;
  for p in select id, role from public.profiles pr
           where pr.active
             and not exists (select 1 from public.leave_requests l where l.employee_id = pr.id and l.status = 'approved' and today between l.from_date and l.to_date) loop
    perform public.notify(p.id, 'team_leave_today', 'Away today', format('Not at work today: %s.', away),
      case when p.role = 'owner' then '/owner/leave' else null end);
    sent := sent + 1;
  end loop;
  return sent;
end $$;
revoke all on function public.leave_morning_notice() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'leave-morning-notice';
-- 06:30 UTC = 6:30 am in Ghana.
select cron.schedule('leave-morning-notice', '30 6 * * *', 'select public.leave_morning_notice()');
