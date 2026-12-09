-- Payroll upgrade (owner's brief, 9 Dec 2026). Ghana statutory deductions (SSNIT/PAYE/minimum wage) left out on the owner's instruction.
-- Adds: department + business unit + recurring allowances on employees; overtime / one-off allowance / salary advance adjustments;
-- payment status, reference, payment date and cash acknowledgement on salary payments; payroll approval (frozen snapshot,
-- payslip number, reopen with reason); payroll audit trail. payroll_month keeps its name and output, with extra fields.
-- Safe to run more than once.

-- 1. Employee details used on the payslip ---------------------------------------------------------
alter table public.profiles add column if not exists department text;
alter table public.profiles add column if not exists business_unit_id uuid references public.businesses(id);
alter table public.profiles add column if not exists transport_allowance numeric(12,2) not null default 0 check (transport_allowance >= 0);
alter table public.profiles add column if not exists communication_allowance numeric(12,2) not null default 0 check (communication_allowance >= 0);
alter table public.profiles add column if not exists other_allowance numeric(12,2) not null default 0 check (other_allowance >= 0);
grant select, insert, update (department, business_unit_id, transport_allowance, communication_allowance, other_allowance) on public.profiles to authenticated;

-- 2. More adjustment kinds -------------------------------------------------------------------------
alter table public.payroll_adjustments drop constraint if exists payroll_adjustments_kind_check;
alter table public.payroll_adjustments add constraint payroll_adjustments_kind_check
  check (kind in ('bonus', 'deduction', 'excused_day', 'cancelled', 'overtime', 'allowance', 'advance'));

-- 3. Payment details -------------------------------------------------------------------------------
alter table public.salary_payments add column if not exists status text not null default 'paid' check (status in ('paid', 'pending', 'failed'));
alter table public.salary_payments add column if not exists paid_on date;
alter table public.salary_payments add column if not exists external_reference text;
alter table public.salary_payments add column if not exists acknowledgement text;
alter table public.salary_payments alter column created_by set default auth.uid();
update public.salary_payments set paid_on = (paid_at at time zone 'Africa/Accra')::date where paid_on is null;

-- 4. Payroll approval ------------------------------------------------------------------------------
create table if not exists public.payroll_runs (
  employee_id uuid not null references public.profiles(id),
  month date not null check (extract(day from month) = 1),
  status text not null check (status in ('approved', 'reopened')),
  payslip_no text not null unique,
  revision int not null default 1,
  snapshot jsonb,
  approved_by uuid, approved_by_name text, approved_at timestamptz,
  reopened_by uuid, reopened_at timestamptz, reopen_reason text,
  primary key (employee_id, month)
);
alter table public.payroll_runs enable row level security;
drop policy if exists payroll_runs_read on public.payroll_runs;
create policy payroll_runs_read on public.payroll_runs for select using (public.is_owner() or employee_id = auth.uid());
revoke insert, update, delete on public.payroll_runs from anon, authenticated;
grant select on public.payroll_runs to authenticated;

-- 5. Audit trail -----------------------------------------------------------------------------------
create table if not exists public.payroll_audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid default auth.uid(),
  actor_name text,
  action text not null,
  employee_id uuid,
  month date,
  detail jsonb
);
alter table public.payroll_audit enable row level security;
drop policy if exists payroll_audit_owner on public.payroll_audit;
create policy payroll_audit_owner on public.payroll_audit for select using (public.is_owner());
revoke insert, update, delete on public.payroll_audit from anon, authenticated;
grant select on public.payroll_audit to authenticated;

create or replace function public.payroll_audit_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
        r jsonb := coalesce(n, o); who text; emp uuid; mon date; act text;
