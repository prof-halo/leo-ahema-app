-- 2026-12-11: Record income can take a part-payment. Staff (or the CEO) enter the full price ("Amount due")
-- next to what the customer paid. The income transaction is what was paid; the difference is saved as an
-- "owed to us" debt for that customer, so it shows on Customers, Debts "Owed to us" and on Record income
-- for whoever takes the rest. When the rest is paid it is recorded under the original sale's category.

alter table public.debts add column if not exists category_id uuid references public.categories(id);
alter table public.debts add column if not exists source_txn_id uuid references public.transactions(id);
create unique index if not exists debts_source_txn_uidx on public.debts(source_txn_id) where source_txn_id is not null;

create or replace function public.submit_transaction_v3(p_client_key uuid, p_business_id uuid, p_type txn_type, p_category_id uuid, p_description text,
  p_payment_method_id uuid, p_amount numeric, p_device_recorded_at timestamptz default null, p_latitude double precision default null,
  p_longitude double precision default null, p_gps_accuracy_m double precision default null, p_items jsonb default null,
  p_customer_name text default null, p_customer_id uuid default null, p_customer_phone text default null, p_amount_due numeric default null)
returns public.transactions language plpgsql security definer set search_path = public as $$
declare r public.transactions; me public.profiles; v_left numeric; v_name text; v_phone text;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  v_left := round(coalesce(p_amount_due, 0) - coalesce(p_amount, 0), 2);
  if p_amount_due is not null and v_left > 0 then
    if p_type <> 'Income' then raise exception 'Amount due is only for income.' using errcode = '22023'; end if;
    if p_customer_id is null and coalesce(trim(p_customer_name), '') = '' then
      raise exception 'Add the customer''s name so the GH₵% they still owe is recorded against them.', v_left using errcode = '22023';
    end if;
  end if;

  r := public.submit_transaction_v2(p_client_key, p_business_id, p_type, p_category_id, p_description, p_payment_method_id, p_amount,
    p_device_recorded_at, p_latitude, p_longitude, p_gps_accuracy_m, p_items, p_customer_name, p_customer_id);

  -- Only for a real saved sale, once (a retry with the same key finds the debt already there).
  if v_left > 0 and r.id is not null and r.type = 'Income' and r.amount > 0
     and not exists (select 1 from public.debts where source_txn_id = r.id) then
    select name, phone into v_name, v_phone from public.customers where id = coalesce(r.customer_id, p_customer_id);
    v_name := coalesce(v_name, nullif(trim(p_customer_name), ''), r.customer_name);
    v_phone := coalesce(v_phone, nullif(trim(p_customer_phone), ''));
    insert into public.debts(direction, business_id, party, phone, description, amount, paid, status, note, customer_id, category_id, source_txn_id, created_by)
    values ('owed_to_us', r.business_id, v_name, v_phone,
      left(format('Balance on %s sale %s (GH₵%s due, GH₵%s paid)', r.category_name, r.reference,
        to_char(p_amount_due, 'FM999,999,990.00'), to_char(r.amount, 'FM999,999,990.00')), 200),
      v_left, 0, 'open', nullif(trim(r.description), ''), coalesce(r.customer_id, p_customer_id), r.category_id, r.id, me.id);
    if r.customer_id is null then  -- offline sale saved with a name only: link the sale to the customer the debt found or created
      update public.transactions t set customer_id = d.customer_id from public.debts d where d.source_txn_id = r.id and t.id = r.id and d.customer_id is not null;
    end if;
    if me.role <> 'owner' then
      perform public.notify_owners('customer_debt', v_name || ' owes GH₵' || to_char(v_left, 'FM999,999,990.00'),
        format('%s recorded a part-payment: %s paid GH₵%s of GH₵%s (%s, %s). GH₵%s is now on Debts "Owed to us".', me.full_name, v_name,
          to_char(r.amount, 'FM999,999,990.00'), to_char(p_amount_due, 'FM999,999,990.00'), r.category_name, r.reference,
          to_char(v_left, 'FM999,999,990.00')), '/owner/debts');
    end if;
    select * into r from public.transactions where id = r.id;
  end if;
  return r;
end $$;
revoke all on function public.submit_transaction_v3(uuid, uuid, txn_type, uuid, text, uuid, numeric, timestamptz, double precision, double precision, double precision, jsonb, text, uuid, text, numeric) from public, anon;
grant execute on function public.submit_transaction_v3(uuid, uuid, txn_type, uuid, text, uuid, numeric, timestamptz, double precision, double precision, double precision, jsonb, text, uuid, text, numeric) to authenticated;

-- Paying the rest later: record it under the original sale's category (Other Income when there is none).
create or replace function public.receive_customer_payment(p_customer uuid, p_kind text, p_item_id uuid, p_amount numeric,
  p_payment_method_id uuid, p_client_key uuid, p_note text default null)
