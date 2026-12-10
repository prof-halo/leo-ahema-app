-- 2026-12-10: Customer records, Ahema Aqua delivery orders, MoMo check at cash-up,
-- activity log additions (passwords, prices, deliveries, customers) and the 6:30 am morning team note.
-- Safe to run more than once. Nothing existing is dropped: old app versions keep working.

-- ───────────────────────── 1. Customers ─────────────────────────
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  phone text,
  kind text not null default 'individual' check (kind in ('individual', 'shop')),
  business_id uuid references public.businesses(id),
  location text,
  note text,
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now()
);
-- Phone numbers are matched on their last 9 digits, so 0538181363 and +233 53 818 1363 are the same person.
create or replace function public.phone_key(p text) returns text language sql immutable as
$$ select nullif(right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 9), '') $$;
create unique index if not exists customers_phone_uq on public.customers (public.phone_key(phone)) where active and public.phone_key(phone) is not null;
alter table public.customers enable row level security;
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (public.is_active_user());
drop policy if exists customers_owner on public.customers;
create policy customers_owner on public.customers for all to authenticated using (public.is_owner()) with check (public.is_owner());

alter table public.transactions add column if not exists customer_id uuid references public.customers(id);
alter table public.debts add column if not exists customer_id uuid references public.customers(id);
create index if not exists transactions_customer_idx on public.transactions(customer_id) where customer_id is not null;
create index if not exists debts_customer_idx on public.debts(customer_id) where customer_id is not null;

/** Staff and CEO add a customer; only the CEO can change an existing one. Returns the customer (an existing one if the phone is already known). */
create or replace function public.save_customer(p_id uuid, p_name text, p_phone text, p_kind text default 'individual',
  p_business_id uuid default null, p_location text default null, p_note text default null, p_active boolean default true)
returns public.customers language plpgsql security definer set search_path = public as $$
declare me public.profiles; c public.customers;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Enter the customer''s name.'; end if;
  if p_phone is not null and trim(p_phone) <> '' and length(public.phone_key(p_phone)) < 9 then raise exception 'That phone number looks too short.'; end if;
  if p_id is null then
    select * into c from public.customers where active and public.phone_key(phone) = public.phone_key(p_phone);
    if c.id is not null then return c; end if;
    insert into public.customers(name, phone, kind, business_id, location, note, created_by, created_by_name)
    values (trim(p_name), nullif(trim(p_phone), ''), coalesce(p_kind, 'individual'), p_business_id, nullif(trim(p_location), ''), nullif(trim(p_note), ''), me.id, me.full_name)
    returning * into c;
    return c;
  end if;
  if not public.is_owner() then raise exception 'Only the CEO can change a customer''s details.' using errcode = '42501'; end if;
  if exists (select 1 from public.customers where id <> p_id and active and coalesce(p_active, true)
             and public.phone_key(phone) = public.phone_key(p_phone)) then
    raise exception 'Another customer already has that phone number.';
  end if;
  update public.customers set name = trim(p_name), phone = nullif(trim(p_phone), ''), kind = coalesce(p_kind, kind), business_id = p_business_id,
    location = nullif(trim(p_location), ''), note = nullif(trim(p_note), ''), active = coalesce(p_active, true)
  where id = p_id returning * into c;
  if c.id is null then raise exception 'Customer not found.'; end if;
  return c;
end $$;
grant execute on function public.save_customer(uuid, text, text, text, uuid, text, text, boolean) to authenticated;

-- A sale recorded with a customer chosen: submit_transaction_v2 passes the customer through a
-- transaction-local setting that this trigger picks up, so the long submit_transaction stays as it is.
create or replace function public.txn_set_customer() returns trigger language plpgsql security definer set search_path = public as $$
declare v text := nullif(current_setting('app.customer_id', true), ''); c public.customers;
begin
  if new.customer_id is null and v is not null then
    select * into c from public.customers where id = v::uuid;
    if c.id is not null then
      new.customer_id := c.id;
      new.customer_name := coalesce(new.customer_name, c.name);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_txn_customer on public.transactions;
create trigger trg_txn_customer before insert on public.transactions for each row execute function public.txn_set_customer();