begin
  if tg_table_name = 'profiles' then
    if tg_op <> 'UPDATE' or (o->'monthly_salary', o->'transport_allowance', o->'communication_allowance', o->'other_allowance', o->'department', o->'position', o->'business_unit_id')
       is not distinct from (n->'monthly_salary', n->'transport_allowance', n->'communication_allowance', n->'other_allowance', n->'department', n->'position', n->'business_unit_id') then
      return new;
    end if;
    emp := new.id; act := 'Pay details changed';
    o := jsonb_build_object('monthly_salary', o->'monthly_salary', 'transport_allowance', o->'transport_allowance', 'communication_allowance', o->'communication_allowance', 'other_allowance', o->'other_allowance', 'department', o->'department', 'position', o->'position');
    n := jsonb_build_object('monthly_salary', n->'monthly_salary', 'transport_allowance', n->'transport_allowance', 'communication_allowance', n->'communication_allowance', 'other_allowance', n->'other_allowance', 'department', n->'department', 'position', n->'position');
  else
    emp := (r->>'employee_id')::uuid; mon := (r->>'month')::date;
    act := case tg_table_name
      when 'payroll_adjustments' then case tg_op when 'INSERT' then 'Adjustment added' when 'DELETE' then 'Adjustment removed' else 'Adjustment changed' end
      when 'salary_payments' then case tg_op when 'INSERT' then 'Payment recorded' else 'Payment changed' end
      when 'attendance_deduction_reviews' then case tg_op when 'DELETE' then 'Attendance deduction reopened' else 'Attendance deduction reviewed' end
      when 'payroll_runs' then case when n->>'status' = 'approved' then 'Payroll approved' else 'Payroll reopened' end
      else tg_table_name || ' ' || lower(tg_op) end;
    if tg_table_name = 'payroll_runs' then o := null; n := (n - 'snapshot') || jsonb_build_object('net_pay', n->'snapshot'->'net_pay'); end if;
  end if;
  select full_name into who from public.profiles where id = auth.uid();
  insert into public.payroll_audit(actor, actor_name, action, employee_id, month, detail)
  values (auth.uid(), who, act, emp, mon, jsonb_strip_nulls(jsonb_build_object('before', o, 'after', n)));
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists trg_audit_profiles_pay on public.profiles;
create trigger trg_audit_profiles_pay after update on public.profiles for each row execute function public.payroll_audit_trg();
drop trigger if exists trg_audit_payroll_adj on public.payroll_adjustments;
create trigger trg_audit_payroll_adj after insert or update or delete on public.payroll_adjustments for each row execute function public.payroll_audit_trg();
drop trigger if exists trg_audit_salary_payments on public.salary_payments;
create trigger trg_audit_salary_payments after insert or update on public.salary_payments for each row execute function public.payroll_audit_trg();
drop trigger if exists trg_audit_att_reviews on public.attendance_deduction_reviews;
create trigger trg_audit_att_reviews after insert or update or delete on public.attendance_deduction_reviews for each row execute function public.payroll_audit_trg();
drop trigger if exists trg_audit_payroll_runs on public.payroll_runs;
create trigger trg_audit_payroll_runs after insert or update on public.payroll_runs for each row execute function public.payroll_audit_trg();

-- 6. No changes to an approved month until the CEO reopens it -----------------------------------------
create or replace function public.payroll_lock_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  if exists (select 1 from public.payroll_runs p where p.employee_id = (r->>'employee_id')::uuid
             and p.month = date_trunc('month', (r->>'month')::date)::date and p.status = 'approved') then
    raise exception 'Payroll for % is already approved for this employee. Reopen it first (Payroll > Details > Reopen).', to_char((r->>'month')::date, 'FMMonth YYYY');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_lock_payroll_adj on public.payroll_adjustments;
create trigger trg_lock_payroll_adj before insert or update or delete on public.payroll_adjustments for each row execute function public.payroll_lock_trg();
drop trigger if exists trg_lock_att_reviews on public.attendance_deduction_reviews;
create trigger trg_lock_att_reviews before insert or update or delete on public.attendance_deduction_reviews for each row execute function public.payroll_lock_trg();

-- 7. payroll_month: same name and fields as before, plus allowances, payments, status and approval -----
do $$ begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'payroll_month_core') then
    alter function public.payroll_month(date, uuid) rename to payroll_month_core;
  end if;
end $$;
revoke execute on function public.payroll_month_core(date, uuid) from anon, public;
grant execute on function public.payroll_month_core(date, uuid) to authenticated;

