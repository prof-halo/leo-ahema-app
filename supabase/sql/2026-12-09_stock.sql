-- Stock for Ahema Aqua and LeoPrints: items, every movement in or out, levels, low-stock alerts and cost of stock used.

create table if not exists public.stock_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name text not null,
  unit text not null default 'pcs',
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),     -- latest cost per unit, from the last purchase
  reorder_level numeric(12,2) not null default 0 check (reorder_level >= 0),
  active boolean not null default true,
  sort_order int not null default 10,
  created_at timestamptz not null default now(),
  unique (business_id, name)
);
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.stock_items(id),
  kind text not null check (kind in ('received', 'used', 'sold', 'damaged', 'count')),
  qty numeric(12,2) not null,              -- + into stock, - out of stock (a count stores the correction)
  unit_cost numeric(12,2) not null default 0,
  level_after numeric(12,2) not null,
  note text,
  moved_on date not null default (now() at time zone 'Africa/Accra')::date,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists stock_movements_item on public.stock_movements(item_id, created_at);

create or replace view public.stock_levels with (security_invoker = true) as
  select i.*, b.name as business_name, coalesce((select sum(m.qty) from public.stock_movements m where m.item_id = i.id), 0) as level
  from public.stock_items i join public.businesses b on b.id = i.business_id;

alter table public.stock_items enable row level security;
alter table public.stock_movements enable row level security;
drop policy if exists stock_items_read on public.stock_items;
create policy stock_items_read on public.stock_items for select using (auth.uid() is not null);
drop policy if exists stock_items_owner on public.stock_items;
create policy stock_items_owner on public.stock_items for all using (public.is_owner()) with check (public.is_owner());
drop policy if exists stock_movements_read on public.stock_movements;
create policy stock_movements_read on public.stock_movements for select using (public.is_owner() or created_by = auth.uid());
revoke all on public.stock_items, public.stock_movements from anon, authenticated;
grant select on public.stock_items, public.stock_movements, public.stock_levels to authenticated;
grant insert, update on public.stock_items to authenticated;   -- RLS: CEO only
drop trigger if exists trg_audit_stock_items on public.stock_items;
create trigger trg_audit_stock_items after insert or update or delete on public.stock_items for each row execute function public.audit_trigger();
drop trigger if exists trg_audit_stock_movements on public.stock_movements;
create trigger trg_audit_stock_movements after insert or update or delete on public.stock_movements for each row execute function public.audit_trigger();

-- Record stock coming in or going out. For a count, p_qty is the number actually on the shelf.
create or replace function public.record_stock(p_item_id uuid, p_kind text, p_qty numeric, p_unit_cost numeric default null, p_note text default null, p_date date default null)
returns public.stock_movements language plpgsql security definer set search_path = public as $$
declare me public.profiles; it public.stock_items; lvl numeric; q numeric; m public.stock_movements; cost numeric;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into it from public.stock_items where id = p_item_id and active for update;
  if it.id is null then raise exception 'Choose a stock item.'; end if;
  if p_kind not in ('received', 'used', 'sold', 'damaged', 'count') then raise exception 'Unknown stock action.'; end if;
  if p_qty is null or p_qty < 0 or (p_kind <> 'count' and p_qty = 0) then raise exception 'Enter a quantity above 0.'; end if;
  if p_date is not null and p_date > (now() at time zone 'Africa/Accra')::date then raise exception 'The date cannot be in the future.'; end if;
  if me.role <> 'owner' and p_date is not null and p_date < (now() at time zone 'Africa/Accra')::date - 2 then raise exception 'Staff can only record stock for the last 3 days.'; end if;
  select coalesce(sum(qty), 0) into lvl from public.stock_movements where item_id = it.id;
  q := case p_kind when 'received' then p_qty when 'count' then p_qty - lvl else -p_qty end;
  if p_kind in ('used', 'sold', 'damaged') and lvl + q < 0 then
    raise exception 'Only % % of % in stock. Record what was received first, or do a stock count.', lvl, it.unit, it.name;
  end if;
  cost := case when p_kind = 'received' and coalesce(p_unit_cost, 0) > 0 then p_unit_cost else it.unit_cost end;
  if p_kind = 'received' and coalesce(p_unit_cost, 0) > 0 then update public.stock_items set unit_cost = p_unit_cost where id = it.id; end if;
  insert into public.stock_movements(item_id, kind, qty, unit_cost, level_after, note, moved_on, created_by, created_by_name)
  values (it.id, p_kind, q, cost, lvl + q, nullif(trim(p_note), ''), coalesce(p_date, (now() at time zone 'Africa/Accra')::date), me.id, me.full_name)
  returning * into m;
  if it.reorder_level > 0 and lvl + q <= it.reorder_level and lvl > it.reorder_level then
    perform public.notify_owners('low_stock', 'Low stock: ' || it.name,
      format('%s is down to %s %s (reorder level %s).', it.name, lvl + q, it.unit, it.reorder_level), '/owner/stock');
  end if;
  if p_kind = 'count' and abs(q) > 0 then
    perform public.notify_owners('stock_count', 'Stock count difference: ' || it.name,
      format('%s counted %s %s of %s; the app expected %s (%s%s).', me.full_name, p_qty, it.unit, it.name, lvl, case when q > 0 then '+' else '' end, q), '/owner/stock');
  end if;
  return m;
end $$;
revoke all on function public.record_stock(uuid, text, numeric, numeric, text, date) from public, anon;
grant execute on function public.record_stock(uuid, text, numeric, numeric, text, date) to authenticated;

-- Starter items (the CEO can rename, add or switch them off on the Stock page).
insert into public.stock_items(business_id, name, unit, sort_order)
select b.id, v.name, v.unit, v.s from public.businesses b join (values
  ('Ahema Aqua', 'Sachet water', 'bags', 1), ('Ahema Aqua', 'Bottled water', 'packs', 2), ('Ahema Aqua', 'Sachet rolls (film)', 'rolls', 3), ('Ahema Aqua', 'Empty bottles', 'pcs', 4),
  ('LeoPrints', 'A4 paper', 'reams', 1), ('LeoPrints', 'Toner', 'cartridges', 2), ('LeoPrints', 'Brown envelopes', 'packs', 3), ('LeoPrints', 'Lamination sheets', 'packs', 4)
) as v(biz, name, unit, s) on b.name = v.biz
on conflict (business_id, name) do nothing;