create or replace function public.submit_transaction_v2(p_client_key uuid, p_business_id uuid, p_type txn_type, p_category_id uuid, p_description text,
  p_payment_method_id uuid, p_amount numeric, p_device_recorded_at timestamptz default null, p_latitude double precision default null,
  p_longitude double precision default null, p_gps_accuracy_m double precision default null, p_items jsonb default null,
  p_customer_name text default null, p_customer_id uuid default null)
returns public.transactions language plpgsql security definer set search_path = public as $$
declare r public.transactions;
begin
  perform set_config('app.customer_id', coalesce(p_customer_id::text, ''), true);
  r := public.submit_transaction(p_client_key, p_business_id, p_type, p_category_id, p_description, p_payment_method_id, p_amount,
    p_device_recorded_at, p_latitude, p_longitude, p_gps_accuracy_m, p_items, p_customer_name);
  perform set_config('app.customer_id', '', true);
  return r;
end $$;
grant execute on function public.submit_transaction_v2(uuid, uuid, txn_type, uuid, text, uuid, numeric, timestamptz, double precision, double precision, double precision, jsonb, text, uuid) to authenticated;

-- ───────────────────────── 2. Delivery orders (Ahema Aqua) ─────────────────────────
create sequence if not exists public.delivery_ref_seq;
create table if not exists public.delivery_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  client_key uuid unique,
  business_id uuid not null references public.businesses(id),
  business_name text not null,
  customer_id uuid references public.customers(id),
  customer_name text not null,
  phone text,
  address text,
  items jsonb not null,
  amount numeric(12,2) not null check (amount > 0),
  deliver_on date,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'paid', 'cancelled')),
  note text,
  created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  delivered_at timestamptz, delivered_by uuid, delivered_by_name text,
  paid_at timestamptz, paid_by_name text, transaction_id uuid references public.transactions(id),
  cancelled_at timestamptz, cancel_reason text
);
alter table public.delivery_orders enable row level security;
drop policy if exists delivery_read on public.delivery_orders;
create policy delivery_read on public.delivery_orders for select to authenticated using (public.is_active_user());
alter table public.stock_movements add column if not exists delivery_id uuid references public.delivery_orders(id);

