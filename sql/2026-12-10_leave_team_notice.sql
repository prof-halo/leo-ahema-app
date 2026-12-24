-- Leo-Ahema: when the CEO approves leave, tell every other active staff member
-- who will be away and on which days, so the team can plan cover.
-- The reason for the leave is NOT shared with the team (it can be private, e.g. sick leave).
-- Web push goes out automatically through the existing notifications trigger.

create or replace function public.review_leave(p_id uuid, p_approve boolean, p_note text default null)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r public.leave_requests; d date; n int := 0;
  who text; days int; span text; p record;
begin
  if not public.is_owner() then raise exception 'Only the CEO can review leave' using errcode = '42501'; end if;
  select * into r from public.leave_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'This request has already been dealt with.'; end if;
  update public.leave_requests set status = case when p_approve then 'approved' else 'rejected' end,
    review_note = nullif(trim(p_note), ''), reviewed_at = now() where id = r.id;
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
      case when p_approve then 'approved; those days will not reduce your pay' else 'not approved' end,
      coalesce(' Note: ' || nullif(trim(p_note), ''), '')), '/leave');

  -- NEW: team notice (only for approved leave that has not already ended)
  if p_approve and r.to_date >= (now() at time zone 'Africa/Accra')::date then
    select coalesce(nullif(trim(r.employee_name), ''), pr.full_name, 'A colleague') into who
      from public.profiles pr where pr.id = r.employee_id;
    who := coalesce(who, 'A colleague');
    select count(*) into days from generate_series(r.from_date, r.to_date, interval '1 day') g where extract(isodow from g) < 7;
    span := case when r.from_date = r.to_date
      then 'on ' || to_char(r.from_date, 'FMDay DD Mon')
      else format('from %s to %s (%s working day%s)', to_char(r.from_date, 'FMDay DD Mon'), to_char(r.to_date, 'FMDay DD Mon'),
                  days, case when days = 1 then '' else 's' end) end;
    for p in select id from public.profiles where active and role = 'employee' and id <> r.employee_id loop
      perform public.notify(p.id, 'team_leave', who || ' will be away',
        format('%s is on approved leave and will not be at work %s. Please plan to cover and come early if needed.', who, span), null);
    end loop;
  end if;
  return n;
end $function$;
