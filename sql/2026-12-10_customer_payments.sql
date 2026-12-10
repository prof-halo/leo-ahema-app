-- 2026-12-10: payments from a customer go against what they owe (project work, debts, delivery orders),
-- from any screen, by staff or the CEO. Every payment is also an income transaction linked to the customer.

-- What a customer owes, item by item. Staff can see it too, because they take the money.
create or replace function public.customer_balance(p_customer uuid)
returns table(kind text, item_id uuid, label text, detail text, total numeric, paid numeric, remaining numeric, business_id uuid)
language sql stable security definer set search_path = public as $$
  select 'project', ps.id, 'Project ' || ps.project_code, ps.topic, ps.amount_charged, ps.paid, ps.remaining,
         (select id from public.businesses where name = 'LeoPrints')
    from public.project_contracts pc join public.project_status ps on ps.id = pc.id
    where pc.customer_id = p_customer and ps.remaining > 0 and public.is_active_user()
  union all
  select 'debt', d.id, 'Debt' || coalesce(': ' || d.description, ''), case when d.due_date is not null then 'due ' || to_char(d.due_date, 'DD Mon YYYY') end,
         d.amount, d.paid, d.amount - d.paid, d.business_id
    from public.debts d where d.customer_id = p_customer and d.direction = 'owed_to_us' and d.status = 'open' and public.is_active_user()
  union all
  select 'delivery', o.id, 'Delivery ' || o.reference, (select string_agg((l->>'qty') || ' × ' || (l->>'name'), ', ') from jsonb_array_elements(o.items) l),
         o.amount, 0, o.amount, o.business_id
    from public.delivery_orders o where o.customer_id = p_customer and o.status = 'delivered' and public.is_active_user();
$$;
grant execute on function public.customer_balance(uuid) to authenticated;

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
    select * into cat from public.categories where name = 'Other Income' and type = 'Income';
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

-- Payments recorded the older ways (Project work page, Debtors page) also show in the customer's history.
create or replace function public.link_payment_customer() returns trigger language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if new.transaction_id is null then return new; end if;
  if tg_table_name = 'project_payments' then select customer_id into c from public.project_contracts where id = new.project_id;
  else select customer_id into c from public.debts where id = new.debt_id; end if;
  if c is not null then update public.transactions set customer_id = c where id = new.transaction_id and customer_id is null; end if;
  return new;
end $$;
drop trigger if exists trg_project_payment_customer on public.project_payments;
create trigger trg_project_payment_customer after insert on public.project_payments for each row execute function public.link_payment_customer();
drop trigger if exists trg_debt_payment_customer on public.debt_payments;
create trigger trg_debt_payment_customer after insert on public.debt_payments for each row execute function public.link_payment_customer();
-- and the ones already recorded
update public.transactions t set customer_id = pc.customer_id
  from public.project_payments pp join public.project_contracts pc on pc.id = pp.project_id
  where t.id = pp.transaction_id and t.customer_id is null and pc.customer_id is not null;

-- New project work gets its own customer record straight away, with the employee responsible.
create or replace function public.project_make_customer() returns trigger language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if new.customer_id is null and coalesce(trim(new.student_name), '') <> '' then
    insert into public.customers(name, kind, business_id, note, employee_id, created_by_name)
    values (trim(new.student_name), 'individual', (select id from public.businesses where name = 'LeoPrints'),
      'Project work ' || new.project_code || coalesce(', index ' || new.index_number, ''), new.employee_id, 'From project work')
    returning id into c;
    new.customer_id := c;
  end if;
  return new;
end $$;
drop trigger if exists trg_project_customer on public.project_contracts;
create trigger trg_project_customer before insert on public.project_contracts for each row execute function public.project_make_customer();
