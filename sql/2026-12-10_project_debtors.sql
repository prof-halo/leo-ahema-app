-- 2026-12-10: list of project-work customers who still owe, for the Record income screen (staff and CEO). Applied live.
create or replace function public.project_debtors()
returns table(customer_id uuid, name text, phone text, project_id uuid, project_code text, topic text, amount_charged numeric, paid numeric, remaining numeric, employee_name text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.phone, ps.id, ps.project_code, ps.topic, ps.amount_charged, ps.paid, ps.remaining, ps.employee_name
  from public.project_contracts pc join public.project_status ps on ps.id = pc.id join public.customers c on c.id = pc.customer_id
  where ps.remaining > 0 and public.is_active_user()
  order by c.name;
$$;
grant execute on function public.project_debtors() to authenticated;
