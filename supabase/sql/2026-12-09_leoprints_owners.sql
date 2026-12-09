-- LeoPrints owners: capital, profit shares, owner loans, capital items + assets, and a read-only shareholder login.
-- Owner decisions (9 Dec 2026): two shareholders (Stanley Appiah Essuman, Edmund Naa Nartey); % share follows capital
-- contributed (as in "Books for LeoPrints"); capital is owner equity, not an expense; the GH₵18,301 of setup items move
-- out of expenses into capital; equipment (printers, computer, laptop...) depreciates over 3 years.
-- Shareholder logins have NO staff profile, so every staff screen/RPC (which all require a profile) stays closed to them.

-- ---------- tables ----------
create table if not exists public.business_owners (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  full_name text not null,
  is_ceo boolean not null default false,
  user_id uuid unique references auth.users(id) on delete set null,   -- shareholder login (null = no login)
  login_code text unique,
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.owner_capital (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.business_owners(id) on delete cascade,
  contributed_on date not null,
  amount numeric(12,2) not null check (amount > 0),
  form text not null default 'cash' check (form in ('cash','in_kind')),
  details text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.owner_drawings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.business_owners(id) on delete cascade,
  paid_on date not null,
  kind text not null check (kind in ('profit_share','loan','loan_repayment')),
  amount numeric(12,2) not null check (amount > 0),
  note text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- Capital spending and assets (fit-out, equipment, in-kind items). Not operating expenses.
create table if not exists public.capital_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  acquired_on date not null,
  name text not null,
  kind text not null default 'fit_out' check (kind in ('equipment','fit_out','registration','other')),
  cost numeric(12,2) not null check (cost >= 0),
  depreciate boolean not null default false,
  life_months int not null default 36 check (life_months > 0),
  source text not null default 'purchase' check (source in ('purchase','in_kind')),
  owner_id uuid references public.business_owners(id),          -- in-kind: who brought it in
  source_txn_id uuid references public.transactions(id),        -- purchase moved out of expenses
  disposed_on date,
  note text,
  created_at timestamptz not null default now()
);

-- ---------- helpers ----------
create or replace function public.shareholder_business_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select business_id from public.business_owners where user_id = auth.uid() and active and auth.uid() is not null;
$$;
create or replace function public.is_shareholder() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.business_owners where user_id = auth.uid() and active and auth.uid() is not null);
$$;
grant execute on function public.shareholder_business_ids() to authenticated;
grant execute on function public.is_shareholder() to authenticated;

-- ---------- row level security ----------
alter table public.business_owners enable row level security;
alter table public.owner_capital enable row level security;
alter table public.owner_drawings enable row level security;
alter table public.capital_items enable row level security;

drop policy if exists bo_owner on public.business_owners;
drop policy if exists bo_sh_read on public.business_owners;
create policy bo_owner on public.business_owners for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy bo_sh_read on public.business_owners for select to authenticated using (business_id in (select public.shareholder_business_ids()));

drop policy if exists oc_owner on public.owner_capital;
drop policy if exists oc_sh_read on public.owner_capital;
create policy oc_owner on public.owner_capital for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy oc_sh_read on public.owner_capital for select to authenticated
  using (exists (select 1 from public.business_owners o where o.id = owner_id and o.business_id in (select public.shareholder_business_ids())));

drop policy if exists od_owner on public.owner_drawings;
drop policy if exists od_sh_read on public.owner_drawings;
create policy od_owner on public.owner_drawings for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy od_sh_read on public.owner_drawings for select to authenticated
  using (exists (select 1 from public.business_owners o where o.id = owner_id and o.business_id in (select public.shareholder_business_ids())));

drop policy if exists ci_owner on public.capital_items;
drop policy if exists ci_sh_read on public.capital_items;
create policy ci_owner on public.capital_items for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy ci_sh_read on public.capital_items for select to authenticated using (business_id in (select public.shareholder_business_ids()));

-- Shareholders read their business's transactions (all of them, read-only), its name, and the category / payment-method lists.
drop policy if exists txn_shareholder_read on public.transactions;
create policy txn_shareholder_read on public.transactions for select to authenticated using (business_id in (select public.shareholder_business_ids()));
drop policy if exists biz_shareholder_read on public.businesses;
create policy biz_shareholder_read on public.businesses for select to authenticated using (id in (select public.shareholder_business_ids()));
drop policy if exists cat_shareholder_read on public.categories;
create policy cat_shareholder_read on public.categories for select to authenticated using (public.is_shareholder());
drop policy if exists pm_shareholder_read on public.payment_methods;
create policy pm_shareholder_read on public.payment_methods for select to authenticated using (public.is_shareholder());

