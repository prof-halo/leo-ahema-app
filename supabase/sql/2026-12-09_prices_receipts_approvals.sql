-- Price list, receipt details on transactions, and CEO approval for large staff expenses.

-- 1) Price list ------------------------------------------------------------------------------
create table if not exists public.price_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  category_id uuid not null references public.categories(id),
  name text not null check (length(trim(name)) > 0),
  unit text not null default 'each',
  price numeric(12,2) not null check (price > 0),
  active boolean not null default true,
  sort_order int not null default 10,
  created_at timestamptz not null default now()
);
alter table public.price_items enable row level security;
drop policy if exists price_items_read on public.price_items;
create policy price_items_read on public.price_items for select to authenticated using (true);
drop policy if exists price_items_owner on public.price_items;
create policy price_items_owner on public.price_items for all to authenticated using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.price_items to authenticated;

-- 2) Receipt details kept with each transaction -----------------------------------------------
alter table public.transactions add column if not exists items jsonb;
alter table public.transactions add column if not exists customer_name text;

-- 3) Large-expense approval requests ---------------------------------------------------------
create table if not exists public.expense_requests (
  id uuid primary key default gen_random_uuid(),
  client_key uuid not null unique,
  employee_id uuid not null references public.profiles(id),
  employee_code text, employee_name text,
  business_id uuid not null, business_name text not null,
  category_id uuid not null, category_name text not null,
  description text, payment_method_id uuid not null, payment_method_name text not null,
  amount numeric(12,2) not null check (amount > 0),
  device_recorded_at timestamptz not null, latitude double precision, longitude double precision, gps_accuracy_m double precision,
  flags text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  review_note text, reviewed_at timestamptz, reviewed_by uuid, transaction_id uuid,
  created_at timestamptz not null default now()
);
alter table public.expense_requests enable row level security;
drop policy if exists expense_requests_read on public.expense_requests;
create policy expense_requests_read on public.expense_requests for select to authenticated using (public.is_owner() or employee_id = auth.uid());
grant select on public.expense_requests to authenticated;

create or replace function public.set_expense_approval_threshold(p_amount numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the CEO can change this' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then delete from public.app_settings where key = 'expense_approval_threshold';
  else insert into public.app_settings(key, value, updated_at) values ('expense_approval_threshold', to_jsonb(round(p_amount, 2)), now())
       on conflict (key) do update set value = excluded.value, updated_at = now(); end if;
end $$;
revoke all on function public.set_expense_approval_threshold(numeric) from public, anon;
grant execute on function public.set_expense_approval_threshold(numeric) to authenticated;

-- 4) submit_transaction: optional price-list items + customer name; large staff expenses wait for approval.
drop function if exists public.submit_transaction(uuid, uuid, txn_type, uuid, text, uuid, numeric, timestamptz, double precision, double precision, double precision);
create or replace function public.submit_transaction(
  p_client_key uuid, p_business_id uuid, p_type txn_type, p_category_id uuid, p_description text, p_payment_method_id uuid, p_amount numeric,
  p_device_recorded_at timestamptz default null, p_latitude double precision default null, p_longitude double precision default null,
  p_gps_accuracy_m double precision default null, p_items jsonb default null, p_customer_name text default null)
