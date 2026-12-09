-- Pay rules (CEO, 9 Dec 2026):
--  * Commission comes ONLY from project work (30% via Project work page). No commission on sales/income recorded.
--  * Bonus is at the CEO's discretion (payroll adjustment 'bonus'), never automatic.
--  * Attendance/lateness deductions are only PROPOSED by the app; they count against pay only after the CEO verifies and approves them.

-- 1. Turn off the old sales-based commission.
update public.profiles set commission_percent = 0 where commission_percent <> 0;
alter table public.payroll_adjustments drop constraint if exists payroll_adjustments_kind_check;
alter table public.payroll_adjustments add constraint payroll_adjustments_kind_check check (kind = any (array['bonus','deduction','excused_day']));

-- 2. CEO review of attendance deductions, one row per employee per month.
create table if not exists public.attendance_deduction_reviews (
  employee_id uuid not null references public.profiles(id) on delete cascade,
  month date not null,
  proposed_amount numeric(12,2) not null default 0,
  approved_amount numeric(12,2) not null check (approved_amount >= 0),
  note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz not null default now(),
  primary key (employee_id, month)
);
alter table public.attendance_deduction_reviews enable row level security;
drop policy if exists adr_read on public.attendance_deduction_reviews;
create policy adr_read on public.attendance_deduction_reviews for select to authenticated using (public.is_owner() or employee_id = auth.uid());
revoke all on public.attendance_deduction_reviews from anon;
grant select on public.attendance_deduction_reviews to authenticated;

