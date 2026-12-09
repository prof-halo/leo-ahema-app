-- 9 Dec 2026 (owner): current-month salary must build up day by day, not show in full;
-- and the CEO can cancel part or all of an employee's salary, with a reason.
alter table public.payroll_adjustments drop constraint if exists payroll_adjustments_kind_check;
alter table public.payroll_adjustments add constraint payroll_adjustments_kind_check check (kind = any (array['bonus','deduction','excused_day','cancelled']));

-- payroll_month: salary is EARNED DAY BY DAY (daily rate x working days so far); CEO-approved deductions; CEO salary cancellations.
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
  pc_month numeric; pc_owed numeric; acc_start date; wd_so_far int; earned numeric; cancelled numeric;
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

    -- Salary builds up daily: one daily rate for each working day from the start of the month (or employment) up to today.
    acc_start := greatest(m0, coalesce(e.date_employed, m0));
    select count(*) into wd_so_far from generate_series(acc_start, least(m1, today), interval '1 day') g where extract(isodow from g)::int = any(wdays);
    earned := case when m1 < today and acc_start = m0 then e.monthly_salary else least(e.monthly_salary, round(rate * wd_so_far, 2)) end;
    cancelled := coalesce((select sum(amount) from payroll_adjustments where employee_id = e.id and month = m0 and kind = 'cancelled'), 0);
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
    total_ded := least(earned, round(att_ded + other_ded + cancelled, 2));
    pc_month := coalesce((select sum(amount) from public.commission_payments c where c.employee_id = e.id and c.paid_on between m0 and m1), 0);
    pc_owed := greatest(0, coalesce((select sum(round(c.amount_charged * c.commission_percent / 100, 2)) from public.project_contracts c
                 where c.employee_id = e.id and c.completion_date is not null and c.verification_date is not null
                   and coalesce((select sum(pp.amount) from public.project_payments pp where pp.project_id = c.id), 0) >= c.amount_charged), 0)
               - coalesce((select sum(amount) from public.commission_payments c where c.employee_id = e.id), 0));

    out := out || jsonb_build_object(
      'employee_id', e.id, 'code', e.employee_code, 'name', e.full_name,
      'month', m0, 'salary', e.monthly_salary, 'earned_salary', earned, 'days_counted', wd_so_far, 'cancelled', cancelled, 'working_days', wd_total, 'daily_rate', round(rate, 2),
      'present', n_present, 'late_days', n_late, 'late_minutes', late_total, 'absent', n_absent, 'excused', n_excused,
      'absence_deduction', round(absent_ded, 2), 'lateness_deduction', round(late_ded, 2),
      'proposed_attendance_deduction', proposed, 'attendance_deduction', att_ded, 'attendance_status', att_status,
      'attendance_review', case when rv.employee_id is null then null else jsonb_build_object('approved_amount', rv.approved_amount, 'proposed_amount', rv.proposed_amount, 'note', rv.note, 'reviewed_at', rv.reviewed_at) end,
      'other_deductions', other_ded, 'total_deductions', total_ded,
      'sales', 0, 'commission_percent', 0, 'commission', 0, 'bonus', bonus,
      'project_commission_paid', pc_month, 'project_commission_owed', pc_owed,
      'net_pay', round(earned - total_ded + bonus, 2),
      'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'work_date', a.work_date, 'amount', a.amount, 'note', a.note) order by a.created_at)
                               from payroll_adjustments a where a.employee_id = e.id and a.month = m0), '[]'),
      'days', days);
  end loop;
  return out;
end $function$;


-- CEO cancels part (or all) of an employee's salary for a month, with a reason. The employee is notified.
create or replace function public.cancel_salary(p_employee uuid, p_month date, p_amount numeric, p_reason text, p_day date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; e public.profiles; pay jsonb; avail numeric;
begin
  if not public.is_owner() then raise exception 'Only the CEO can cancel salary' using errcode = '42501'; end if;
  select * into e from public.profiles where id = p_employee and role = 'employee';
  if e.id is null then raise exception 'Employee not found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for cancelling the salary.'; end if;
  pay := public.payroll_month(m0, p_employee) -> 0;
  avail := (pay ->> 'net_pay')::numeric - coalesce((pay ->> 'bonus')::numeric, 0);
  if p_amount is null or p_amount <= 0 or p_amount > greatest(avail, 0) + 0.005 then
    raise exception 'Amount must be more than 0 and at most GH₵% (salary earned so far, after deductions).', to_char(greatest(avail, 0), 'FM999,990.00');
  end if;
  insert into public.payroll_adjustments(employee_id, month, kind, work_date, amount, note)
  values (p_employee, m0, 'cancelled', p_day, round(p_amount, 2), trim(p_reason));
  perform public.notify(p_employee, 'payroll', 'Salary cancelled by the CEO',
    format('GH₵%s of your %s salary was cancelled%s. Reason: %s', to_char(p_amount, 'FM999,990.00'), to_char(m0, 'FMMonth YYYY'),
           coalesce(' for ' || to_char(p_day, 'DD Mon'), ''), trim(p_reason)), '/my-pay');
  return public.payroll_month(m0, p_employee) -> 0;
end $$;
revoke all on function public.cancel_salary(uuid, date, numeric, text, date) from public, anon;
grant execute on function public.cancel_salary(uuid, date, numeric, text, date) to authenticated;