-- One employee's figures for the month, computed live (used when not approved, and to make the approval snapshot).
create or replace function public.payroll_compute(r jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.profiles; m0 date := (r->>'month')::date; sal numeric := (r->>'salary')::numeric; earned numeric := (r->>'earned_salary')::numeric;
  frac numeric; tr numeric; co numeric; oa numeric; oa1 numeric; ot numeric; adv numeric; bonus numeric := (r->>'bonus')::numeric;
  gross numeric; base_ded numeric; total_ded numeric; bu text;
begin
  select * into e from public.profiles where id = (r->>'employee_id')::uuid;
  select name into bu from public.businesses where id = e.business_unit_id;
  frac := case when sal > 0 then earned / sal
               when (r->>'working_days')::int > 0 then least(1, (r->>'days_counted')::numeric / (r->>'working_days')::int) else 1 end;
  tr := round(e.transport_allowance * frac, 2);
  co := round(e.communication_allowance * frac, 2);
  oa1 := round(e.other_allowance * frac, 2);
  oa := oa1 + coalesce((select sum(amount) from payroll_adjustments where employee_id = e.id and month = m0 and kind = 'allowance'), 0);
  ot := coalesce((select sum(amount) from payroll_adjustments where employee_id = e.id and month = m0 and kind = 'overtime'), 0);
  adv := coalesce((select sum(amount) from payroll_adjustments where employee_id = e.id and month = m0 and kind = 'advance'), 0);
  gross := round(earned + tr + co + oa + ot + bonus, 2);
  base_ded := (r->>'total_deductions')::numeric;                     -- approved attendance + other + cancelled (already capped at salary earned)
  total_ded := least(gross, round(base_ded + adv, 2));
  return r || jsonb_build_object(
    'department', e.department, 'position', e.position, 'business_unit', bu, 'date_employed', e.date_employed,
    'transport_allowance', tr, 'communication_allowance', co, 'other_allowance', oa, 'recurring_other_allowance', oa1,
    'overtime', ot, 'advance_deduction', adv,
    'gross_earnings', gross, 'total_deductions', total_ded, 'net_pay', round(gross - total_ded, 2));
end $$;
revoke execute on function public.payroll_compute(jsonb) from anon, public, authenticated;

create or replace function public.payroll_month(p_month date, p_employee uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; c jsonb; run public.payroll_runs; out jsonb := '[]'; m0 date := date_trunc('month', p_month)::date;
  paid numeric; pays jsonb; last_failed boolean; net numeric; st text;
begin
  for r in select x from jsonb_array_elements(public.payroll_month_core(p_month, p_employee)) x loop   -- core checks who may see what
    select * into run from public.payroll_runs where employee_id = (r->>'employee_id')::uuid and month = m0;
    c := case when run.status = 'approved' and run.snapshot is not null then run.snapshot else public.payroll_compute(r) end;
    select coalesce(sum(amount) filter (where status = 'paid' and not voided), 0),
           coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'status', status, 'payment_method', payment_method,
                     'paid_on', coalesce(paid_on, (paid_at at time zone 'Africa/Accra')::date), 'reference', reference, 'external_reference', external_reference,
                     'acknowledgement', acknowledgement, 'business_name', business_name, 'note', note) order by paid_at) filter (where not voided), '[]')
      into paid, pays from public.salary_payments where employee_id = (r->>'employee_id')::uuid and month = m0;
    select status = 'failed' into last_failed from public.salary_payments where employee_id = (r->>'employee_id')::uuid and month = m0 and not voided order by paid_at desc limit 1;
    net := (c->>'net_pay')::numeric;
    st := case when paid > 0 and paid >= net - 0.005 then 'paid' when paid > 0 then 'partial' when coalesce(last_failed, false) then 'failed'
               when net > 0 then 'pending' else 'none' end;
    out := out || (c || jsonb_build_object(
      'payments', pays, 'paid_total', paid, 'balance', greatest(0, round(net - paid, 2)), 'payment_status', st,
      'run', case when run.employee_id is null then null else jsonb_build_object('status', run.status, 'payslip_no', run.payslip_no, 'revision', run.revision,
               'approved_by', run.approved_by_name, 'approved_at', run.approved_at, 'reopened_at', run.reopened_at, 'reopen_reason', run.reopen_reason) end,
      'payslip_no', coalesce(run.payslip_no, 'LAV-' || to_char(m0, 'YYYYMM') || '-' || (r->>'code'))));
  end loop;
  return out;
end $$;
grant execute on function public.payroll_month(date, uuid) to authenticated;

