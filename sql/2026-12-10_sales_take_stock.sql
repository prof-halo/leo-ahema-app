-- Sales take stock off automatically.
-- 1) Stock items can have a pack (e.g. 1 bag = 30 sachets) so stock can be received in packs.
-- 2) Price-list items can be linked to a stock item with "how many units each sale uses".
-- 3) When a sale with linked price items is saved, a "Sold" stock movement is written for it (server side).
--    Cancelling (voiding) the sale puts the stock back; un-cancelling takes it off again.
-- 4) Sachet water and brown envelopes are set up and linked.

-- 1) Packs on stock items
alter table public.stock_items add column if not exists pack_unit text;
alter table public.stock_items add column if not exists pack_size numeric(12,2) check (pack_size is null or pack_size > 0);
grant select (pack_unit, pack_size) on public.stock_items to authenticated;

create or replace view public.stock_levels with (security_invoker = true) as
  select i.id, i.business_id, i.name, i.unit, i.reorder_level, i.active, i.sort_order, i.created_at,
         b.name as business_name, public.stock_level(i.id) as level, i.pack_unit, i.pack_size
  from public.stock_items i join public.businesses b on b.id = i.business_id;
grant select on public.stock_levels to authenticated, service_role;

-- 2) Price items linked to stock
alter table public.price_items add column if not exists stock_item_id uuid references public.stock_items(id);
alter table public.price_items add column if not exists stock_qty numeric(12,2) check (stock_qty is null or stock_qty > 0);

create or replace function public.price_item_stock_check() returns trigger language plpgsql set search_path = public as $$
begin
  if new.stock_item_id is null then new.stock_qty := null; return new; end if;
  if not exists (select 1 from public.stock_items where id = new.stock_item_id and business_id = new.business_id) then
    raise exception 'The stock item must belong to the same business as the price.' using errcode = '22023';
  end if;
  if coalesce(new.stock_qty, 0) <= 0 then raise exception 'Enter how many stock units one sale uses.' using errcode = '22023'; end if;
  return new;
end $$;
drop trigger if exists trg_price_item_stock on public.price_items;
create trigger trg_price_item_stock before insert or update on public.price_items for each row execute function public.price_item_stock_check();

-- 3) Movements tied to the sale
alter table public.stock_movements add column if not exists transaction_id uuid references public.transactions(id);
create index if not exists stock_movements_txn on public.stock_movements(transaction_id) where transaction_id is not null;

create or replace function public.sync_txn_stock() returns trigger language plpgsql security definer set search_path = public as $$
declare r record; it public.stock_items; lvl numeric; v_after numeric; v_note text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  if tg_op = 'UPDATE' and not (new.status = 'voided' or old.status = 'voided') then return null; end if;

  if new.status = 'voided' then
    -- Put back whatever this sale took off.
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
end $$;
revoke all on function public.sync_txn_stock() from public, anon, authenticated;
drop trigger if exists trg_txn_stock on public.transactions;
create trigger trg_txn_stock after insert or update of status on public.transactions for each row execute function public.sync_txn_stock();

-- 4) Set up sachet water and brown envelopes (both had no stock movements yet).
update public.stock_items i set unit = 'sachets', unit_cost = 0.20, pack_unit = 'bag', pack_size = 30
from public.businesses b where b.id = i.business_id and b.name = 'Ahema Aqua' and i.name = 'Sachet water';
update public.stock_items i set name = 'Brown envelope', unit = 'envelopes', unit_cost = 0.70, pack_unit = 'pack', pack_size = 50
from public.businesses b where b.id = i.business_id and b.name = 'LeoPrints' and i.name in ('Brown envelopes', 'Brown envelope')
  and not exists (select 1 from public.stock_items x where x.business_id = i.business_id and x.name = 'Brown envelope' and x.id <> i.id);

-- Existing "Bag of Water" (GH₵7) = 30 sachets; existing "Sachet" = 1 sachet.
update public.price_items p set stock_item_id = s.id, stock_qty = 30
from public.businesses b, public.stock_items s
where b.id = p.business_id and b.name = 'Ahema Aqua' and p.name = 'Bag of Water' and s.business_id = b.id and s.name = 'Sachet water';
update public.price_items p set stock_item_id = s.id, stock_qty = 1
from public.businesses b, public.stock_items s
where b.id = p.business_id and b.name = 'Ahema Aqua' and p.name = 'Sachet' and s.business_id = b.id and s.name = 'Sachet water';

insert into public.price_items(business_id, category_id, name, unit, price, active, sort_order, stock_item_id, stock_qty)
select b.id, c.id, 'Sachet water, 3 for GH₵1', '3 sachets', 1, true, 3, s.id, 3
from public.businesses b join public.stock_items s on s.business_id = b.id and s.name = 'Sachet water'
join public.categories c on c.name = 'Water Sales (Sachet)'
where b.name = 'Ahema Aqua' and not exists (select 1 from public.price_items x where x.business_id = b.id and x.name = 'Sachet water, 3 for GH₵1');

insert into public.price_items(business_id, category_id, name, unit, price, active, sort_order, stock_item_id, stock_qty)
select b.id, c.id, 'Brown envelope (single)', 'each', 2, true, 20, s.id, 1
from public.businesses b join public.stock_items s on s.business_id = b.id and s.name = 'Brown envelope'
join public.categories c on c.name = 'Other Income'
where b.name = 'LeoPrints' and not exists (select 1 from public.price_items x where x.business_id = b.id and x.name = 'Brown envelope (single)');

notify pgrst, 'reload schema';