-- Close three lists that were open to any signed-in login (shareholders must not see other businesses' data).
drop policy if exists stock_items_read on public.stock_items;
create policy stock_items_read on public.stock_items for select using (public.is_active_user());
drop policy if exists wifi_subs_read on public.wifi_subscribers;
create policy wifi_subs_read on public.wifi_subscribers for select using (public.is_active_user());
drop policy if exists price_items_read on public.price_items;
create policy price_items_read on public.price_items for select to authenticated using (public.is_active_user());

grant select on public.business_owners, public.owner_capital, public.owner_drawings, public.capital_items to authenticated;
grant insert, update, delete on public.business_owners, public.owner_capital, public.owner_drawings, public.capital_items to authenticated;

-- ---------- data from "Books for LeoPrints" ----------
do $$
declare lp uuid; st uuid; ed uuid; ceo uuid;
begin
  select id into lp from public.businesses where name = 'LeoPrints';
  if exists (select 1 from public.business_owners where business_id = lp) then raise notice 'Owners already loaded'; return; end if;
  select id into ceo from public.profiles where role = 'owner' limit 1;
  insert into public.business_owners(business_id, full_name, is_ceo, user_id) values (lp, 'Stanley Appiah Essuman', true, ceo) returning id into st;
  insert into public.business_owners(business_id, full_name) values (lp, 'Edmund Naa Nartey') returning id into ed;

  insert into public.owner_capital(owner_id, contributed_on, amount, form, details) values
    (st, '2025-12-01', 3500.00, 'in_kind', 'HP Laserjet 135w (owned before recording started; value at 1 Dec 2025)'),
    (st, '2025-12-01', 1224.00, 'in_kind', 'Laptop (bought Apr 2023; cost 2,600 less 1,376 depreciation to 1 Dec 2025)'),
    (st, '2025-12-17', 5250.50, 'cash', 'Cash'),
    (ed, '2025-12-17', 5000.00, 'cash', 'Cash'),
    (st, '2026-01-09', 1020.00, 'cash', 'Cash'),
    (st, '2026-01-24',    7.00, 'cash', 'Cash'),
    (st, '2026-01-29',  656.50, 'cash', 'Cash'),
    (ed, '2026-01-29',  547.50, 'cash', 'Cash'),
    (st, '2026-02-11', 1200.00, 'cash', 'Cash'),
    (ed, '2026-02-17',  700.00, 'cash', 'Cash'),
    (st, '2026-03-09', 1300.00, 'cash', 'Cash'),
    (st, '2026-04-05', 4540.00, 'cash', 'Cash');

  insert into public.owner_drawings(owner_id, paid_on, kind, amount, note) values
    (ed, '2026-05-17', 'profit_share', 2000.00, 'Sent to Ama rasta brother per his request'),
    (st, '2026-07-08', 'profit_share', 2000.00, 'Stanley share'),
    (st, '2026-07-31', 'loan', 1489.30, 'Personal loan from LeoPrints; repayable'),
    (st, '2026-08-28', 'loan', 29.00, 'Personal loan from LeoPrints; repayable'),
    (st, '2026-11-02', 'loan_repayment', 1279.13, 'Repayment of owner loan (date to be confirmed)');

  -- In-kind assets brought in by Stanley.
  insert into public.capital_items(business_id, acquired_on, name, kind, cost, depreciate, source, owner_id, note) values
    (lp, '2025-12-01', 'HP Laserjet 135w printer (brought in)', 'equipment', 3500.00, true, 'in_kind', st, 'Value at 1 Dec 2025'),
    (lp, '2025-12-01', 'Laptop (brought in)', 'equipment', 1224.00, true, 'in_kind', st, 'Written-down value at 1 Dec 2025');

  -- Setup purchases imported as expenses: copy to capital items, then take them out of expenses (voided, with a note).
  insert into public.capital_items(business_id, acquired_on, name, kind, cost, depreciate, source, source_txn_id, note)
  select lp, t.txn_date, split_part(t.description, ' · ', 1),
         case when t.reference in ('LPB-251216-0001','LPB-251217-0003','LPB-251217-0001','LPB-251224-0001','LPB-260109-0001','LPB-260205-0002','LPB-260212-0001','LPB-260217-0001','LPB-260405-0001') then 'equipment'
              when t.reference in ('LPB-260129-0002','LPB-260130-0001') then 'registration'
              when t.reference in ('LPB-260205-0001') then 'other' else 'fit_out' end,
         t.amount,
         t.reference in ('LPB-251216-0001','LPB-251217-0003','LPB-251217-0001','LPB-251224-0001','LPB-260109-0001','LPB-260205-0002','LPB-260212-0001','LPB-260217-0001','LPB-260405-0001'),
         'purchase', t.id, 'Moved from expenses ' || t.reference
  from public.transactions t
  where t.reference in ('LPB-251206-0001','LPB-251210-0001','LPB-251216-0001','LPB-251217-0003','LPB-251217-0001','LPB-251220-0001',
    'LPB-251224-0001','LPB-251225-0001','LPB-260109-0001','LPB-260129-0002','LPB-260130-0001','LPB-260205-0002','LPB-260205-0001',
    'LPB-260212-0001','LPB-260217-0001','LPB-260309-0002','LPB-260405-0001') and t.status <> 'voided';

  update public.transactions set status = 'voided', flags = array_append(coalesce(flags, '{}'), 'moved_to_capital'),
    review_note = coalesce(review_note || ' | ', '') || 'Moved to capital (setup item, not an operating expense) - CEO decision 9 Dec 2026',
    reviewed_at = now(), updated_at = now()
  where id in (select source_txn_id from public.capital_items where source_txn_id is not null) and status <> 'voided';
end $$;

-- Check: should show 2 owners, 12 capital rows (24,945.50), 19 capital items (18,301 + 4,724), 17 voided setup expenses.
select (select count(*) from public.business_owners) owners,
       (select sum(amount) from public.owner_capital) capital,
       (select count(*) || ' / ' || sum(cost) from public.capital_items) capital_items,
       (select count(*) from public.transactions where 'moved_to_capital' = any(flags)) moved;