/** Takes the order's stock off (sign = 1) or puts it back (sign = -1). Uses the price list → stock link. */
create or replace function public.delivery_stock(o public.delivery_orders, p_sign int, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r record; it public.stock_items; lvl numeric; v_after numeric; who public.profiles;
begin
  select * into who from public.profiles where id = auth.uid();
  if p_sign > 0 then
    for r in
      select pi.stock_item_id as item_id, sum((l->>'qty')::numeric * pi.stock_qty) as q
      from jsonb_array_elements(o.items) l join public.price_items pi on pi.id = (l->>'id')::uuid
      where pi.stock_item_id is not null and coalesce(pi.stock_qty, 0) > 0 group by pi.stock_item_id
    loop
      continue when coalesce(r.q, 0) <= 0;
      select * into it from public.stock_items where id = r.item_id for update;
      lvl := public.stock_level(it.id); v_after := lvl - r.q;
      insert into public.stock_movements(item_id, kind, qty, unit_cost, level_after, note, moved_on, created_by, created_by_name, delivery_id)
      values (it.id, 'sold', -r.q, it.unit_cost, v_after, p_note, (now() at time zone 'Africa/Accra')::date, who.id, who.full_name, o.id);
      if it.reorder_level > 0 and v_after <= it.reorder_level and lvl > it.reorder_level then
        perform public.notify_owners('low_stock', 'Low stock: ' || it.name, format('%s is down to %s %s (reorder level %s).', it.name, v_after, it.unit, it.reorder_level), '/owner/stock');
      end if;
    end loop;
  else
    for r in select item_id, sum(qty) as taken from public.stock_movements where delivery_id = o.id group by item_id having sum(qty) <> 0 loop
      select * into it from public.stock_items where id = r.item_id for update;
      lvl := public.stock_level(it.id);
      insert into public.stock_movements(item_id, kind, qty, unit_cost, level_after, note, moved_on, created_by, created_by_name, delivery_id)
      values (it.id, 'sold', -r.taken, it.unit_cost, lvl - r.taken, p_note, (now() at time zone 'Africa/Accra')::date, who.id, who.full_name, o.id);
    end loop;
  end if;
end $$;
revoke execute on function public.delivery_stock(public.delivery_orders, int, text) from public, anon, authenticated;

create or replace function public.create_delivery(p_client_key uuid, p_business_id uuid, p_customer_id uuid, p_customer_name text, p_phone text,
  p_address text, p_items jsonb, p_deliver_on date default null, p_note text default null)
returns public.delivery_orders language plpgsql security definer set search_path = public as $$
declare me public.profiles; b public.businesses; c public.customers; o public.delivery_orders; v_items jsonb := '[]'; v_sum numeric := 0;
        v_line jsonb; pi public.price_items; v_qty numeric; v_desc text; e record;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into o from public.delivery_orders where client_key = p_client_key;
  if o.id is not null then return o; end if;
  select * into b from public.businesses where id = p_business_id and active;
  if b.id is null then raise exception 'Choose the business.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item.'; end if;
  for v_line in select * from jsonb_array_elements(p_items) loop
    select * into pi from public.price_items where id = (v_line->>'id')::uuid and active and business_id = b.id;
    if pi.id is null then raise exception 'A price-list item is no longer available. Reload and try again.'; end if;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantities must be more than zero.'; end if;
    v_sum := v_sum + round(v_qty * pi.price, 2);
    v_items := v_items || jsonb_build_object('id', pi.id, 'name', pi.name, 'unit', pi.unit, 'qty', v_qty, 'price', pi.price, 'total', round(v_qty * pi.price, 2), 'category_id', pi.category_id);
  end loop;
  -- Every order belongs to a customer record: the one chosen, else the one with that phone number, else a new one.
  if p_customer_id is not null then select * into c from public.customers where id = p_customer_id and active; end if;
  if c.id is null then
    if length(trim(coalesce(p_customer_name, ''))) = 0 then raise exception 'Enter the customer or shop name.'; end if;
    c := public.save_customer(null, p_customer_name, p_phone, 'shop', b.id, p_address, null, true);
  end if;
  insert into public.delivery_orders(reference, client_key, business_id, business_name, customer_id, customer_name, phone, address, items, amount, deliver_on, note, created_by, created_by_name)
  values ('DEL-' || to_char(now() at time zone 'Africa/Accra', 'YYMMDD') || '-' || lpad(nextval('public.delivery_ref_seq')::text, 3, '0'), p_client_key, b.id, b.name,
    c.id, c.name, coalesce(nullif(trim(p_phone), ''), c.phone), coalesce(nullif(trim(p_address), ''), c.location), v_items, round(v_sum, 2),
    coalesce(p_deliver_on, (now() at time zone 'Africa/Accra')::date), nullif(trim(p_note), ''), me.id, me.full_name)
  returning * into o;
  select string_agg((l->>'qty') || ' × ' || (l->>'name'), ', ') into v_desc from jsonb_array_elements(o.items) l;
  for e in select id from public.profiles where active and id <> me.id loop
    perform public.notify(e.id, 'delivery', 'New delivery order: ' || o.customer_name,
      format('%s: %s (GH₵%s) for %s, deliver %s.%s', o.reference, v_desc, to_char(o.amount, 'FM999,999,990.00'), o.customer_name,
        case when o.deliver_on = (now() at time zone 'Africa/Accra')::date then 'today' else to_char(o.deliver_on, 'Dy DD Mon') end,
        coalesce(' ' || o.address || '.', '')),
      case when (select role from public.profiles where id = e.id) = 'owner' then '/owner/deliveries' else '/deliveries' end);
  end loop;
  return o;
end $$;
grant execute on function public.create_delivery(uuid, uuid, uuid, text, text, text, jsonb, date, text) to authenticated;

create or replace function public.deliver_order(p_id uuid) returns public.delivery_orders language plpgsql security definer set search_path = public as $$
declare me public.profiles; o public.delivery_orders;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into o from public.delivery_orders where id = p_id for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'This order was cancelled.'; end if;
  if o.delivered_at is not null then return o; end if;
  perform public.delivery_stock(o, 1, 'Delivery ' || o.reference || ' (' || o.customer_name || ')');
  update public.delivery_orders set delivered_at = now(), delivered_by = me.id, delivered_by_name = me.full_name,
    status = case when paid_at is not null then 'paid' else 'delivered' end
  where id = p_id returning * into o;
  return o;
end $$;
grant execute on function public.deliver_order(uuid) to authenticated;

/** Records the payment as an income transaction (so it shows in the books, cash-up and workbook). Stock already left on delivery. */
create or replace function public.pay_delivery(p_id uuid, p_payment_method_id uuid, p_client_key uuid)
returns public.delivery_orders language plpgsql security definer set search_path = public as $$
declare me public.profiles; o public.delivery_orders; pm public.payment_methods; cat public.categories; t public.transactions; v_desc text;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into o from public.delivery_orders where id = p_id for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'This order was cancelled.'; end if;
  if o.paid_at is not null then return o; end if;
  select * into pm from public.payment_methods where id = p_payment_method_id and active;
  if pm.id is null then raise exception 'Choose how the customer paid.'; end if;
  select c.* into cat from jsonb_array_elements(o.items) l join public.categories c on c.id = (l->>'category_id')::uuid
    order by (l->>'total')::numeric desc limit 1;
  if cat.id is null then select * into cat from public.categories where type = 'Income' and active order by sort_order limit 1; end if;
  select string_agg((l->>'qty') || ' x ' || (l->>'name'), ', ') into v_desc from jsonb_array_elements(o.items) l;
  perform set_config('app.skip_stock', 'on', true);
  insert into public.transactions(reference, client_key, employee_id, employee_code, employee_name, business_id, business_name, type, category_id, category_name,
    description, payment_method_id, payment_method_name, amount, txn_date, device_recorded_at, status, flags, items, customer_name, customer_id)
  values ('TXN-' || to_char(now() at time zone 'Africa/Accra', 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'),
    coalesce(p_client_key, gen_random_uuid()), me.id, me.employee_code, me.full_name, o.business_id, o.business_name, 'Income', cat.id, cat.name,
    left('Delivery ' || o.reference || ': ' || v_desc, 200), pm.id, pm.name, o.amount, (now() at time zone 'Africa/Accra')::date, now(),
    'submitted', '{}', o.items, o.customer_name, o.customer_id)
  returning * into t;
  perform set_config('app.skip_stock', '', true);
  update public.delivery_orders set paid_at = now(), paid_by_name = me.full_name, transaction_id = t.id,
    status = case when delivered_at is not null then 'paid' else status end
  where id = p_id returning * into o;
  return o;
end $$;
grant execute on function public.pay_delivery(uuid, uuid, uuid) to authenticated;

create or replace function public.cancel_delivery(p_id uuid, p_reason text) returns public.delivery_orders language plpgsql security definer set search_path = public as $$
declare me public.profiles; o public.delivery_orders;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why the order is cancelled.'; end if;
  select * into o from public.delivery_orders where id = p_id for update;
  if o.id is null then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then return o; end if;
  if (o.delivered_at is not null or o.paid_at is not null) and not public.is_owner() then
    raise exception 'Only the CEO can cancel an order that has been delivered or paid.' using errcode = '42501';
  end if;
  if o.delivered_at is not null then perform public.delivery_stock(o, -1, 'Delivery cancelled: ' || o.reference); end if;
  if o.transaction_id is not null then
    update public.transactions set status = 'voided', review_note = 'Delivery ' || o.reference || ' cancelled: ' || trim(p_reason), reviewed_by = me.id, reviewed_at = now()
    where id = o.transaction_id;
  end if;
  update public.delivery_orders set status = 'cancelled', cancelled_at = now(), cancel_reason = trim(p_reason) where id = p_id returning * into o;
  if not public.is_owner() then
    perform public.notify_owners('delivery', 'Delivery order cancelled', format('%s cancelled %s for %s: %s', me.full_name, o.reference, o.customer_name, trim(p_reason)), '/owner/deliveries');
  end if;
  return o;
end $$;
grant execute on function public.cancel_delivery(uuid, text) to authenticated;

-- Sales from deliveries must not take stock off a second time (it already left when delivered).
create or replace function public.sync_txn_stock()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare r record; it public.stock_items; lvl numeric; v_after numeric; v_note text;
begin
  if current_setting('app.skip_stock', true) = 'on' then return null; end if;
  if exists (select 1 from public.delivery_orders d where d.transaction_id = new.id) then return null; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  if tg_op = 'UPDATE' and not (new.status = 'voided' or old.status = 'voided') then return null; end if;
  if new.status = 'voided' then
    v_note := 'Sale cancelled: ' || new.reference;
    for r in select item_id, sum(qty) as taken from public.stock_movements where transaction_id = new.id group by item_id having sum(qty) <> 0 loop
      select * into it from public.stock_items where id = r.item_id for update;
      lvl := public.stock_level(it.id); v_after := lvl - r.taken;
      insert into public.stock_movements(item_id, kind, qty, unit_cost, level_after, note, moved_on, created_by, created_by_name, transaction_id)
      values (it.id, 'sold', -r.taken, it.unit_cost, v_after, v_note, (now() at time zone 'Africa/Accra')::date, new.employee_id, new.employee_name, new.id);
    end loop;
    return null;
  end if;
  if new.items is null or jsonb_typeof(new.items) <> 'array' then return null; end if;
  v_note := case when tg_op = 'UPDATE' then 'Sale restored: ' else 'Sale ' end || new.reference;
  for r in
    select pi.stock_item_id as item_id, sum((l->>'qty')::numeric * pi.stock_qty) as q
    from jsonb_array_elements(new.items) l
    join public.price_items pi on pi.id = (l->>'id')::uuid
    where pi.stock_item_id is not null and coalesce(pi.stock_qty, 0) > 0
    group by pi.stock_item_id
  loop
    continue when coalesce(r.q, 0) <= 0;
    select * into it from public.stock_items where id = r.item_id for update;
    lvl := public.stock_level(it.id); v_after := lvl - r.q;
    insert into public.stock_movements(item_id, kind, qty, unit_cost, level_after, note, moved_on, created_by, created_by_name, transaction_id)
    values (it.id, 'sold', -r.q, it.unit_cost, v_after, v_note, coalesce(new.txn_date, (now() at time zone 'Africa/Accra')::date), new.employee_id, new.employee_name, new.id);
    if it.reorder_level > 0 and v_after <= it.reorder_level and lvl > it.reorder_level then
      perform public.notify_owners('low_stock', 'Low stock: ' || it.name,
        format('%s is down to %s %s (reorder level %s).', it.name, v_after, it.unit, it.reorder_level), '/owner/stock');
    end if;
    if v_after < 0 and lvl >= 0 then
      perform public.notify_owners('low_stock', 'Stock below zero: ' || it.name,
        format('Sales took %s below zero (%s %s). Record the stock received, or do a stock count.', it.name, v_after, it.unit), '/owner/stock');
    end if;
  end loop;
  return null;
end $function$;

/** CEO: each customer's visits, spending and what they owe (open debts + delivered orders not yet paid). */
create or replace function public.customer_summary()
returns table(customer_id uuid, purchases bigint, spent numeric, last_purchase date, first_purchase date, owed numeric, orders bigint)
language sql stable security definer set search_path = public as $$
  select c.id,
    (select count(*) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select coalesce(sum(amount), 0) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select max(txn_date) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select min(txn_date) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select coalesce(sum(amount - paid), 0) from public.debts d where d.customer_id = c.id and d.direction = 'owed_to_us' and d.status = 'open')
      + (select coalesce(sum(amount), 0) from public.delivery_orders o where o.customer_id = c.id and o.status = 'delivered'),
    (select count(*) from public.delivery_orders o where o.customer_id = c.id and o.status <> 'cancelled')
  from public.customers c where public.is_owner();
$$;
grant execute on function public.customer_summary() to authenticated;

-- ───────────────────────── 3. MoMo check at cash-up ─────────────────────────
alter table public.cash_ups add column if not exists momo_lines jsonb;
alter table public.cash_ups add column if not exists momo_recorded_in numeric(12,2);
alter table public.cash_ups add column if not exists momo_statement_in numeric(12,2);
alter table public.cash_ups add column if not exists momo_check jsonb;
alter table public.cash_ups add column if not exists momo_status text;

/** Cash-up with the MoMo statement: staff may list each payment received from their MoMo statement.
    Each line is matched to a Mobile Money sale recorded that day for that shop (same amount). Anything left over is flagged. */
create or replace function public.submit_cash_up_v2(p_business_id uuid, p_date date, p_cash numeric, p_momo numeric, p_note text default null, p_momo_lines jsonb default null)
returns public.cash_ups language plpgsql security definer set search_path = public as $$
declare me public.profiles; b public.businesses; e record; c public.cash_ups; diff numeric; st text;
        v_lines jsonb := null; v_stmt numeric; v_rec numeric; v_left jsonb := '[]'; v_unrec jsonb := '[]'; ln jsonb; t record;
        used uuid[] := '{}'; hit uuid; m_status text; m_gap numeric; v_title text; v_extra text := '';
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into b from public.businesses where id = p_business_id and active;
  if b.id is null then raise exception 'Choose the shop you are cashing up.'; end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Accra')::date then raise exception 'The date cannot be in the future.'; end if;
  if me.role <> 'owner' and p_date < (now() at time zone 'Africa/Accra')::date - 1 then
    raise exception 'Staff can only cash up today or yesterday. Ask the CEO for older days.';
  end if;
  if coalesce(p_cash, -1) < 0 or coalesce(p_momo, -1) < 0 then raise exception 'Enter the cash and Mobile Money you counted (0 if none).'; end if;
  if exists (select 1 from public.cash_ups where business_id = b.id and cashup_date = p_date) then
    raise exception '% has already been cashed up for this day. Ask the CEO if it needs to be redone.', b.name;
  end if;
  -- clean statement lines: [{amount, who}]
  if p_momo_lines is not null and jsonb_typeof(p_momo_lines) = 'array' and jsonb_array_length(p_momo_lines) > 0 then
    v_lines := '[]';
    for ln in select * from jsonb_array_elements(p_momo_lines) loop
      if coalesce((ln->>'amount')::numeric, 0) <= 0 then raise exception 'Each MoMo payment must be more than zero.'; end if;
      v_lines := v_lines || jsonb_build_object('amount', round((ln->>'amount')::numeric, 2), 'who', nullif(left(trim(coalesce(ln->>'who', '')), 60), ''));
    end loop;
  end if;
  select * into e from public.cash_up_expected(b.id, p_date);
  diff := round((p_cash + p_momo) - (e.cash + e.momo), 2);
  st := case when abs(diff) < 1 then 'balanced' when diff < 0 then 'short' else 'over' end;

  -- MoMo check: money received on MoMo (statement) against MoMo sales recorded in the app.
  select coalesce(sum(amount), 0) into v_rec from public.transactions
    where business_id = b.id and txn_date = p_date and status <> 'voided' and type = 'Income' and payment_method_name = 'Mobile Money';
  if v_lines is not null then
    v_stmt := (select sum((x->>'amount')::numeric) from jsonb_array_elements(v_lines) x);
    for ln in select * from jsonb_array_elements(v_lines) loop
      select id into hit from public.transactions
        where business_id = b.id and txn_date = p_date and status <> 'voided' and type = 'Income' and payment_method_name = 'Mobile Money'
          and amount = (ln->>'amount')::numeric and not (id = any(used))
        order by device_recorded_at limit 1;
      if hit is null then v_unrec := v_unrec || ln; else used := used || hit; end if;
    end loop;
    for t in select reference, amount, coalesce(customer_name, description) as who from public.transactions
        where business_id = b.id and txn_date = p_date and status <> 'voided' and type = 'Income' and payment_method_name = 'Mobile Money'
          and not (id = any(used)) order by device_recorded_at loop
      v_left := v_left || jsonb_build_object('reference', t.reference, 'amount', t.amount, 'who', t.who);
    end loop;
  else
    -- no itemised statement: compare the MoMo total they entered with the recorded MoMo (net of MoMo expenses, as before)
    v_stmt := round(p_momo, 2);
    v_rec := e.momo;
  end if;
  m_gap := round(v_stmt - v_rec, 2);
  m_status := case
    when jsonb_array_length(v_unrec) > 0 and jsonb_array_length(v_left) > 0 then 'mismatch'
    when jsonb_array_length(v_unrec) > 0 or m_gap >= 1 then 'unrecorded'
    when jsonb_array_length(v_left) > 0 or m_gap <= -1 then 'missing'
    else 'match' end;
  if v_stmt = 0 and v_rec = 0 then m_status := null; end if;

  insert into public.cash_ups(business_id, business_name, cashup_date, counted_cash, counted_momo, expected_cash, expected_momo, difference, status, note,
    submitted_by, submitted_by_name, momo_lines, momo_recorded_in, momo_statement_in, momo_check, momo_status)
  values (b.id, b.name, p_date, round(p_cash, 2), round(p_momo, 2), e.cash, e.momo, diff, st, nullif(trim(p_note), ''), me.id, me.full_name,
    v_lines, v_rec, v_stmt, jsonb_build_object('gap', m_gap, 'not_recorded', v_unrec, 'not_on_statement', v_left, 'itemised', v_lines is not null), m_status)
  returning * into c;

  if m_status in ('unrecorded', 'missing', 'mismatch') then
    v_extra := format(' MoMo check: statement GH₵%s, app GH₵%s.', to_char(v_stmt, 'FM999,999,990.00'), to_char(v_rec, 'FM999,999,990.00'))
      || case when jsonb_array_length(v_unrec) > 0 then format(' %s MoMo payment(s) not recorded as sales.', jsonb_array_length(v_unrec)) else '' end
      || case when jsonb_array_length(v_left) > 0 then format(' %s MoMo sale(s) not on the statement.', jsonb_array_length(v_left)) else '' end;
  end if;
  v_title := case st when 'balanced' then 'Cash-up balanced: ' when 'short' then 'Cash-up SHORT: ' else 'Cash-up over: ' end || b.name
    || case when m_status in ('unrecorded', 'missing', 'mismatch') then ' · MoMo gap' else '' end;
  perform public.notify_owners('cash_up', v_title,
    format('%s cashed up %s for %s. Counted GH₵%s, books say GH₵%s%s.', me.full_name, b.name, to_char(p_date, 'DD Mon'),
      to_char(p_cash + p_momo, 'FM999,999,990.00'), to_char(e.cash + e.momo, 'FM999,999,990.00'),
      case when st = 'balanced' then '' else format(' (%s GH₵%s)', st, to_char(abs(diff), 'FM999,999,990.00')) end) || v_extra, '/owner/cash-ups');
  return c;
end $$;
grant execute on function public.submit_cash_up_v2(uuid, date, numeric, numeric, text, jsonb) to authenticated;

-- ───────────────────────── 4. Activity log additions ─────────────────────────
drop trigger if exists trg_audit_price_items on public.price_items;
create trigger trg_audit_price_items after insert or update or delete on public.price_items for each row execute function public.audit_trigger();
drop trigger if exists trg_audit_expense_requests on public.expense_requests;
create trigger trg_audit_expense_requests after insert or update or delete on public.expense_requests for each row execute function public.audit_trigger();
drop trigger if exists trg_audit_customers on public.customers;
create trigger trg_audit_customers after insert or update or delete on public.customers for each row execute function public.audit_trigger();
drop trigger if exists trg_audit_deliveries on public.delivery_orders;
create trigger trg_audit_deliveries after insert or update or delete on public.delivery_orders for each row execute function public.audit_trigger();

-- Passwords: every password change is written to the log by the database itself (the password is never stored in the log).
-- The app says beforehand who is changing it (the CEO resetting, or the person themself), so the log can name them.
create table if not exists public.password_intents (
  user_id uuid not null, actor uuid not null, kind text not null, at timestamptz not null default now()
);
alter table public.password_intents enable row level security;

create or replace function public.note_password_change(p_user uuid default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_user is not null and p_user <> auth.uid() and not public.is_owner() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from public.password_intents where at < now() - interval '1 hour';
  insert into public.password_intents(user_id, actor, kind) values (coalesce(p_user, auth.uid()), auth.uid(), case when p_user is null or p_user = auth.uid() then 'self' else 'reset' end);
end $$;
grant execute on function public.note_password_change(uuid) to authenticated;

create or replace function public.audit_password_change() returns trigger language plpgsql security definer set search_path = public as $$
declare i public.password_intents; p public.profiles;
begin
  begin
    select * into i from public.password_intents where user_id = new.id and at > now() - interval '3 minutes' order by at desc limit 1;
    if i.user_id is not null then delete from public.password_intents where user_id = new.id; end if;
    select * into p from public.profiles where id = new.id;
    insert into public.audit_log(table_name, row_id, action, actor, old_data, new_data)
    values ('passwords', new.id::text, case i.kind when 'reset' then 'RESET' when 'self' then 'CHANGED' else 'CHANGED_OTHER' end, i.actor, null,
      jsonb_build_object('full_name', coalesce(p.full_name, new.email), 'employee_code', p.employee_code));
  exception when others then null;  -- never block a password change because of the log
  end;
  return new;
end $$;
grant execute on function public.audit_password_change() to supabase_auth_admin;
drop trigger if exists trg_audit_password on auth.users;
create trigger trg_audit_password after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password) execute function public.audit_password_change();

-- ───────────────────────── 5. Morning team note (6:30 am, Mon–Sat) ─────────────────────────
/** Builds today's note: who is on approved leave and each shop's sales target for today
    (what is left of the month's target ÷ working days left, Mon–Sat). p_send = false only returns the text. */
create or replace function public.morning_team_note(p_send boolean default true) returns text language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Africa/Accra')::date; m date := date_trunc('month', today)::date;
        days_left int; leave_txt text; tgt_txt text; del_txt text; body text; title text; r record; n int := 0;
begin
  if auth.uid() is not null and not public.is_owner() then raise exception 'Only the CEO can preview the morning note.' using errcode = '42501'; end if;
  select count(*) into days_left from generate_series(today, (m + interval '1 month - 1 day')::date, interval '1 day') d where extract(isodow from d) < 7;
  days_left := greatest(days_left, 1);
  select string_agg(l.employee_name || case when l.to_date > today then ' (back ' || to_char(
      (select min(d)::date from generate_series(l.to_date + 1, l.to_date + 7, interval '1 day') d where extract(isodow from d) < 7), 'Dy DD Mon') || ')' else '' end, ', ' order by l.employee_name)
    into leave_txt
    from public.leave_requests l join public.profiles p on p.id = l.employee_id and p.active
    where l.status = 'approved' and today between l.from_date and l.to_date;
  select string_agg(format('%s GH₵%s', b.name, to_char(ceil(greatest(st.target - coalesce(s.sold, 0), 0) / days_left), 'FM999,999,990')), ', ' order by b.sort_order, b.name)
    into tgt_txt
    from public.sales_targets st join public.businesses b on b.id = st.business_id and b.active
    left join lateral (select sum(amount) sold from public.transactions t where t.business_id = b.id and t.type = 'Income' and t.status <> 'voided'
                       and t.txn_date >= m and t.txn_date < today) s on true
    where st.month = m and st.target > 0;
  select string_agg(customer_name || ' (' || (select string_agg((l->>'qty') || ' ' || (l->>'name'), ', ') from jsonb_array_elements(items) l) || ')', '; ')
    into del_txt from public.delivery_orders where status = 'pending' and coalesce(deliver_on, today) <= today;
  title := 'Good morning! ' || to_char(today, 'FMDay DD Mon');
  body := coalesce('On leave today: ' || leave_txt || '.', 'Nobody is on leave today.')
    || coalesce(' Today''s sales target: ' || tgt_txt || '.', ' No sales targets set for this month.')
    || coalesce(' Deliveries to make: ' || del_txt || '.', '')
    || ' Have a great day.';
  if p_send then
    for r in select id, role from public.profiles where active loop
      perform public.notify(r.id, 'morning_note', title, body, case when r.role = 'owner' then '/owner' else '/' end); n := n + 1;
    end loop;
  end if;
  return title || E'\n' || body;
end $$;
revoke execute on function public.morning_team_note(boolean) from public, anon;
grant execute on function public.morning_team_note(boolean) to authenticated;

select cron.unschedule('morning-note') where exists (select 1 from cron.job where jobname = 'morning-note');
select cron.schedule('morning-note', '30 6 * * 1-6', 'select public.morning_team_note(true)');  -- Ghana is on UTC all year
