-- 2026-12-11: Staff can see who owes the business (debtors), how much is still outstanding,
-- and the staff member who recorded the debt. Read-only list for every active user.
-- Left out on purpose: creditors (what we owe), shareholder loans, CEO notes, costs.
-- Safe to run more than once.

create or replace function public.debtors_list()
returns table(source text, item_id uuid, customer_id uuid, party text, phone text, description text, business_name text,
              amount numeric, paid numeric, outstanding numeric, since date, due_date date, recorded_by text)
language sql stable security definer set search_path = public as $$
  -- Debts entered on Debtors & creditors, and balances left on part-paid sales
  select 'debt', d.id, d.customer_id, d.party, coalesce(d.phone, c.phone), d.description, b.name,
         d.amount, d.paid, d.amount - d.paid, d.start_date, d.due_date,
         coalesce(case when p.role = 'owner' then 'CEO' else p.full_name end, t.employee_name)
    from public.debts d
    left join public.customers c on c.id = d.customer_id
    left join public.businesses b on b.id = d.business_id
    left join public.profiles p on p.id = d.created_by
    left join public.transactions t on t.id = d.source_txn_id
    where d.direction = 'owed_to_us' and d.status = 'open' and d.amount - d.paid > 0.004 and public.is_active_user()
  union all
  -- Project work not yet fully paid (recorded under the staff member responsible)
  select 'project', ps.id, pc.customer_id, coalesce(c.name, ps.student_name), c.phone,
         'Project work ' || ps.project_code || coalesce(': ' || left(ps.topic, 80), ''), 'LeoPrints',
         ps.amount_charged, ps.paid, ps.remaining, ps.date_agreed, null::date, ps.employee_name
    from public.project_status ps join public.project_contracts pc on pc.id = ps.id
    left join public.customers c on c.id = pc.customer_id
    where ps.remaining > 0 and public.is_active_user()
  union all
  -- Water delivered but not yet paid (recorded by whoever delivered it)
  select 'delivery', o.id, o.customer_id, o.customer_name, o.phone, 'Delivery ' || o.reference || ' (delivered, not paid)', o.business_name,
         o.amount, 0, o.amount, (o.delivered_at at time zone 'Africa/Accra')::date, null::date, coalesce(o.delivered_by_name, o.created_by_name)
    from public.delivery_orders o
    where o.status = 'delivered' and public.is_active_user();
$$;
revoke all on function public.debtors_list() from public, anon;
grant execute on function public.debtors_list() to authenticated;

-- CEO's Debtors page: the name of whoever recorded each debt.
create or replace function public.debt_recorders()
returns table(debt_id uuid, recorded_by text)
language sql stable security definer set search_path = public as $$
  select d.id, coalesce(case when p.role = 'owner' then 'CEO' else p.full_name end, t.employee_name)
    from public.debts d left join public.profiles p on p.id = d.created_by left join public.transactions t on t.id = d.source_txn_id
    where public.is_owner();
$$;
revoke all on function public.debt_recorders() from public, anon;
grant execute on function public.debt_recorders() to authenticated;
