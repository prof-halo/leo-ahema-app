-- Lets every signed-in, active employee see the shared stock history (all staff + CEO entries),
-- without purchase costs. Read-only; recording still goes through record_stock.
create or replace function public.stock_history(p_limit int default 150)
returns table (id uuid, moved_on date, item_name text, unit text, business_name text, kind text, qty numeric,
               level_after numeric, created_by_name text, note text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.active) then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  return query
    select m.id, m.moved_on, i.name, i.unit, b.name, m.kind, m.qty, m.level_after, m.created_by_name, m.note, m.created_at
    from public.stock_movements m join public.stock_items i on i.id = m.item_id join public.businesses b on b.id = i.business_id
    order by m.created_at desc limit least(greatest(coalesce(p_limit, 150), 1), 500);
end $$;
revoke all on function public.stock_history(int) from public, anon;
grant execute on function public.stock_history(int) to authenticated;
