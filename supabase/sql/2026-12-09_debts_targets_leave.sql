-- 4) Debtors and creditors  5) Monthly sales targets  6) Leave and excuse requests that feed payroll.

-- ---------- 4. Debtors and creditors ----------
create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('owed_to_us', 'we_owe')),
  business_id uuid references public.businesses(id),
  party text not null,
  phone text,
  description text,
  amount numeric(12,2) not null check (amount > 0),
  paid numeric(12,2) not null default 0 check (paid >= 0),
  start_date date not null default (now() at time zone 'Africa/Accra')::date,
  due_date date,
  status text not null default 'open' check (status in ('open', 'settled', 'written_off')),
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.debts(id),
  amount numeric(12,2) not null check (amount > 0),
  paid_on date not null default (now() at time zone 'Africa/Accra')::date,
  transaction_id uuid references public.transactions(id),
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.debts enable row level security;
alter table public.debt_payments enable row level security;
drop policy if exists debts_owner on public.debts;
create policy debts_owner on public.debts for all using (public.is_owner()) with check (public.is_owner());
drop policy if exists debt_payments_owner on public.debt_payments;
create policy debt_payments_owner on public.debt_payments for select using (public.is_owner());
revoke all on public.debts, public.debt_payments from anon, authenticated;
grant select, insert, update on public.debts to authenticated;   -- RLS: CEO only
grant select on public.debt_payments to authenticated;
drop trigger if exists trg_audit_debts on public.debts;
create trigger trg_audit_debts after insert or update or delete on public.debts for each row execute function public.audit_trigger();
drop trigger if exists trg_audit_debt_payments on public.debt_payments;
create trigger trg_audit_debt_payments after insert or update or delete on public.debt_payments for each row execute function public.audit_trigger();

-- Record money paid against a debt. Optionally also records it as income (they paid us) or an expense (we paid them).
create or replace function public.pay_debt(p_debt_id uuid, p_amount numeric, p_record boolean default false, p_client_key uuid default null,
  p_business_id uuid default null, p_category_id uuid default null, p_payment_method_id uuid default null, p_note text default null)
returns public.debts language plpgsql security definer set search_path = public as $$
declare d public.debts; t public.transactions; tid uuid;
begin
  if not public.is_owner() then raise exception 'Only the CEO can record debt payments' using errcode = '42501'; end if;
  select * into d from public.debts where id = p_debt_id for update;
  if d.id is null or d.status <> 'open' then raise exception 'This debt is not open.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount paid.'; end if;
  if p_amount > d.amount - d.paid + 0.005 then raise exception 'That is more than the % still outstanding.', d.amount - d.paid; end if;
  if p_record then
    if p_business_id is null or p_category_id is null then raise exception 'Choose the business and category to record it under.'; end if;
    t := public.submit_transaction(coalesce(p_client_key, gen_random_uuid()), p_business_id,
           (case d.direction when 'owed_to_us' then 'Income' else 'Expense' end)::public.txn_type, p_category_id,
           (case d.direction when 'owed_to_us' then 'Debt paid by ' else 'Debt paid to ' end) || d.party || coalesce(' - ' || nullif(trim(p_note), ''), ''),
           p_payment_method_id, p_amount, now(), null, null, null);
    tid := t.id;
  end if;
  insert into public.debt_payments(debt_id, amount, transaction_id, note) values (d.id, p_amount, tid, nullif(trim(p_note), ''));
  update public.debts set paid = paid + p_amount, status = case when paid + p_amount >= amount - 0.005 then 'settled' else 'open' end
    where id = d.id returning * into d;
  return d;