returns public.transactions language plpgsql security definer set search_path = public as $$
declare me public.profiles; cu public.customers; pm public.payment_methods; b public.businesses; cat public.categories; t public.transactions;
        pc public.project_contracts; ps record; d public.debts; o public.delivery_orders; v_desc text; v_left numeric;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into t from public.transactions where client_key = p_client_key;
  if t.id is not null then return t; end if;  -- already saved (double tap / retry)
  select * into cu from public.customers where id = p_customer;
  if cu.id is null then raise exception 'Customer not found.'; end if;
  select * into pm from public.payment_methods where id = p_payment_method_id and active;
  if pm.id is null then raise exception 'Choose how they paid.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount paid.'; end if;

  if p_kind = 'project' then
    select * into pc from public.project_contracts where id = p_item_id and customer_id = cu.id for update;
    if pc.id is null then raise exception 'That project is not linked to this customer.'; end if;
    select * into ps from public.project_status where id = pc.id;
    v_left := ps.remaining;
    select * into b from public.businesses where name = 'LeoPrints';
    select * into cat from public.categories where name = 'Project Writing' and type = 'Income';
    v_desc := format('Project payment: %s (%s)', pc.student_name, pc.project_code);
  elsif p_kind = 'debt' then
    select * into d from public.debts where id = p_item_id and customer_id = cu.id and direction = 'owed_to_us' for update;
    if d.id is null or d.status <> 'open' then raise exception 'That debt is not open.'; end if;
    v_left := d.amount - d.paid;
    select * into b from public.businesses where id = coalesce(d.business_id, cu.business_id, (select id from public.businesses where name = 'LeoPrints'));
    if d.category_id is not null then select * into cat from public.categories where id = d.category_id and type = 'Income'; end if;
    if cat.id is null then select * into cat from public.categories where name = 'Other Income' and type = 'Income'; end if;
    v_desc := 'Debt paid by ' || cu.name || coalesce(': ' || d.description, '');
  elsif p_kind = 'delivery' then
    select * into o from public.delivery_orders where id = p_item_id and customer_id = cu.id for update;
    if o.id is null or o.status <> 'delivered' then raise exception 'That order is not waiting for payment.'; end if;
    if abs(p_amount - o.amount) > 0.005 then raise exception 'Delivery orders are paid in full (GH₵%).', o.amount; end if;
    perform public.pay_delivery(o.id, pm.id, p_client_key);
    select * into t from public.transactions where client_key = p_client_key;
    return t;
  else
    raise exception 'Unknown payment type.';
  end if;

  if p_amount > v_left + 0.005 then raise exception 'That is more than the GH₵% still owed.', round(v_left, 2); end if;
  insert into public.transactions(reference, client_key, employee_id, employee_code, employee_name, business_id, business_name, type, category_id, category_name,
    description, payment_method_id, payment_method_name, amount, txn_date, device_recorded_at, status, flags, customer_name, customer_id)
  values ('TXN-' || to_char(now() at time zone 'Africa/Accra', 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'), p_client_key,
    me.id, me.employee_code, me.full_name, b.id, b.name, 'Income', cat.id, cat.name,
    left(v_desc || coalesce(' - ' || nullif(trim(p_note), ''), ''), 200), pm.id, pm.name, round(p_amount, 2),
    (now() at time zone 'Africa/Accra')::date, now(), 'submitted', '{}', cu.name, cu.id)
  returning * into t;

  if p_kind = 'project' then
    insert into public.project_payments(project_id, paid_on, amount, payment_method, note, transaction_id)
    values (pc.id, t.txn_date, t.amount, pm.name, nullif(trim(p_note), ''), t.id);
    if pc.employee_id is not null and pc.employee_id <> me.id then
      perform public.notify(pc.employee_id, 'project', 'Project payment received',
        format('%s paid GH₵%s for project %s.', pc.student_name, to_char(p_amount, 'FM999,999,990.00'), pc.project_code), '/projects');
    end if;
  else
    insert into public.debt_payments(debt_id, amount, transaction_id, note) values (d.id, t.amount, t.id, nullif(trim(p_note), ''));
    update public.debts set paid = paid + t.amount, status = case when paid + t.amount >= amount - 0.005 then 'settled' else 'open' end where id = d.id;
  end if;
  if me.role <> 'owner' then
    perform public.notify_owners('customer_payment', 'Payment from ' || cu.name,
      format('%s received GH₵%s (%s) from %s: %s. GH₵%s still owed on it.', me.full_name, to_char(p_amount, 'FM999,999,990.00'), pm.name, cu.name, v_desc,
        to_char(greatest(v_left - p_amount, 0), 'FM999,999,990.00')), '/owner/customers');
  end if;
  return t;
end $$;
grant execute on function public.receive_customer_payment(uuid, text, uuid, numeric, uuid, uuid, text) to authenticated;
