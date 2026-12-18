-- 2026-12-18 Chief Accountant access (read-only) for a shareholder login.
-- Owner decision (Dec 18): Benjamin Asante-Amoah, PATH Group Chief Accountant, may SEE all of PATH's books
-- but may not add, change or remove anything. Follow-up decision (10:18): the one action allowed is
-- approving or rejecting that business's staff expense requests. Access is per business row in business_owners,
-- so it never reaches LeoPrints, LeoNet Wifi or Ahema Aqua. Only the CEO can switch it on or off.
-- Safe to run more than once.

alter table public.business_owners add column if not exists is_accountant boolean not null default false;

-- True when the signed-in shareholder login is the (active) accountant for this business.
create or replace function public.is_accountant_for(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and p_business is not null and exists (
    select 1 from public.business_owners o
    where o.user_id = auth.uid() and o.business_id = p_business and o.is_accountant and o.active and o.status = 'active');
$$;
revoke all on function public.is_accountant_for(uuid) from public, anon;
grant execute on function public.is_accountant_for(uuid) to authenticated;

-- The accountant always sees transactions, documents and the full shareholder register of their business.
create or replace function public.sh_perm(p_business uuid, p_perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_owner() or public.is_accountant_for(p_business) or exists (
    select 1 from public.business_owners o join public.businesses b on b.id = o.business_id
    where o.user_id = auth.uid() and auth.uid() is not null and o.active and o.status = 'active' and o.business_id = p_business
      and case p_perm when 'transactions' then o.can_view_transactions
                      when 'documents' then o.can_view_documents
                      when 'register' then coalesce(o.can_view_register, b.shareholders_see_register)
                      else true end);
$$;

-- Read-only policies (SELECT only: no insert, update or delete is granted anywhere).
drop policy if exists txn_accountant_read on public.transactions;
create policy txn_accountant_read on public.transactions for select to authenticated using (public.is_accountant_for(business_id));

drop policy if exists debts_accountant_read on public.debts;
create policy debts_accountant_read on public.debts for select to authenticated using (public.is_accountant_for(business_id));

drop policy if exists debt_payments_accountant_read on public.debt_payments;
create policy debt_payments_accountant_read on public.debt_payments for select to authenticated
  using (exists (select 1 from public.debts d where d.id = debt_payments.debt_id and public.is_accountant_for(d.business_id)));

drop policy if exists expense_requests_accountant_read on public.expense_requests;
create policy expense_requests_accountant_read on public.expense_requests for select to authenticated using (public.is_accountant_for(business_id));

drop policy if exists dd_accountant on public.dividend_declarations;
create policy dd_accountant on public.dividend_declarations for select to authenticated using (public.is_accountant_for(business_id));

drop policy if exists da_accountant on public.dividend_allocations;
create policy da_accountant on public.dividend_allocations for select to authenticated
  using (exists (select 1 from public.dividend_declarations d where d.id = dividend_allocations.declaration_id and public.is_accountant_for(d.business_id)));

drop policy if exists dp_accountant on public.dividend_payments;
create policy dp_accountant on public.dividend_payments for select to authenticated
  using (exists (select 1 from public.dividend_allocations a join public.dividend_declarations d on d.id = a.declaration_id
                 where a.id = dividend_payments.allocation_id and public.is_accountant_for(d.business_id)));

drop policy if exists bcb_accountant_read on public.business_cash_balances;
create policy bcb_accountant_read on public.business_cash_balances for select to authenticated using (public.is_accountant_for(business_id));

-- The accountant may let the guard through only for writes made inside review_expense (no table policy
-- gives the accountant INSERT/UPDATE/DELETE, so direct writes are still refused by row-level security).
create or replace function public.guard_business_access()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.business_id is not null and not public.can_use_business(new.business_id)
     and not public.is_accountant_for(new.business_id) then
    raise exception 'You do not have access to this business.' using errcode = '42501';
  end if;
  return new;
end $$;

-- Expense approvals: the CEO, or the accountant of the request's business.
create or replace function public.review_expense(p_id uuid, p_approve boolean, p_note text default null)
returns public.expense_requests language plpgsql security definer set search_path = public as $$
declare r public.expense_requests; t public.transactions; v_tz text := 'Africa/Accra'; v_ceo boolean := public.is_owner(); v_who text;
begin
  select * into r from public.expense_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found' using errcode = '22023'; end if;
  if not (v_ceo or public.is_accountant_for(r.business_id)) then
    raise exception 'Only the CEO or this business''s Chief Accountant can approve expenses' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'This request was already %.', r.status using errcode = '22023'; end if;
  v_who := case when v_ceo then 'the CEO' else 'the Chief Accountant' end;
  if p_approve then
    insert into public.transactions(reference, client_key, employee_id, employee_code, employee_name, business_id, business_name, type,
      category_id, category_name, description, payment_method_id, payment_method_name, amount, txn_date, device_recorded_at,
      latitude, longitude, gps_accuracy_m, status, flags, review_note)
    values ('TXN-' || to_char(now() at time zone v_tz, 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'),
      r.client_key, r.employee_id, r.employee_code, r.employee_name, r.business_id, r.business_name, 'Expense',
      r.category_id, r.category_name, r.description, r.payment_method_id, r.payment_method_name, r.amount,
      (r.device_recorded_at at time zone v_tz)::date, r.device_recorded_at, r.latitude, r.longitude, r.gps_accuracy_m,
      case when 'not_clocked_in' = any(r.flags) or 'device_clock_ahead' = any(r.flags) or 'late_upload' = any(r.flags) then 'flagged' else 'submitted' end,
      r.flags, 'Approved by ' || v_who || coalesce(': ' || nullif(trim(p_note), ''), ''))
    returning * into t;
  end if;
  update public.expense_requests set status = case when p_approve then 'approved' else 'rejected' end, review_note = nullif(trim(p_note), ''),
    reviewed_at = now(), reviewed_by = auth.uid(), transaction_id = t.id where id = r.id returning * into r;
  perform public.notify(r.employee_id, 'expense_review',
    case when p_approve then 'Expense approved' else 'Expense not approved' end,
    format('GH₵%s for %s at %s%s', to_char(r.amount, 'FM999,999,990.00'), r.category_name, r.business_name,
      case when p_approve then ' is now recorded (' || t.reference || ').' else ' was not approved.' end || coalesce(' Note: ' || r.review_note, '')),
    '/my-transactions');
  if not v_ceo then
    perform public.notify_owners('expense_approval', case when p_approve then 'Chief Accountant approved an expense' else 'Chief Accountant rejected an expense' end,
      format('%s %s GH₵%s for %s at %s (%s)%s', coalesce((select full_name from public.business_owners where user_id = auth.uid() and business_id = r.business_id limit 1), 'The Chief Accountant'),
        case when p_approve then 'approved' else 'rejected' end, to_char(r.amount, 'FM999,999,990.00'), r.category_name, r.business_name, r.employee_name,
        coalesce('. Note: ' || r.review_note, '')), '/owner/approvals');
  end if;
  return r;
end $$;

-- Benjamin Asante-Amoah: Chief Accountant of PATH Group Limited.
update public.business_owners o set is_accountant = true
from public.businesses b
where b.id = o.business_id and b.brand_group = 'path' and o.login_code = 'SH-BENJAMIN';