-- 8. Approve / reopen ------------------------------------------------------------------------------
create or replace function public.approve_payroll(p_month date, p_employee uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; r jsonb; c jsonb; done int := 0; skipped jsonb := '[]'; who text; rev int; no text;
begin
  if not public.is_owner() then raise exception 'Only the CEO can approve payroll' using errcode = '42501'; end if;
  if m0 + interval '1 month' > (now() at time zone 'Africa/Accra')::date then raise exception 'You can approve % once the month has ended.', to_char(m0, 'FMMonth YYYY'); end if;
  select full_name into who from public.profiles where id = auth.uid();
  for r in select x from jsonb_array_elements(public.payroll_month_core(m0, p_employee)) x loop
    if exists (select 1 from payroll_runs where employee_id = (r->>'employee_id')::uuid and month = m0 and status = 'approved') then
      skipped := skipped || jsonb_build_object('name', r->>'name', 'why', 'already approved'); continue; end if;
    if r->>'attendance_status' in ('pending', 'changed') then
      skipped := skipped || jsonb_build_object('name', r->>'name', 'why', 'attendance deduction not reviewed yet'); continue; end if;
    if coalesce((r->>'salary')::numeric, 0) <= 0 then
      skipped := skipped || jsonb_build_object('name', r->>'name', 'why', 'no salary set'); continue; end if;
    c := public.payroll_compute(r);
    select coalesce(max(revision), 0) + 1 into rev from payroll_runs where employee_id = (r->>'employee_id')::uuid and month = m0;
    no := 'LAV-' || to_char(m0, 'YYYYMM') || '-' || (r->>'code') || case when rev > 1 then '-R' || rev else '' end;
    insert into payroll_runs(employee_id, month, status, payslip_no, revision, snapshot, approved_by, approved_by_name, approved_at)
    values ((r->>'employee_id')::uuid, m0, 'approved', no, rev, c, auth.uid(), who, now())
    on conflict (employee_id, month) do update set status = 'approved', payslip_no = excluded.payslip_no, revision = excluded.revision,
      snapshot = excluded.snapshot, approved_by = excluded.approved_by, approved_by_name = excluded.approved_by_name, approved_at = excluded.approved_at;
    done := done + 1;
  end loop;
  return jsonb_build_object('approved', done, 'skipped', skipped);
end $$;
grant execute on function public.approve_payroll(date, uuid) to authenticated;

create or replace function public.reopen_payroll(p_employee uuid, p_month date, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the CEO can reopen payroll' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Give a reason for reopening.'; end if;
  update payroll_runs set status = 'reopened', reopened_by = auth.uid(), reopened_at = now(), reopen_reason = trim(p_reason)
   where employee_id = p_employee and month = date_trunc('month', p_month)::date and status = 'approved';
  if not found then raise exception 'That payroll is not approved.'; end if;
end $$;
grant execute on function public.reopen_payroll(uuid, date, text) to authenticated;

-- 9. Record a salary payment with method, date, reference and status -----------------------------------
create or replace function public.record_salary_payment_v2(
  p_client_key uuid, p_employee_id uuid, p_month date, p_business_id uuid, p_payment_method_id uuid, p_amount numeric,
  p_paid_on date, p_reference text, p_status text, p_acknowledgement text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; res jsonb; bal numeric; pm text; sp_id uuid;
begin
  if not public.is_owner() then raise exception 'Only the CEO can record salary payments' using errcode = '42501'; end if;
  if p_status not in ('paid', 'pending', 'failed') then raise exception 'Choose Paid, Pending or Failed.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount.'; end if;
  select name into pm from public.payment_methods where id = p_payment_method_id;
  if pm is null then raise exception 'Choose how it was paid.'; end if;
  if pm in ('Mobile Money', 'Bank Transfer') and p_status = 'paid' and nullif(trim(p_reference), '') is null then
    raise exception 'Enter the % transaction reference.', pm; end if;
  if p_status = 'paid' then
    select (x->>'balance')::numeric into bal from jsonb_array_elements(public.payroll_month(m, p_employee_id)) x limit 1;
    if bal is not null and p_amount > bal + 0.005 then
      raise exception 'GH₵% is more than the GH₵% still owed for %.', to_char(p_amount, 'FM999,990.00'), to_char(bal, 'FM999,990.00'), to_char(m, 'FMMonth YYYY'); end if;
    res := public.record_salary_payment(p_client_key, p_employee_id, m, p_business_id, p_payment_method_id, p_amount, p_note);
    update public.salary_payments set status = 'paid', paid_on = coalesce(p_paid_on, paid_on), external_reference = nullif(trim(p_reference), ''),
           acknowledgement = nullif(trim(p_acknowledgement), ''), created_by = coalesce(created_by, auth.uid())
     where id = (res->>'payment_id')::uuid;
    return res;
  end if;
  insert into public.salary_payments(employee_id, month, amount, payment_method, note, paid_at, paid_on, status, external_reference, created_by)
  values (p_employee_id, m, p_amount, pm, nullif(trim(p_note), ''), now(), coalesce(p_paid_on, (now() at time zone 'Africa/Accra')::date), p_status, nullif(trim(p_reference), ''), auth.uid())
  returning id into sp_id;
  return jsonb_build_object('payment_id', sp_id, 'status', p_status);
end $$;
grant execute on function public.record_salary_payment_v2(uuid, uuid, date, uuid, uuid, numeric, date, text, text, text, text) to authenticated;

-- Remove a pending/failed payment note (confirmed payments are reversed by voiding their expense entry).
create or replace function public.remove_salary_payment_attempt(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.salary_payments set voided = true where id = p_id and status in ('pending', 'failed') and transaction_id is null;
  if not found then raise exception 'Only pending or failed entries can be removed here.'; end if;
end $$;
grant execute on function public.remove_salary_payment_attempt(uuid) to authenticated;
