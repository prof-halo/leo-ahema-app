-- 2026-12-10: project-work customers who still owe go on the Customers page, with the employee responsible.
-- Balances are NOT copied: the customer is linked to the project, so recording a project payment lowers what they owe.
alter table public.customers add column if not exists employee_id uuid references public.profiles(id);
alter table public.project_contracts add column if not exists customer_id uuid references public.customers(id);

-- One customer per project that still has money outstanding (only once; re-running adds nothing).
do $$
declare p record; c uuid; biz uuid := (select id from public.businesses where name = 'LeoPrints');
begin
  for p in select pc.id, pc.project_code, pc.student_name, pc.index_number, pc.employee_id, ps.remaining
           from public.project_contracts pc join public.project_status ps on ps.id = pc.id
           where pc.customer_id is null and ps.remaining > 0 loop
    insert into public.customers(name, kind, business_id, note, employee_id, created_by_name)
    values (p.student_name, 'individual', biz, 'Project work ' || p.project_code || coalesce(', index ' || p.index_number, ''), p.employee_id, 'Imported from project work')
    returning id into c;
    update public.project_contracts set customer_id = c where id = p.id;
  end loop;
end $$;

/** Outstanding project balances per customer (CEO only). */
create or replace function public.customer_projects()
returns table(customer_id uuid, project_id uuid, project_code text, topic text, amount_charged numeric, paid numeric, remaining numeric, employee_name text)
language sql stable security definer set search_path = public as $$
  select pc.customer_id, ps.id, ps.project_code, ps.topic, ps.amount_charged, ps.paid, ps.remaining, ps.employee_name
  from public.project_contracts pc join public.project_status ps on ps.id = pc.id
  where pc.customer_id is not null and public.is_owner();
$$;
grant execute on function public.customer_projects() to authenticated;

-- "Owes" now also counts unpaid project work.
create or replace function public.customer_summary()
returns table(customer_id uuid, purchases bigint, spent numeric, last_purchase date, first_purchase date, owed numeric, orders bigint)
language sql stable security definer set search_path = public as $$
  select c.id,
    (select count(*) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select coalesce(sum(amount), 0) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select max(txn_date) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select min(txn_date) from public.transactions t where t.customer_id = c.id and t.type = 'Income' and t.status <> 'voided'),
    (select coalesce(sum(amount - paid), 0) from public.debts d where d.customer_id = c.id and d.direction = 'owed_to_us' and d.status = 'open')
      + (select coalesce(sum(amount), 0) from public.delivery_orders o where o.customer_id = c.id and o.status = 'delivered')
      + (select coalesce(sum(greatest(ps.remaining, 0)), 0) from public.project_contracts pc join public.project_status ps on ps.id = pc.id where pc.customer_id = c.id),
    (select count(*) from public.delivery_orders o where o.customer_id = c.id and o.status <> 'cancelled')
  from public.customers c where public.is_owner();
$$;