-- 3. payroll_month: proposed vs approved deductions; commission = project work only (shown, paid separately).
create or replace function public.payroll_month(p_month date, p_employee uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  today date := (now() at time zone 'Africa/Accra')::date;
  wdays int[] := (select array_agg(x::int) from jsonb_array_elements_text(coalesce((select value from app_settings where key='work_days'), '[1,2,3,4,5,6]')) x);
  wstart time := coalesce((select value #>> '{}' from app_settings where key='work_start'), '08:00')::time;
  wend time := coalesce((select value #>> '{}' from app_settings where key='work_end'), '18:00')::time;
  grace int := coalesce((select (value #>> '{}')::int from app_settings where key='late_grace_minutes'), 15);
  cap numeric := coalesce((select (value #>> '{}')::numeric from app_settings where key='late_cap_fraction'), 0.5);
  day_min numeric := greatest(60, extract(epoch from (wend - wstart)) / 60);
  e record; d date; first_in timestamp; excused boolean; late_min int; ded numeric;
  wd_total int; rate numeric; days jsonb; out jsonb := '[]';
  n_present int; n_late int; n_absent int; n_excused int; late_total int; absent_ded numeric; late_ded numeric;
  bonus numeric; other_ded numeric; total_ded numeric; start_d date;
  proposed numeric; rv public.attendance_deduction_reviews; att_ded numeric; att_status text;
  pc_month numeric; pc_owed numeric;
begin
  if not public.is_owner() and (p_employee is null or p_employee <> auth.uid()) then
    if auth.uid() is null or not public.is_active_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
    p_employee := auth.uid();
  end if;
  select count(*) into wd_total from generate_series(m0, m1, interval '1 day') g where extract(isodow from g)::int = any(wdays);

  for e in select * from public.profiles p where p.role = 'employee' and (p_employee is null or p.id = p_employee)
           and (p.active or p.id = p_employee) order by p.employee_code loop
    rate := case when wd_total > 0 then e.monthly_salary / wd_total else 0 end;
    days := '[]'; n_present := 0; n_late := 0; n_absent := 0; n_excused := 0; late_total := 0; absent_ded := 0; late_ded := 0;
    start_d := greatest(m0, coalesce(e.date_employed, (e.created_at at time zone 'Africa/Accra')::date),
                          coalesce((select (value #>> '{}')::date from app_settings where key = 'payroll_start_date'), m0));
    d := start_d;
    while d <= least(m1, today) loop
      if extract(isodow from d)::int = any(wdays) then
        select min(s.clock_in_device_at at time zone 'Africa/Accra') into first_in from public.attendance_sessions s
          where s.employee_id = e.id and (s.clock_in_device_at at time zone 'Africa/Accra')::date = d;
        excused := exists (select 1 from public.payroll_adjustments a where a.employee_id = e.id and a.kind = 'excused_day' and a.work_date = d);
        if excused then
          n_excused := n_excused + 1;
          days := days || jsonb_build_object('date', d, 'status', 'excused', 'deduction', 0);
        elsif first_in is null then
          if d < today or (now() at time zone 'Africa/Accra')::time > wend then
            n_absent := n_absent + 1; absent_ded := absent_ded + rate;
            days := days || jsonb_build_object('date', d, 'status', 'absent', 'deduction', round(rate, 2));
          else
            days := days || jsonb_build_object('date', d, 'status', 'not_yet', 'deduction', 0);
          end if;
        else
          late_min := greatest(0, floor(extract(epoch from (first_in::time - wstart)) / 60)::int);
          if late_min > grace then
            ded := least(rate * cap, rate * late_min / day_min);
            n_late := n_late + 1; late_total := late_total + late_min; late_ded := late_ded + ded;
            days := days || jsonb_build_object('date', d, 'status', 'late', 'clock_in', to_char(first_in, 'HH24:MI'), 'late_minutes', late_min, 'deduction', round(ded, 2));
          else
            days := days || jsonb_build_object('date', d, 'status', 'present', 'clock_in', to_char(first_in, 'HH24:MI'), 'deduction', 0);
          end if;
          n_present := n_present + 1;
        end if;
      end if;
      d := d + 1;
    end loop;

    proposed := round(absent_ded + late_ded, 2);
    select * into rv from public.attendance_deduction_reviews r where r.employee_id = e.id and r.month = m0;
    if rv.employee_id is null then
      att_ded := 0; att_status := case when proposed > 0 then 'pending' else 'none' end;
    else
      att_ded := rv.approved_amount;
      att_status := case when rv.proposed_amount <> proposed then 'changed' when rv.approved_amount = 0 and proposed > 0 then 'waived' else 'approved' end;
    end if;

    bonus := coalesce((select sum(amount) from payroll_adjustments where employee_id = e.id and month = m0 and kind = 'bonus'), 0);
    other_ded := coalesce((select sum(amount) from payroll_adjustments where employee_id = e.id and month = m0 and kind = 'deduction'), 0);
    total_ded := least(e.monthly_salary, round(att_ded + other_ded, 2));
    pc_month := coalesce((select sum(amount) from public.commission_payments c where c.employee_id = e.id and c.paid_on between m0 and m1), 0);
    pc_owed := greatest(0, coalesce((select sum(round(c.amount_charged * c.commission_percent / 100, 2)) from public.project_contracts c
                 where c.employee_id = e.id and c.completion_date is not null and c.verification_date is not null
                   and coalesce((select sum(pp.amount) from public.project_payments pp where pp.project_id = c.id), 0) >= c.amount_charged), 0)
               - coalesce((select sum(amount) from public.commission_payments c where c.employee_id = e.id), 0));

    out := out || jsonb_build_object(
      'employee_id', e.id, 'code', e.employee_code, 'name', e.full_name,
      'month', m0, 'salary', e.monthly_salary, 'working_days', wd_total, 'daily_rate', round(rate, 2),
      'present', n_present, 'late_days', n_late, 'late_minutes', late_total, 'absent', n_absent, 'excused', n_excused,
      'absence_deduction', round(absent_ded, 2), 'lateness_deduction', round(late_ded, 2),
      'proposed_attendance_deduction', proposed, 'attendance_deduction', att_ded, 'attendance_status', att_status,
      'attendance_review', case when rv.employee_id is null then null else jsonb_build_object('approved_amount', rv.approved_amount, 'proposed_amount', rv.proposed_amount, 'note', rv.note, 'reviewed_at', rv.reviewed_at) end,
      'other_deductions', other_ded, 'total_deductions', total_ded,
      'sales', 0, 'commission_percent', 0, 'commission', 0, 'bonus', bonus,
      'project_commission_paid', pc_month, 'project_commission_owed', pc_owed,
      'net_pay', round(e.monthly_salary - total_ded + bonus, 2),
      'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'work_date', a.work_date, 'amount', a.amount, 'note', a.note) order by a.created_at)
                               from payroll_adjustments a where a.employee_id = e.id and a.month = m0), '[]'),
      'days', days);
  end loop;
  return out;
end $function$;

-- 4. CEO approves (or reduces / waives) the attendance deduction for one employee and month.
create or replace function public.review_attendance_deduction(p_employee uuid, p_month date, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; pay jsonb; proposed numeric; e public.profiles;
begin
  if not public.is_owner() then raise exception 'Only the CEO can approve deductions' using errcode = '42501'; end if;
  select * into e from public.profiles where id = p_employee and role = 'employee';
  if e.id is null then raise exception 'Employee not found'; end if;
  pay := public.payroll_month(m0, p_employee) -> 0;
  proposed := coalesce((pay ->> 'proposed_attendance_deduction')::numeric, 0);
  if p_amount is null or p_amount < 0 or p_amount > greatest(proposed, 0) then
    raise exception 'Approved amount must be between 0 and the proposed GH₵%', to_char(proposed, 'FM999,990.00');
  end if;
  insert into public.attendance_deduction_reviews(employee_id, month, proposed_amount, approved_amount, note, reviewed_by, reviewed_at)
  values (p_employee, m0, proposed, round(p_amount, 2), nullif(trim(p_note), ''), auth.uid(), now())
  on conflict (employee_id, month) do update set proposed_amount = excluded.proposed_amount, approved_amount = excluded.approved_amount,
    note = excluded.note, reviewed_by = excluded.reviewed_by, reviewed_at = now();
  perform public.notify(p_employee, 'payroll', 'Attendance deduction reviewed',
    case when p_amount = 0 then format('The CEO waived your attendance deduction for %s.', to_char(m0, 'FMMonth YYYY'))
         else format('The CEO approved a GH₵%s attendance deduction for %s%s.', to_char(p_amount, 'FM999,990.00'), to_char(m0, 'FMMonth YYYY'), coalesce(' (' || nullif(trim(p_note), '') || ')', '')) end,
    '/my-pay');
  return public.payroll_month(m0, p_employee) -> 0;
end $$;
revoke all on function public.review_attendance_deduction(uuid, date, numeric, text) from public, anon;
grant execute on function public.review_attendance_deduction(uuid, date, numeric, text) to authenticated;

-- Reopen a review (deduction goes back to "waiting for CEO").
create or replace function public.reopen_attendance_deduction(p_employee uuid, p_month date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the CEO can do this' using errcode = '42501'; end if;
  delete from public.attendance_deduction_reviews where employee_id = p_employee and month = date_trunc('month', p_month)::date;
end $$;
revoke all on function public.reopen_attendance_deduction(uuid, date) from public, anon;
grant execute on function public.reopen_attendance_deduction(uuid, date) to authenticated;