returns public.transactions
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles; b public.businesses; c public.categories; pm public.payment_methods;
  existing public.transactions; result public.transactions; req public.expense_requests;
  v_flags text[] := '{}'; v_device timestamptz; v_tz text := 'Africa/Accra';
  v_items jsonb := null; v_sum numeric := 0; v_line jsonb; pi public.price_items; v_qty numeric; v_limit numeric;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or not me.active then raise exception 'Your account is not active.' using errcode = '42501'; end if;

  select * into existing from public.transactions where client_key = p_client_key;
  if existing.id is not null then
    if existing.employee_id is distinct from me.id then raise exception 'Duplicate key.' using errcode = '23505'; end if;
    return existing;
  end if;
  select * into req from public.expense_requests where client_key = p_client_key;
  if req.id is not null then
    if req.employee_id is distinct from me.id then raise exception 'Duplicate key.' using errcode = '23505'; end if;
    result.id := req.id; result.reference := 'REQ-' || upper(left(req.id::text, 8)); result.client_key := req.client_key;
    result.business_name := req.business_name; result.type := 'Expense'; result.category_name := req.category_name; result.amount := req.amount;
    result.status := 'pending_approval'; result.employee_id := me.id;
    return result;
  end if;

  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be greater than zero.' using errcode = '22023'; end if;
  select * into b from public.businesses where id = p_business_id and active;
  if b.id is null then raise exception 'Please choose a business.' using errcode = '22023'; end if;
  select * into c from public.categories where id = p_category_id and active;
  if c.id is null then raise exception 'Please choose a category.' using errcode = '22023'; end if;
  if c.type <> p_type then raise exception '% is not a % category.', c.name, p_type using errcode = '22023'; end if;
  select * into pm from public.payment_methods where id = p_payment_method_id and active;
  if pm.id is null then raise exception 'Please choose a payment method.' using errcode = '22023'; end if;

  -- Items from the price list: prices come from the list, never from the phone.
  if p_items is not null and jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > 0 then
    v_items := '[]'::jsonb;
    for v_line in select * from jsonb_array_elements(p_items) loop
      select * into pi from public.price_items where id = (v_line->>'id')::uuid and active and business_id = b.id;
      if pi.id is null then raise exception 'A price-list item is no longer available. Reload and try again.' using errcode = '22023'; end if;
      v_qty := (v_line->>'qty')::numeric;
      if v_qty is null or v_qty <= 0 then raise exception 'Quantities must be more than zero.' using errcode = '22023'; end if;
      v_sum := v_sum + round(v_qty * pi.price, 2);
      v_items := v_items || jsonb_build_object('id', pi.id, 'name', pi.name, 'unit', pi.unit, 'qty', v_qty, 'price', pi.price, 'total', round(v_qty * pi.price, 2));
    end loop;
    if abs(v_sum - round(p_amount, 2)) > 0.005 then raise exception 'The total does not match the price list (GH₵%). Reload and try again.', v_sum using errcode = '22023'; end if;
  end if;

  v_device := coalesce(p_device_recorded_at, now());
  if v_device > now() + interval '10 minutes' then v_flags := array_append(v_flags, 'device_clock_ahead'::text); v_device := now(); end if;
  if now() - v_device > interval '48 hours' then v_flags := array_append(v_flags, 'late_upload'::text); end if;
  if not public.is_clocked_in(me.id) and me.role = 'employee' then v_flags := array_append(v_flags, 'not_clocked_in'::text); end if;
  if p_latitude is null then v_flags := array_append(v_flags, 'no_location'::text); end if;

  -- Large staff expenses wait for the CEO.
  select (value #>> '{}')::numeric into v_limit from public.app_settings where key = 'expense_approval_threshold';
  if p_type = 'Expense' and me.role = 'employee' and v_limit is not null and round(p_amount, 2) > v_limit then
    insert into public.expense_requests(client_key, employee_id, employee_code, employee_name, business_id, business_name, category_id, category_name,
      description, payment_method_id, payment_method_name, amount, device_recorded_at, latitude, longitude, gps_accuracy_m, flags)
    values (p_client_key, me.id, me.employee_code, me.full_name, b.id, b.name, c.id, c.name, nullif(trim(p_description), ''), pm.id, pm.name,
      round(p_amount, 2), v_device, p_latitude, p_longitude, p_gps_accuracy_m, v_flags)
    returning * into req;
    perform public.notify_owners('expense_approval', 'Expense waiting for your OK',
      format('%s wants to record GH₵%s for %s at %s%s.', me.full_name, to_char(req.amount, 'FM999,999,990.00'), c.name, b.name,
             coalesce(': ' || nullif(trim(p_description), ''), '')), '/owner/approvals');
    result.id := req.id; result.reference := 'REQ-' || upper(left(req.id::text, 8)); result.client_key := req.client_key;
    result.business_name := b.name; result.type := 'Expense'; result.category_name := c.name; result.amount := req.amount;
    result.status := 'pending_approval'; result.employee_id := me.id;
    return result;
  end if;

  insert into public.transactions(
    reference, client_key, employee_id, employee_code, employee_name,
    business_id, business_name, type, category_id, category_name, description,
    payment_method_id, payment_method_name, amount, txn_date, device_recorded_at,
    latitude, longitude, gps_accuracy_m, status, flags, items, customer_name)
  values (
    'TXN-' || to_char(now() at time zone v_tz, 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'),
    p_client_key, me.id, me.employee_code, me.full_name,
    b.id, b.name, p_type, c.id, c.name, nullif(trim(p_description), ''),
    pm.id, pm.name, round(p_amount, 2), (v_device at time zone v_tz)::date, v_device,
    p_latitude, p_longitude, p_gps_accuracy_m,
    case when 'not_clocked_in' = any(v_flags) or 'device_clock_ahead' = any(v_flags) or 'late_upload' = any(v_flags) then 'flagged' else 'submitted' end,
    v_flags, v_items, nullif(trim(p_customer_name), ''))
  returning * into result;
  return result;
end $$;
revoke all on function public.submit_transaction(uuid, uuid, txn_type, uuid, text, uuid, numeric, timestamptz, double precision, double precision, double precision, jsonb, text) from public, anon;
grant execute on function public.submit_transaction(uuid, uuid, txn_type, uuid, text, uuid, numeric, timestamptz, double precision, double precision, double precision, jsonb, text) to authenticated;

-- 5) CEO approves or declines. Approval creates the real transaction (original time, place and staff member).
create or replace function public.review_expense(p_id uuid, p_approve boolean, p_note text default null) returns public.expense_requests
language plpgsql security definer set search_path = public as $$
declare r public.expense_requests; t public.transactions; v_tz text := 'Africa/Accra';
begin
  if not public.is_owner() then raise exception 'Only the CEO can approve expenses' using errcode = '42501'; end if;
  select * into r from public.expense_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found' using errcode = '22023'; end if;
  if r.status <> 'pending' then raise exception 'This request was already %.', r.status using errcode = '22023'; end if;
  if p_approve then
    insert into public.transactions(reference, client_key, employee_id, employee_code, employee_name, business_id, business_name, type,
      category_id, category_name, description, payment_method_id, payment_method_name, amount, txn_date, device_recorded_at,
      latitude, longitude, gps_accuracy_m, status, flags, review_note)
    values ('TXN-' || to_char(now() at time zone v_tz, 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'),
      r.client_key, r.employee_id, r.employee_code, r.employee_name, r.business_id, r.business_name, 'Expense',
      r.category_id, r.category_name, r.description, r.payment_method_id, r.payment_method_name, r.amount,
      (r.device_recorded_at at time zone v_tz)::date, r.device_recorded_at, r.latitude, r.longitude, r.gps_accuracy_m,
      case when 'not_clocked_in' = any(r.flags) or 'device_clock_ahead' = any(r.flags) or 'late_upload' = any(r.flags) then 'flagged' else 'submitted' end,
      r.flags, 'Approved by the CEO' || coalesce(': ' || nullif(trim(p_note), ''), ''))
    returning * into t;
  end if;
  update public.expense_requests set status = case when p_approve then 'approved' else 'rejected' end, review_note = nullif(trim(p_note), ''),
    reviewed_at = now(), reviewed_by = auth.uid(), transaction_id = t.id where id = r.id returning * into r;
  perform public.notify(r.employee_id, 'expense_review',
    case when p_approve then 'Expense approved' else 'Expense not approved' end,
    format('GH₵%s for %s at %s%s', to_char(r.amount, 'FM999,999,990.00'), r.category_name, r.business_name,
      case when p_approve then ' is now recorded (' || t.reference || ').' else ' was not approved.' end || coalesce(' Note: ' || r.review_note, '')),
    '/my-transactions');
  return r;
end $$;
revoke all on function public.review_expense(uuid, boolean, text) from public, anon;
grant execute on function public.review_expense(uuid, boolean, text) to authenticated;
notify pgrst, 'reload schema';
-- CEO chose GH₵200 (9 Dec 2026). Change it on the Expense approvals page.
insert into public.app_settings(key, value, updated_at) values ('expense_approval_threshold', to_jsonb(200), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
