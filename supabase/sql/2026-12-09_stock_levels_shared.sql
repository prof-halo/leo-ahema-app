-- 1) Stock levels count every movement, not only the viewer's own (the view runs with the viewer's rights,
--    and staff may only read their own movements, so their levels were too low).
-- 2) Purchase costs are CEO-only at the database level: staff can no longer read stock_items.unit_cost.
create or replace function public.stock_level(p_item uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0) from public.stock_movements where item_id = p_item
$$;
revoke all on function public.stock_level(uuid) from public, anon;
grant execute on function public.stock_level(uuid) to authenticated, service_role;

drop view if exists public.stock_levels;
create view public.stock_levels with (security_invoker = true) as
  select i.id, i.business_id, i.name, i.unit, i.reorder_level, i.active, i.sort_order, i.created_at,
         b.name as business_name, public.stock_level(i.id) as level
  from public.stock_items i join public.businesses b on b.id = i.business_id;
grant select on public.stock_levels to authenticated, service_role;

revoke select on public.stock_items from anon, authenticated;
grant select (id, business_id, name, unit, reorder_level, active, sort_order, created_at) on public.stock_items to authenticated;

create or replace function public.stock_costs() returns table (id uuid, unit_cost numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the CEO can see stock costs' using errcode = '42501'; end if;
  return query select i.id, i.unit_cost from public.stock_items i;
end $$;
revoke all on function public.stock_costs() from public, anon;
grant execute on function public.stock_costs() to authenticated;
notify pgrst, 'reload schema';