end $$;
revoke all on function public.pay_debt(uuid, numeric, boolean, uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.pay_debt(uuid, numeric, boolean, uuid, uuid, uuid, uuid, text) to authenticated;

create or replace function public.debt_daily_reminders()
returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Africa/Accra')::date; ours text; theirs text;
begin
  select string_agg(format('%s GH₵%s%s', party, to_char(amount - paid, 'FM999,999,990.00'), case when due_date < today then ' (overdue)' else ' (due ' || to_char(due_date, 'DD Mon') || ')' end), ', ' order by due_date)
    into ours from public.debts where status = 'open' and direction = 'owed_to_us' and due_date <= today + 2;
  select string_agg(format('%s GH₵%s%s', party, to_char(amount - paid, 'FM999,999,990.00'), case when due_date < today then ' (overdue)' else ' (due ' || to_char(due_date, 'DD Mon') || ')' end), ', ' order by due_date)
    into theirs from public.debts where status = 'open' and direction = 'we_owe' and due_date <= today + 2;
  if ours is null and theirs is null then return 0; end if;
  perform public.notify_owners('debts_due', 'Debts due', concat_ws(' ', case when ours is not null then 'To collect: ' || ours || '.' end, case when theirs is not null then 'To pay: ' || theirs || '.' end), '/owner/debts');
  return 1;
end $$;
revoke all on function public.debt_daily_reminders() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'debt-reminders';
select cron.schedule('debt-reminders', '5 8 * * *', 'select public.debt_daily_reminders()');

-- ---------- 5. Monthly sales targets ----------
create table if not exists public.sales_targets (
  business_id uuid not null references public.businesses(id),
  month date not null check (extract(day from month) = 1),
  target numeric(12,2) not null check (target >= 0),
  updated_at timestamptz not null default now(),
  primary key (business_id, month)
);
alter table public.sales_targets enable row level security;
drop policy if exists sales_targets_owner on public.sales_targets;
create policy sales_targets_owner on public.sales_targets for all using (public.is_owner()) with check (public.is_owner());
revoke all on public.sales_targets from anon, authenticated;
grant select, insert, update, delete on public.sales_targets to authenticated;   -- RLS: CEO only
drop trigger if exists trg_audit_sales_targets on public.sales_targets;
create trigger trg_audit_sales_targets after insert or update or delete on public.sales_targets for each row execute function public.audit_trigger();

-- ---------- 6. Leave and excuse requests ----------
create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) default auth.uid(),
  employee_name text,
  kind text not null check (kind in ('leave', 'sick', 'emergency', 'other')),
  from_date date not null,
  to_date date not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  review_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (to_date >= from_date and to_date - from_date <= 60)
);
alter table public.leave_requests enable row level security;
drop policy if exists leave_read on public.leave_requests;
create policy leave_read on public.leave_requests for select using (public.is_owner() or employee_id = auth.uid());
revoke all on public.leave_requests from anon, authenticated;
grant select on public.leave_requests to authenticated;
drop trigger if exists trg_audit_leave on public.leave_requests;
create trigger trg_audit_leave after insert or update or delete on public.leave_requests for each row execute function public.audit_trigger();

create or replace function public.request_leave(p_kind text, p_from date, p_to date, p_reason text)
returns public.leave_requests language plpgsql security definer set search_path = public as $$
declare me public.profiles; r public.leave_requests;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose the first and last day.'; end if;
  if p_to - p_from > 60 then raise exception 'A request can cover at most 60 days.'; end if;
  if p_from < (now() at time zone 'Africa/Accra')::date - 30 then raise exception 'Requests can go back at most 30 days.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a short reason.'; end if;
  insert into public.leave_requests(employee_id, employee_name, kind, from_date, to_date, reason)
  values (me.id, me.full_name, p_kind, p_from, p_to, trim(p_reason)) returning * into r;
  perform public.notify_owners('leave_request', 'Leave request: ' || me.full_name,
    format('%s asks for %s leave from %s to %s: %s', me.full_name, p_kind, to_char(p_from, 'DD Mon'), to_char(p_to, 'DD Mon'), trim(p_reason)), '/owner/leave');
  return r;
end $$;
revoke all on function public.request_leave(text, date, date, text) from public, anon;
grant execute on function public.request_leave(text, date, date, text) to authenticated;

-- CEO approves or rejects. Approving marks every working day (Mon-Sat) in the range as an excused day in payroll.
create or replace function public.review_leave(p_id uuid, p_approve boolean, p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare r public.leave_requests; d date; n int := 0;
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
  return n;
end $$;
revoke all on function public.review_leave(uuid, boolean, text) from public, anon;
grant execute on function public.review_leave(uuid, boolean, text) to authenticated;
