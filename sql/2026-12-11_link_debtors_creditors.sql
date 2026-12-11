-- 2026-12-11: Record income / expense can settle what someone owes us (or what we owe them).
-- 1) Every "owed to us" debt is tied to a customer record, so it shows in their balance and on the income screen.
create or replace function public.debt_make_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if new.direction = 'owed_to_us' and new.customer_id is null and coalesce(trim(new.party), '') <> '' then
    if coalesce(public.phone_key(new.phone), '') <> '' then
      select id into c from public.customers where public.phone_key(phone) = public.phone_key(new.phone) limit 1;
    end if;
    if c is null then
      select id into c from public.customers where lower(trim(name)) = lower(trim(new.party)) order by created_at limit 1;
    end if;
    if c is null then
      insert into public.customers(name, phone, kind, business_id, note, created_by_name)
      values (trim(new.party), nullif(trim(new.phone), ''), 'individual', new.business_id, 'From Debtors & creditors', 'From debts')
      returning id into c;
    end if;
    new.customer_id := c;
  end if;
  return new;
end $$;
drop trigger if exists trg_debt_customer on public.debts;
create trigger trg_debt_customer before insert or update of party, phone, direction on public.debts
  for each row execute function public.debt_make_customer();
update public.debts set party = party where direction = 'owed_to_us' and customer_id is null;

-- 2) Everything still open, for the Record income / expense screens.
--    owed_to_us: project work, debts, delivered-unpaid orders (+ shareholder loans for the CEO).
--    we_owe: creditors (CEO only).
create or replace function public.open_balances(p_direction text)
returns table(source text, item_id uuid, customer_id uuid, party text, phone text, label text, business_id uuid, total numeric, paid numeric, remaining numeric)
language sql stable security definer set search_path = public as $$
  select 'project', ps.id, pc.customer_id, coalesce(c.name, ps.student_name), c.phone, 'Project work ' || ps.project_code,
         (select id from public.businesses where name = 'LeoPrints'), ps.amount_charged, ps.paid, ps.remaining
    from public.project_status ps join public.project_contracts pc on pc.id = ps.id left join public.customers c on c.id = pc.customer_id
    where p_direction = 'owed_to_us' and ps.remaining > 0 and pc.customer_id is not null and public.is_active_user()
  union all
  select 'debt', d.id, d.customer_id, d.party, coalesce(d.phone, c.phone), 'Debt' || coalesce(': ' || d.description, ''), d.business_id, d.amount, d.paid, d.amount - d.paid
    from public.debts d left join public.customers c on c.id = d.customer_id
    where d.status = 'open' and d.direction = p_direction
      and ((p_direction = 'owed_to_us' and d.customer_id is not null and public.is_active_user()) or (p_direction = 'we_owe' and public.is_owner()))
  union all
  select 'delivery', o.id, o.customer_id, o.customer_name, o.phone, 'Delivery ' || o.reference || ' (delivered, not paid)', o.business_id, o.amount, 0, o.amount
    from public.delivery_orders o
    where p_direction = 'owed_to_us' and o.status = 'delivered' and o.customer_id is not null and public.is_active_user()
  union all
  select 'owner_loan', bo.id, null, bo.full_name, bo.phone, 'Shareholder loan', bo.business_id, l.lent, l.repaid, l.lent - l.repaid
    from public.business_owners bo
    join lateral (select coalesce(sum(amount) filter (where kind = 'loan'), 0) lent, coalesce(sum(amount) filter (where kind = 'loan_repayment'), 0) repaid
                  from public.owner_drawings d where d.owner_id = bo.id) l on true
    where p_direction = 'owed_to_us' and l.lent - l.repaid > 0.004 and public.is_owner();
$$;
grant execute on function public.open_balances(text) to authenticated;
