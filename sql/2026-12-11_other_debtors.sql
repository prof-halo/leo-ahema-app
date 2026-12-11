-- 2026-12-11: Debtors page also shows money owed from project work, delivered-but-unpaid orders and loans to shareholders. Applied live.
create or replace function public.other_debtors()
returns table(source text, item_id uuid, customer_id uuid, party text, phone text, description text, business_name text, amount numeric, paid numeric, outstanding numeric, since date, employee_name text)
language sql stable security definer set search_path = public as $$
  select 'project', ps.id, pc.customer_id, ps.student_name, c.phone, 'Project work ' || ps.project_code || coalesce(': ' || left(ps.topic, 80), ''), 'LeoPrints',
         ps.amount_charged, ps.paid, ps.remaining, ps.date_agreed, ps.employee_name
    from public.project_status ps join public.project_contracts pc on pc.id = ps.id left join public.customers c on c.id = pc.customer_id
    where ps.remaining > 0 and public.is_owner()
  union all
  select 'delivery', o.id, o.customer_id, o.customer_name, o.phone, 'Delivery ' || o.reference || ' (delivered, not paid)', o.business_name,
         o.amount, 0, o.amount, (o.delivered_at at time zone 'Africa/Accra')::date, o.delivered_by_name
    from public.delivery_orders o where o.status = 'delivered' and public.is_owner()
  union all
  select 'owner_loan', bo.id, null, bo.full_name, bo.phone, 'Loan to shareholder', b.name,
         l.lent, l.repaid, l.lent - l.repaid, l.first_on, null
    from public.business_owners bo join public.businesses b on b.id = bo.business_id
    join lateral (select coalesce(sum(amount) filter (where kind = 'loan'), 0) lent, coalesce(sum(amount) filter (where kind = 'loan_repayment'), 0) repaid,
                         min(paid_on) filter (where kind = 'loan') first_on
                  from public.owner_drawings d where d.owner_id = bo.id) l on true
    where l.lent - l.repaid > 0.004 and public.is_owner();
$$;
grant execute on function public.other_debtors() to authenticated;
