-- ARLEOSA GROUP: add PATH Group Limited as a fourth business, business-level access for staff,
-- shareholder management (stated/share-based %, roles, permissions), dividends, announcements,
-- documents, cash balances, a single server-side P&L used by every screen and email,
-- staff "add debtor", and audit coverage.
-- Additive only: nothing is deleted, no existing figure or LeoPrints percentage changes.
-- Safe to re-run.

-- =========================================================================================
-- 1. Businesses: brand, ownership basis, PATH Group Limited
-- =========================================================================================
alter table public.businesses add column if not exists brand_group text not null default 'leo_ahema';
alter table public.businesses add column if not exists brand_name text;
alter table public.businesses add column if not exists ownership_basis text not null default 'capital';
alter table public.businesses add column if not exists shares_in_issue numeric;
alter table public.businesses add column if not exists shareholders_see_register boolean not null default true;
alter table public.businesses add column if not exists contact_email text;
alter table public.businesses add column if not exists contact_phone text;
alter table public.businesses add column if not exists registration_no text;
do $$ begin
  alter table public.businesses add constraint businesses_brand_group_check check (brand_group in ('leo_ahema','path'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.businesses add constraint businesses_ownership_basis_check check (ownership_basis in ('capital','shares','stated'));
exception when duplicate_object then null; end $$;
update public.businesses set brand_name = 'Leo-Ahema Ventures' where brand_group = 'leo_ahema' and brand_name is null;

insert into public.businesses (name, active, sort_order, brand_group, brand_name, ownership_basis, shares_in_issue, shareholders_see_register)
select 'PATH Group Limited', true, 4, 'path', 'PATH GROUP LIMITED', 'shares', 210, false
where not exists (select 1 from public.businesses where name = 'PATH Group Limited');

-- =========================================================================================
-- 2. Staff access by business (default deny for PATH)
--    Staff keep every Leo-Ahema business as today. Any other business needs an explicit grant.
-- =========================================================================================
alter table public.profiles add column if not exists home_group text not null default 'leo_ahema';
create table if not exists public.user_business_access (
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid not null references public.businesses(id),
  granted_by uuid default auth.uid(),
  granted_at timestamptz not null default now(),
  primary key (user_id, business_id)
);
alter table public.user_business_access enable row level security;
drop policy if exists uba_owner on public.user_business_access;
create policy uba_owner on public.user_business_access for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists uba_self on public.user_business_access;
create policy uba_self on public.user_business_access for select to authenticated using (user_id = auth.uid());

create or replace function public.can_use_business(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_owner() or (public.is_active_user() and exists (
    select 1 from public.businesses b join public.profiles p on p.id = auth.uid()
    where b.id = p_business and (b.brand_group = p.home_group
       or exists (select 1 from public.user_business_access a where a.user_id = auth.uid() and a.business_id = b.id))));
$$;
create or replace function public.can_use_group(p_group text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_owner() or (public.is_active_user() and (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.home_group = p_group)
    or exists (select 1 from public.user_business_access a join public.businesses b on b.id = a.business_id where a.user_id = auth.uid() and b.brand_group = p_group)));
$$;
revoke all on function public.can_use_business(uuid) from public, anon;
revoke all on function public.can_use_group(text) from public, anon;
grant execute on function public.can_use_business(uuid) to authenticated;
grant execute on function public.can_use_group(text) to authenticated;

drop policy if exists biz_read on public.businesses;
create policy biz_read on public.businesses for select to authenticated using (public.can_use_business(id));

-- Database-level guard: staff cannot write a record for a business they are not allowed to use,
-- whatever the screen or API call. (Owner, server jobs and imports pass.)
create or replace function public.guard_business_access()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.business_id is not null and not public.can_use_business(new.business_id) then
    raise exception 'You do not have access to this business.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_business on public.transactions;
create trigger trg_guard_business before insert or update of business_id on public.transactions for each row execute function public.guard_business_access();
drop trigger if exists trg_guard_business on public.debts;
create trigger trg_guard_business before insert or update of business_id on public.debts for each row execute function public.guard_business_access();
drop trigger if exists trg_guard_business on public.cash_ups;
create trigger trg_guard_business before insert or update of business_id on public.cash_ups for each row execute function public.guard_business_access();
drop trigger if exists trg_guard_business on public.expense_requests;
create trigger trg_guard_business before insert or update of business_id on public.expense_requests for each row execute function public.guard_business_access();

-- =========================================================================================
-- 3. Categories per brand group (PATH has its own list)
-- =========================================================================================
alter table public.categories add column if not exists brand_group text not null default 'leo_ahema';
alter table public.categories drop constraint if exists categories_name_type_key;
do $$ begin
  alter table public.categories add constraint categories_name_type_group_key unique (name, type, brand_group);
exception when duplicate_object or duplicate_table then null; end $$;
drop policy if exists cat_read on public.categories;
create policy cat_read on public.categories for select to authenticated using (public.can_use_group(brand_group));

insert into public.categories (name, type, active, sort_order, brand_group) values
  ('Hotspot Bundles – Hourly', 'Income', true, 1, 'path'),
  ('Hotspot Bundles – Daily', 'Income', true, 2, 'path'),
  ('Hotspot Bundles – Weekly', 'Income', true, 3, 'path'),
  ('Hotspot Bundles – Monthly', 'Income', true, 4, 'path'),
  ('Hotspot Sales (mixed)', 'Income', true, 5, 'path'),
  ('Customer Payments', 'Income', true, 6, 'path'),
  ('Installation Fees', 'Income', true, 7, 'path'),
  ('Equipment Sales', 'Income', true, 8, 'path'),
  ('Other Income', 'Income', true, 9, 'path'),
  ('Internet Service Provider', 'Expense', true, 1, 'path'),
  ('SMS & Billing Platform', 'Expense', true, 2, 'path'),
  ('Electricity', 'Expense', true, 3, 'path'),
  ('Voucher Printing', 'Expense', true, 4, 'path'),
  ('Equipment Purchases (small items)', 'Expense', true, 5, 'path'),
  ('Maintenance & Repairs', 'Expense', true, 6, 'path'),
  ('Staff Payments', 'Expense', true, 7, 'path'),
  ('Rent', 'Expense', true, 8, 'path'),
  ('Transport', 'Expense', true, 9, 'path'),
  ('Other Expense', 'Expense', true, 10, 'path')
on conflict (name, type, brand_group) do nothing;

-- =========================================================================================
-- 4. Shareholders: one login may hold shares in several businesses (one row per business)
-- =========================================================================================
alter table public.business_owners drop constraint if exists business_owners_user_id_key;
create unique index if not exists business_owners_business_user_key on public.business_owners (business_id, user_id) where user_id is not null;
alter table public.business_owners add column if not exists ownership_pct numeric(7,4);
alter table public.business_owners add column if not exists shares numeric;
alter table public.business_owners add column if not exists shareholder_role text not null default 'ordinary';
alter table public.business_owners add column if not exists status text not null default 'active';
alter table public.business_owners add column if not exists invested_on date;
alter table public.business_owners add column if not exists notes text;
alter table public.business_owners add column if not exists can_view_transactions boolean not null default true;
alter table public.business_owners add column if not exists can_view_documents boolean not null default true;
alter table public.business_owners add column if not exists can_view_register boolean;          -- null = business default
alter table public.business_owners add column if not exists email_statements boolean not null default true;
do $$ begin
  alter table public.business_owners add constraint business_owners_role_check check (shareholder_role in ('ordinary','major','director'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.business_owners add constraint business_owners_status_check check (status in ('active','inactive','exited'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.business_owners add constraint business_owners_pct_check check (ownership_pct is null or (ownership_pct >= 0 and ownership_pct <= 100));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.business_owners add constraint business_owners_shares_check check (shares is null or shares >= 0);
exception when duplicate_object then null; end $$;
update public.business_owners set shareholder_role = 'director' where is_ceo and shareholder_role = 'ordinary';

-- Active rows only count as access.
create or replace function public.shareholder_business_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select business_id from public.business_owners where user_id = auth.uid() and active and status = 'active' and auth.uid() is not null;
$$;

-- Per-shareholder permission check (owner always yes).
create or replace function public.sh_perm(p_business uuid, p_perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_owner() or exists (
    select 1 from public.business_owners o join public.businesses b on b.id = o.business_id
    where o.user_id = auth.uid() and auth.uid() is not null and o.active and o.status = 'active' and o.business_id = p_business
      and case p_perm when 'transactions' then o.can_view_transactions
                      when 'documents' then o.can_view_documents
                      when 'register' then coalesce(o.can_view_register, b.shareholders_see_register)
                      else true end);
$$;
revoke all on function public.sh_perm(uuid, text) from public, anon;
grant execute on function public.sh_perm(uuid, text) to authenticated;

-- Total stated percentage per business may not exceed 100%. Anything below 100% is "unallocated"
-- and is never paid out as a dividend.
create or replace function public.check_ownership_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare tot numeric; iss numeric; sh numeric;
begin
  select coalesce(sum(ownership_pct), 0), coalesce(sum(shares), 0) into tot, sh from public.business_owners where business_id = new.business_id and status <> 'exited';
  if tot > 100.0001 then raise exception 'Ownership percentages for this business would add up to % %%, which is more than 100%%.', round(tot, 2); end if;
  select shares_in_issue into iss from public.businesses where id = new.business_id;
  if iss is not null and sh > iss + 0.0001 then raise exception 'Shares held (%) would be more than the shares in issue (%).', sh, iss; end if;
  return new;
end $$;
drop trigger if exists trg_ownership_total on public.business_owners;
create constraint trigger trg_ownership_total after insert or update of ownership_pct, shares, status on public.business_owners
  deferrable initially deferred for each row execute function public.check_ownership_total();

-- Ownership change history (effective date, reason, supporting document).
create table if not exists public.ownership_changes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  owner_id uuid not null references public.business_owners(id),
  old_pct numeric, new_pct numeric, old_shares numeric, new_shares numeric, old_status text, new_status text,
  effective_date date not null default current_date,
  reason text, document_path text,
  changed_by uuid default auth.uid(), changed_at timestamptz not null default now()
);
alter table public.ownership_changes enable row level security;
drop policy if exists oc_hist_owner on public.ownership_changes;
create policy oc_hist_owner on public.ownership_changes for select to authenticated using (public.is_owner());
drop policy if exists oc_hist_self on public.ownership_changes;
create policy oc_hist_self on public.ownership_changes for select to authenticated using (exists (select 1 from public.business_owners o where o.id = owner_id and o.user_id = auth.uid()));

create or replace function public.log_ownership_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.ownership_pct is distinct from old.ownership_pct or new.shares is distinct from old.shares or new.status is distinct from old.status then
    insert into public.ownership_changes (business_id, owner_id, old_pct, new_pct, old_shares, new_shares, old_status, new_status, effective_date, reason, document_path)
    values (new.business_id, new.id,
      case when tg_op = 'UPDATE' then old.ownership_pct end, new.ownership_pct,
      case when tg_op = 'UPDATE' then old.shares end, new.shares,
      case when tg_op = 'UPDATE' then old.status end, new.status,
      coalesce(nullif(current_setting('app.effective_date', true), '')::date, current_date),
      nullif(current_setting('app.change_reason', true), ''),
      nullif(current_setting('app.change_doc', true), ''));
  end if;
  return new;
end $$;
drop trigger if exists trg_log_ownership on public.business_owners;
create trigger trg_log_ownership after insert or update on public.business_owners for each row execute function public.log_ownership_change();

create or replace function public.set_ownership(p_owner uuid, p_shares numeric, p_pct numeric, p_status text, p_effective date, p_reason text, p_doc text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the ownership change.'; end if;
  perform set_config('app.change_reason', p_reason, true);
  perform set_config('app.effective_date', coalesce(p_effective, current_date)::text, true);
  perform set_config('app.change_doc', coalesce(p_doc, ''), true);
  update public.business_owners set shares = p_shares, ownership_pct = p_pct, status = coalesce(p_status, status),
    active = case when coalesce(p_status, status) = 'active' then active else false end
  where id = p_owner;
  if not found then raise exception 'Shareholder not found.'; end if;
end $$;
revoke all on function public.set_ownership(uuid, numeric, numeric, text, date, text, text) from public, anon;
grant execute on function public.set_ownership(uuid, numeric, numeric, text, date, text, text) to authenticated;

-- Capital entries get a type; corrections are reversals, never deletes.
alter table public.owner_capital add column if not exists kind text not null default 'share_capital';
alter table public.owner_capital add column if not exists reference text;
alter table public.owner_capital add column if not exists status text not null default 'active';
alter table public.owner_capital add column if not exists reversed_reason text;
alter table public.owner_capital add column if not exists reversed_at timestamptz;
alter table public.owner_capital add column if not exists reversed_by uuid;
do $$ begin
  alter table public.owner_capital add constraint owner_capital_kind_check check (kind in ('share_capital','additional_capital'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.owner_capital add constraint owner_capital_status_check check (status in ('active','reversed'));
exception when duplicate_object then null; end $$;
alter table public.owner_drawings add column if not exists status text not null default 'active';
alter table public.owner_drawings add column if not exists reversed_reason text;
alter table public.owner_drawings add column if not exists reversed_at timestamptz;
alter table public.owner_drawings add column if not exists reversed_by uuid;
do $$ begin
  alter table public.owner_drawings add constraint owner_drawings_status_check check (status in ('active','reversed'));
exception when duplicate_object then null; end $$;

-- Shareholder loans and advances TO the business are liabilities: they live in debts (we_owe) linked to the shareholder.
alter table public.debts add column if not exists owner_id uuid references public.business_owners(id);
alter table public.debts add column if not exists loan_kind text;
do $$ begin
  alter table public.debts add constraint debts_loan_kind_check check (loan_kind is null or loan_kind in ('shareholder_loan','shareholder_advance'));
exception when duplicate_object then null; end $$;

create or replace function public.forbid_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Financial records cannot be deleted. Reverse or correct the entry instead.' using errcode = '42501';
end $$;
drop trigger if exists trg_no_delete on public.owner_capital;
create trigger trg_no_delete before delete on public.owner_capital for each row execute function public.forbid_delete();
drop trigger if exists trg_no_delete on public.owner_drawings;
create trigger trg_no_delete before delete on public.owner_drawings for each row execute function public.forbid_delete();
drop trigger if exists trg_no_delete on public.business_owners;
create trigger trg_no_delete before delete on public.business_owners for each row execute function public.forbid_delete();

create or replace function public.reverse_owner_entry(p_table text, p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the reversal.'; end if;
  if p_table = 'owner_capital' then
    update public.owner_capital set status = 'reversed', reversed_reason = p_reason, reversed_at = now(), reversed_by = auth.uid() where id = p_id and status = 'active';
  elsif p_table = 'owner_drawings' then
    update public.owner_drawings set status = 'reversed', reversed_reason = p_reason, reversed_at = now(), reversed_by = auth.uid() where id = p_id and status = 'active';
  else raise exception 'Unknown record type'; end if;
  if not found then raise exception 'Entry not found or already reversed.'; end if;
end $$;
revoke all on function public.reverse_owner_entry(text, uuid, text) from public, anon;
grant execute on function public.reverse_owner_entry(text, uuid, text) to authenticated;

-- =========================================================================================
-- 5. ONE profit-and-loss source for every screen, PDF and email
-- =========================================================================================
create or replace function public.capital_dep_to(p_cost numeric, p_acq date, p_life int, p_dep boolean, p_disposed date, p_asof date)
returns numeric language sql immutable as $$
  select case when not p_dep or p_asof < p_acq then 0::numeric else
    round(p_cost * least(p_life, greatest(0,
      greatest(0, (extract(year from e)::int - extract(year from p_acq)::int) * 12 + extract(month from e)::int - extract(month from p_acq)::int
                  + case when extract(day from e) >= extract(day from p_acq) then 0 else -1 end + 1) - 1))::numeric / p_life, 2) end
  from (select case when p_disposed is not null and p_disposed < p_asof then p_disposed else p_asof end as e) x;
$$;

create or replace function public._pnl_allowed(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is null  -- server jobs (service role); anon has no execute grant
      or public.is_owner()
      or (p_business is not null and p_business in (select public.shareholder_business_ids()));
$$;

/** Profit and loss for one business (or all, CEO only) between two dates. Voided entries excluded.
    Depreciation of capital items is charged up to the earlier of p_to and today (Ghana time). */
create or replace function public.pnl_statement(p_business uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb; dep_to date := least(p_to, (now() at time zone 'Africa/Accra')::date);
begin
  if not public._pnl_allowed(p_business) then raise exception 'Not allowed' using errcode = '42501'; end if;
  with t as (
    select type::text ty, coalesce(nullif(category_name, ''), 'Uncategorised') cat, amount
    from public.transactions
    where status <> 'voided' and txn_date between p_from and p_to and (p_business is null or business_id = p_business)),
  lines as (select ty, cat, round(sum(amount), 2) amt from t group by 1, 2)
  select jsonb_build_object(
    'business_id', p_business, 'from', p_from, 'to', p_to,
    'income', coalesce((select jsonb_agg(jsonb_build_object('category', cat, 'amount', amt) order by amt desc, cat) from lines where ty = 'Income'), '[]'::jsonb),
    'expense', coalesce((select jsonb_agg(jsonb_build_object('category', cat, 'amount', amt) order by amt desc, cat) from lines where ty = 'Expense'), '[]'::jsonb),
    'total_income', (select coalesce(round(sum(amount), 2), 0) from t where ty = 'Income'),
    'total_expense', (select coalesce(round(sum(amount), 2), 0) from t where ty = 'Expense'),
    'count', (select count(*) from t),
    'depreciation', case when dep_to < p_from then 0 else (select coalesce(sum(public.capital_dep_to(cost, acquired_on, life_months, depreciate, disposed_on, dep_to)
                                     - public.capital_dep_to(cost, acquired_on, life_months, depreciate, disposed_on, p_from - 1)), 0)
                     from public.capital_items where p_business is null or business_id = p_business) end)
  into r;
  r := r || jsonb_build_object('before_dep', (r->>'total_income')::numeric - (r->>'total_expense')::numeric);
  r := r || jsonb_build_object('net', round((r->>'before_dep')::numeric - (r->>'depreciation')::numeric, 2));
  return r;
end $$;

/** The same figures month by month (sums of these months equal pnl_statement for the whole range). */
create or replace function public.pnl_monthly(p_business uuid, p_from date, p_to date)
returns table(month date, income numeric, expense numeric, depreciation numeric, net numeric, entries bigint)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare today date := (now() at time zone 'Africa/Accra')::date;
begin
  if not public._pnl_allowed(p_business) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  with m as (select g::date ms, (g + interval '1 month - 1 day')::date me from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') g),
  b as (select ms, greatest(ms, p_from) f, least(me, p_to) t from m)
  select b.ms,
    coalesce(x.i, 0), coalesce(x.e, 0), coalesce(d.dep, 0),
    round(coalesce(x.i, 0) - coalesce(x.e, 0) - coalesce(d.dep, 0), 2), coalesce(x.c, 0)
  from b
  left join lateral (select round(sum(amount) filter (where type = 'Income'), 2) i, round(sum(amount) filter (where type = 'Expense'), 2) e, count(*) c
                     from public.transactions where status <> 'voided' and txn_date between b.f and b.t and (p_business is null or business_id = p_business)) x on true
  left join lateral (select case when least(b.t, today) < b.f then 0 else coalesce(sum(public.capital_dep_to(cost, acquired_on, life_months, depreciate, disposed_on, least(b.t, today))
                              - public.capital_dep_to(cost, acquired_on, life_months, depreciate, disposed_on, b.f - 1)), 0) end dep
                     from public.capital_items where p_business is null or business_id = p_business) d on true
  order by b.ms;
end $$;
revoke all on function public.pnl_statement(uuid, date, date) from public, anon;
revoke all on function public.pnl_monthly(uuid, date, date) from public, anon;
revoke all on function public._pnl_allowed(uuid) from public, anon;
grant execute on function public.pnl_statement(uuid, date, date) to authenticated, service_role;
grant execute on function public.pnl_monthly(uuid, date, date) to authenticated, service_role;

-- =========================================================================================
-- 6. Ownership register computed on the server (capital-, share- or stated-%)
--    Shareholders get only their own row unless the CEO lets them see the register.
--    Never returns phone, email, Ghana Card, address or date of birth.
-- =========================================================================================
create or replace function public.business_ownership(p_business uuid)
returns table(owner_id uuid, full_name text, is_ceo boolean, shareholder_role text, status text, pct numeric, shares numeric,
              capital numeric, profit_shares numeric, loans_to_business numeric, is_me boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare basis text; iss numeric; see_all boolean;
begin
  if not (public.is_owner() or auth.uid() is null or p_business in (select public.shareholder_business_ids())) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  select b.ownership_basis, b.shares_in_issue into basis, iss from public.businesses b where b.id = p_business;
  see_all := auth.uid() is null or public.is_owner() or public.sh_perm(p_business, 'register');
  return query
  with o as (select * from public.business_owners bo where bo.business_id = p_business and bo.status <> 'exited'),
  cap as (select c.owner_id oid, sum(c.amount) amt from public.owner_capital c join o on o.id = c.owner_id where c.status = 'active' group by 1),
  tc as (select coalesce(sum(amt), 0) t from cap),
  ts as (select coalesce(iss, nullif(sum(o.shares), 0)) t from o),
  dr as (select d.owner_id oid, sum(d.amount) amt from public.owner_drawings d join o on o.id = d.owner_id where d.status = 'active' and d.kind = 'profit_share' group by 1),
  dv as (select a.owner_id oid, sum(p.amount) amt from public.dividend_payments p join public.dividend_allocations a on a.id = p.allocation_id join o on o.id = a.owner_id where p.status = 'paid' group by 1),
  ln as (select d.owner_id oid, sum(d.amount - d.paid) amt from public.debts d join o on o.id = d.owner_id where d.direction = 'we_owe' and d.status = 'open' group by 1)
  select o.id, o.full_name, o.is_ceo, o.shareholder_role, o.status,
    round(case basis when 'stated' then coalesce(o.ownership_pct, 0) / 100
                     when 'shares' then case when (select t from ts) > 0 then coalesce(o.shares, 0) / (select t from ts) else 0 end
                     else case when (select t from tc) > 0 then coalesce(cap.amt, 0) / (select t from tc) else 0 end end, 6),
    o.shares, coalesce(cap.amt, 0), coalesce(dr.amt, 0) + coalesce(dv.amt, 0), coalesce(ln.amt, 0),
    o.user_id is not null and o.user_id = auth.uid()
  from o left join cap on cap.oid = o.id left join dr on dr.oid = o.id left join dv on dv.oid = o.id left join ln on ln.oid = o.id
  where see_all or o.user_id = auth.uid()
  order by o.is_ceo desc, o.created_at;
end $$;

-- CEO's attributable share of each business (no owners recorded = wholly the CEO's).
create or replace function public.ceo_ownership()
returns table(business_id uuid, business_name text, pct numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  return query
  select b.id, b.name, case when exists (select 1 from public.business_owners o where o.business_id = b.id and o.status <> 'exited')
      then coalesce((select x.pct from public.business_ownership(b.id) x where x.is_ceo limit 1), 0) else 1 end
  from public.businesses b order by b.sort_order;
end $$;

-- =========================================================================================
-- 7. Dividends: declare -> CEO approval -> payments. Never automatic.
-- =========================================================================================
create table if not exists public.dividend_declarations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  period_from date not null, period_to date not null,
  accounting_profit numeric not null,
  cash_available numeric not null check (cash_available >= 0),
  total_pool numeric not null check (total_pool > 0),
  allocated_pct numeric not null default 0,
  declared_on date not null default current_date,
  status text not null default 'declared' check (status in ('declared','approved','cancelled')),
  resolution text, note text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  approved_by uuid, approved_at timestamptz,
  cancelled_by uuid, cancelled_at timestamptz, cancel_reason text,
  check (period_to >= period_from),
  check (total_pool <= cash_available)
);
create table if not exists public.dividend_allocations (
  id uuid primary key default gen_random_uuid(),
  declaration_id uuid not null references public.dividend_declarations(id),
  owner_id uuid not null references public.business_owners(id),
  pct numeric not null, amount numeric not null,
  unique (declaration_id, owner_id)
);
create table if not exists public.dividend_payments (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null references public.dividend_allocations(id),
  paid_on date not null, amount numeric not null check (amount > 0),
  method text, reference text, note text,
  status text not null default 'paid' check (status in ('paid','reversed')),
  recorded_by uuid default auth.uid(), recorded_at timestamptz not null default now(),
  reversed_reason text, reversed_at timestamptz, reversed_by uuid
);
alter table public.dividend_declarations enable row level security;
alter table public.dividend_allocations enable row level security;
alter table public.dividend_payments enable row level security;
drop policy if exists dd_owner on public.dividend_declarations;
create policy dd_owner on public.dividend_declarations for select to authenticated using (public.is_owner());
drop policy if exists dd_sh on public.dividend_declarations;
create policy dd_sh on public.dividend_declarations for select to authenticated using (status = 'approved' and business_id in (select public.shareholder_business_ids()));
drop policy if exists da_owner on public.dividend_allocations;
create policy da_owner on public.dividend_allocations for select to authenticated using (public.is_owner());
drop policy if exists da_sh on public.dividend_allocations;
create policy da_sh on public.dividend_allocations for select to authenticated using (exists (select 1 from public.business_owners o join public.dividend_declarations d on d.id = declaration_id
  where o.id = owner_id and o.user_id = auth.uid() and d.status = 'approved' and o.business_id in (select public.shareholder_business_ids())));
drop policy if exists dp_owner on public.dividend_payments;
create policy dp_owner on public.dividend_payments for select to authenticated using (public.is_owner());
drop policy if exists dp_sh on public.dividend_payments;
create policy dp_sh on public.dividend_payments for select to authenticated using (exists (select 1 from public.dividend_allocations a join public.business_owners o on o.id = a.owner_id
  where a.id = allocation_id and o.user_id = auth.uid() and o.business_id in (select public.shareholder_business_ids())));
drop trigger if exists trg_no_delete on public.dividend_declarations;
create trigger trg_no_delete before delete on public.dividend_declarations for each row execute function public.forbid_delete();
drop trigger if exists trg_no_delete on public.dividend_allocations;
create trigger trg_no_delete before delete on public.dividend_allocations for each row execute function public.forbid_delete();
drop trigger if exists trg_no_delete on public.dividend_payments;
create trigger trg_no_delete before delete on public.dividend_payments for each row execute function public.forbid_delete();

create or replace function public.declare_dividend(p_business uuid, p_from date, p_to date, p_cash_available numeric, p_pool numeric, p_resolution text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_profit numeric; v_alloc numeric;
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  if p_pool is null or p_pool <= 0 then raise exception 'Enter the dividend amount.'; end if;
  if p_cash_available is null or p_pool > p_cash_available then raise exception 'The dividend cannot be more than the cash confirmed as available.'; end if;
  v_profit := (public.pnl_statement(p_business, p_from, p_to)->>'net')::numeric;
  insert into public.dividend_declarations (business_id, period_from, period_to, accounting_profit, cash_available, total_pool, resolution, note)
  values (p_business, p_from, p_to, v_profit, p_cash_available, p_pool, nullif(trim(p_resolution), ''), nullif(trim(p_note), '')) returning id into v_id;
  insert into public.dividend_allocations (declaration_id, owner_id, pct, amount)
  select v_id, x.owner_id, x.pct, round(p_pool * x.pct, 2) from public.business_ownership(p_business) x where x.status = 'active' and x.pct > 0;
  select coalesce(sum(pct), 0) into v_alloc from public.dividend_allocations where declaration_id = v_id;
  if v_alloc = 0 then raise exception 'No shareholder percentages are set for this business yet.'; end if;
  update public.dividend_declarations set allocated_pct = v_alloc where id = v_id;
  return v_id;
end $$;

create or replace function public.approve_dividend(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  update public.dividend_declarations set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_id and status = 'declared';
  if not found then raise exception 'Only a declared (not yet approved) dividend can be approved.'; end if;
end $$;

create or replace function public.cancel_dividend(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  if exists (select 1 from public.dividend_payments p join public.dividend_allocations a on a.id = p.allocation_id where a.declaration_id = p_id and p.status = 'paid') then
    raise exception 'Reverse the payments already recorded before cancelling.'; end if;
  update public.dividend_declarations set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = p_reason where id = p_id and status <> 'cancelled';
end $$;

create or replace function public.record_dividend_payment(p_allocation uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_status text; v_amt numeric; v_paid numeric;
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  select d.status, a.amount into v_status, v_amt from public.dividend_allocations a join public.dividend_declarations d on d.id = a.declaration_id where a.id = p_allocation for update of a;
  if v_status is distinct from 'approved' then raise exception 'Payments can only be recorded after the dividend is approved.'; end if;
  select coalesce(sum(amount), 0) into v_paid from public.dividend_payments where allocation_id = p_allocation and status = 'paid';
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount paid.'; end if;
  if p_amount > v_amt - v_paid + 0.004 then raise exception 'That is more than the % still owed on this allocation.', round(v_amt - v_paid, 2); end if;
  insert into public.dividend_payments (allocation_id, paid_on, amount, method, reference, note)
  values (p_allocation, coalesce(p_paid_on, current_date), p_amount, nullif(trim(p_method), ''), nullif(trim(p_reference), ''), nullif(trim(p_note), '')) returning id into v_id;
  return v_id;
end $$;

create or replace function public.reverse_dividend_payment(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  update public.dividend_payments set status = 'reversed', reversed_reason = p_reason, reversed_at = now(), reversed_by = auth.uid() where id = p_id and status = 'paid';
  if not found then raise exception 'Payment not found or already reversed.'; end if;
end $$;
revoke all on function public.declare_dividend(uuid, date, date, numeric, numeric, text, text) from public, anon;
revoke all on function public.approve_dividend(uuid) from public, anon;
revoke all on function public.cancel_dividend(uuid, text) from public, anon;
revoke all on function public.record_dividend_payment(uuid, numeric, date, text, text, text) from public, anon;
revoke all on function public.reverse_dividend_payment(uuid, text) from public, anon;
grant execute on function public.declare_dividend(uuid, date, date, numeric, numeric, text, text) to authenticated;
grant execute on function public.approve_dividend(uuid) to authenticated;
grant execute on function public.cancel_dividend(uuid, text) to authenticated;
grant execute on function public.record_dividend_payment(uuid, numeric, date, text, text, text) to authenticated;
grant execute on function public.reverse_dividend_payment(uuid, text) to authenticated;

-- =========================================================================================
-- 8. Cash and bank balances (entered from statements; never presented as profit)
-- =========================================================================================
create table if not exists public.business_cash_balances (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  as_of date not null,
  cash numeric not null default 0, bank numeric not null default 0, momo numeric not null default 0,
  note text, recorded_by uuid default auth.uid(), recorded_at timestamptz not null default now(),
  unique (business_id, as_of)
);
alter table public.business_cash_balances enable row level security;
drop policy if exists bcb_owner_read on public.business_cash_balances;
create policy bcb_owner_read on public.business_cash_balances for select to authenticated using (public.is_owner());
drop policy if exists bcb_owner_ins on public.business_cash_balances;
create policy bcb_owner_ins on public.business_cash_balances for insert to authenticated with check (public.is_owner());
drop policy if exists bcb_owner_upd on public.business_cash_balances;
create policy bcb_owner_upd on public.business_cash_balances for update to authenticated using (public.is_owner()) with check (public.is_owner());
drop trigger if exists trg_no_delete on public.business_cash_balances;
create trigger trg_no_delete before delete on public.business_cash_balances for each row execute function public.forbid_delete();

-- =========================================================================================
-- 9. Announcements, meeting papers and documents (per business)
-- =========================================================================================
create table if not exists public.shareholder_announcements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  kind text not null default 'update' check (kind in ('update','expansion','investment','financial','meeting_notice','agenda','minutes','resolution')),
  title text not null, body text, meeting_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz,
  withdrawn_at timestamptz, withdrawn_reason text
);
create table if not exists public.shareholder_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  kind text not null default 'other' check (kind in ('annual_report','financial_statement','business_plan','investment_proposal','shareholder_agreement','minutes','resolution','other')),
  title text not null, period_label text,
  file_path text not null unique, file_name text, mime text, size_bytes bigint,
  uploaded_by uuid default auth.uid(), uploaded_at timestamptz not null default now(),
  withdrawn_at timestamptz, withdrawn_reason text
);
alter table public.shareholder_announcements enable row level security;
alter table public.shareholder_documents enable row level security;
drop policy if exists sa_owner on public.shareholder_announcements;
create policy sa_owner on public.shareholder_announcements for select to authenticated using (public.is_owner());
drop policy if exists sa_owner_ins on public.shareholder_announcements;
create policy sa_owner_ins on public.shareholder_announcements for insert to authenticated with check (public.is_owner());
drop policy if exists sa_owner_upd on public.shareholder_announcements;
create policy sa_owner_upd on public.shareholder_announcements for update to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists sa_sh on public.shareholder_announcements;
create policy sa_sh on public.shareholder_announcements for select to authenticated using (withdrawn_at is null and business_id in (select public.shareholder_business_ids()));
drop policy if exists sd_owner on public.shareholder_documents;
create policy sd_owner on public.shareholder_documents for select to authenticated using (public.is_owner());
drop policy if exists sd_owner_ins on public.shareholder_documents;
create policy sd_owner_ins on public.shareholder_documents for insert to authenticated with check (public.is_owner());
drop policy if exists sd_owner_upd on public.shareholder_documents;
create policy sd_owner_upd on public.shareholder_documents for update to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists sd_sh on public.shareholder_documents;
create policy sd_sh on public.shareholder_documents for select to authenticated using (withdrawn_at is null and public.sh_perm(business_id, 'documents') and business_id in (select public.shareholder_business_ids()));
drop trigger if exists trg_no_delete on public.shareholder_announcements;
create trigger trg_no_delete before delete on public.shareholder_announcements for each row execute function public.forbid_delete();
drop trigger if exists trg_no_delete on public.shareholder_documents;
create trigger trg_no_delete before delete on public.shareholder_documents for each row execute function public.forbid_delete();

insert into storage.buckets (id, name, public) values ('shareholder-docs', 'shareholder-docs', false) on conflict (id) do nothing;
drop policy if exists "shdocs owner all" on storage.objects;
create policy "shdocs owner all" on storage.objects for all to authenticated using (bucket_id = 'shareholder-docs' and public.is_owner()) with check (bucket_id = 'shareholder-docs' and public.is_owner());
drop policy if exists "shdocs shareholder read" on storage.objects;
create policy "shdocs shareholder read" on storage.objects for select to authenticated using (bucket_id = 'shareholder-docs' and exists (
  select 1 from public.shareholder_documents d where d.file_path = storage.objects.name and d.withdrawn_at is null
    and public.sh_perm(d.business_id, 'documents') and d.business_id in (select public.shareholder_business_ids())));

-- =========================================================================================
-- 10. Shareholder activity log (logins, statement views and downloads)
-- =========================================================================================
create table if not exists public.shareholder_access_log (
  id bigserial primary key,
  user_id uuid not null default auth.uid(),
  business_id uuid references public.businesses(id),
  action text not null check (action in ('login','view','download')),
  detail text, at timestamptz not null default now()
);
alter table public.shareholder_access_log enable row level security;
drop policy if exists sal_owner on public.shareholder_access_log;
create policy sal_owner on public.shareholder_access_log for select to authenticated using (public.is_owner());
create or replace function public.log_shareholder_event(p_business uuid, p_action text, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_shareholder() or public.is_owner() then return; end if;
  if p_business is not null and p_business not in (select public.shareholder_business_ids()) then return; end if;
  insert into public.shareholder_access_log (user_id, business_id, action, detail) values (auth.uid(), p_business, p_action, left(p_detail, 300));
end $$;
revoke all on function public.log_shareholder_event(uuid, text, text) from public, anon;
grant execute on function public.log_shareholder_event(uuid, text, text) to authenticated;

-- =========================================================================================
-- 11. Shareholder overview: liabilities, cash, dividends, retained earnings (server-side)
-- =========================================================================================
create or replace function public.shareholder_overview(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb; v_first date; v_net numeric; v_div numeric; v_ps numeric; cb record;
begin
  if not (public.is_owner() or p_business in (select public.shareholder_business_ids())) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select min(txn_date) into v_first from public.transactions where business_id = p_business and status <> 'voided';
  v_net := coalesce((public.pnl_statement(p_business, coalesce(v_first, current_date), (now() at time zone 'Africa/Accra')::date)->>'net')::numeric, 0);
  select coalesce(sum(total_pool), 0) into v_div from public.dividend_declarations where business_id = p_business and status = 'approved';
  select coalesce(sum(d.amount), 0) into v_ps from public.owner_drawings d join public.business_owners o on o.id = d.owner_id where o.business_id = p_business and d.kind = 'profit_share' and d.status = 'active';
  select * into cb from public.business_cash_balances where business_id = p_business order by as_of desc limit 1;
  select jsonb_build_object(
    'net_profit_all_time', v_net,
    'dividends_declared', v_div,
    'profit_shares_before_dividends', v_ps,
    'retained_earnings', round(v_net - v_div - v_ps, 2),
    'dividends_paid', (select coalesce(sum(p.amount), 0) from public.dividend_payments p join public.dividend_allocations a on a.id = p.allocation_id join public.dividend_declarations d on d.id = a.declaration_id where d.business_id = p_business and d.status = 'approved' and p.status = 'paid'),
    'cash', case when cb.id is null then null else jsonb_build_object('as_of', cb.as_of, 'cash', cb.cash, 'bank', cb.bank, 'momo', cb.momo, 'total', cb.cash + cb.bank + cb.momo) end,
    'creditors', (select coalesce(sum(amount - paid), 0) from public.debts where business_id = p_business and direction = 'we_owe' and status = 'open' and owner_id is null),
    'shareholder_loans', (select coalesce(sum(amount - paid), 0) from public.debts where business_id = p_business and direction = 'we_owe' and status = 'open' and owner_id is not null),
    'debtors', (select coalesce(sum(amount - paid), 0) from public.debts where business_id = p_business and direction = 'owed_to_us' and status = 'open'),
    'my', (select coalesce(jsonb_agg(jsonb_build_object('declaration_id', d.id, 'declared_on', d.declared_on, 'period_from', d.period_from, 'period_to', d.period_to,
              'pool', d.total_pool, 'pct', a.pct, 'amount', a.amount, 'allocation_id', a.id,
              'paid', (select coalesce(sum(p.amount), 0) from public.dividend_payments p where p.allocation_id = a.id and p.status = 'paid')) order by d.declared_on desc), '[]'::jsonb)
           from public.dividend_allocations a join public.dividend_declarations d on d.id = a.declaration_id join public.business_owners o on o.id = a.owner_id
           where d.business_id = p_business and d.status = 'approved' and o.user_id = auth.uid())
  ) into r;
  r := r || jsonb_build_object('dividends_unpaid', round((r->>'dividends_declared')::numeric - (r->>'dividends_paid')::numeric, 2));
  r := r || jsonb_build_object('liabilities_total', round((r->>'creditors')::numeric + (r->>'shareholder_loans')::numeric + (r->>'dividends_unpaid')::numeric, 2));
  return r;
end $$;
revoke all on function public.shareholder_overview(uuid) from public, anon;
revoke all on function public.business_ownership(uuid) from public, anon;
revoke all on function public.ceo_ownership() from public, anon;
grant execute on function public.shareholder_overview(uuid) to authenticated;
grant execute on function public.business_ownership(uuid) to authenticated, service_role;
grant execute on function public.ceo_ownership() to authenticated;

-- =========================================================================================
-- 12. Staff can add a new debtor (recorded under their name); staff lists only show their businesses
-- =========================================================================================
create or replace function public.staff_add_debtor(p_business uuid, p_party text, p_phone text, p_amount numeric, p_description text, p_due date, p_customer uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_who text;
begin
  if not public.is_active_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_business is null or not public.can_use_business(p_business) then raise exception 'Choose a business you work for.'; end if;
  if coalesce(trim(p_party), '') = '' then raise exception 'Enter the name of the person who owes.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount owed.'; end if;
  insert into public.debts (direction, business_id, party, phone, description, amount, paid, start_date, due_date, status, created_by, customer_id)
  values ('owed_to_us', p_business, trim(p_party), nullif(trim(p_phone), ''), nullif(trim(p_description), ''), round(p_amount, 2), 0,
          (now() at time zone 'Africa/Accra')::date, p_due, 'open', auth.uid(), p_customer)
  returning id into v_id;
  select full_name into v_who from public.profiles where id = auth.uid();
  perform public.notify_owners('debt_added', 'New debtor added', coalesce(v_who, 'A staff member') || ' recorded that ' || trim(p_party) || ' owes GH₵' || to_char(p_amount, 'FM999,999,990.00'), '/owner/debts');
  return v_id;
end $$;
revoke all on function public.staff_add_debtor(uuid, text, text, numeric, text, date, uuid) from public, anon;
grant execute on function public.staff_add_debtor(uuid, text, text, numeric, text, date, uuid) to authenticated;

create or replace function public.debtors_list()
returns table(source text, item_id uuid, customer_id uuid, party text, phone text, description text, business_name text,
              amount numeric, paid numeric, outstanding numeric, since date, due_date date, recorded_by text)
language sql stable security definer set search_path = public as $$
  select 'debt', d.id, d.customer_id, d.party, coalesce(d.phone, c.phone), d.description, b.name,
         d.amount, d.paid, d.amount - d.paid, d.start_date, d.due_date,
         coalesce(case when p.role = 'owner' then 'CEO' else p.full_name end, t.employee_name)
    from public.debts d
    left join public.customers c on c.id = d.customer_id
    left join public.businesses b on b.id = d.business_id
    left join public.profiles p on p.id = d.created_by
    left join public.transactions t on t.id = d.source_txn_id
    where d.direction = 'owed_to_us' and d.status = 'open' and d.amount - d.paid > 0.004 and public.is_active_user()
      and (d.business_id is null or public.can_use_business(d.business_id))
  union all
  select 'project', ps.id, pc.customer_id, coalesce(c.name, ps.student_name), c.phone,
         'Project work ' || ps.project_code || coalesce(': ' || left(ps.topic, 80), ''), 'LeoPrints',
         ps.amount_charged, ps.paid, ps.remaining, ps.date_agreed, null::date, ps.employee_name
    from public.project_status ps join public.project_contracts pc on pc.id = ps.id
    left join public.customers c on c.id = pc.customer_id
    where ps.remaining > 0 and public.is_active_user() and public.can_use_group('leo_ahema')
  union all
  select 'delivery', o.id, o.customer_id, o.customer_name, o.phone, 'Delivery ' || o.reference || ' (delivered, not paid)', o.business_name,
         o.amount, 0, o.amount, (o.delivered_at at time zone 'Africa/Accra')::date, null::date, coalesce(o.delivered_by_name, o.created_by_name)
    from public.delivery_orders o
    where o.status = 'delivered' and public.is_active_user() and public.can_use_business(o.business_id);
$$;

-- =========================================================================================
-- 13. Monthly statement emails (log; one email per shareholder per month)
-- =========================================================================================
create table if not exists public.statement_emails (
  id uuid primary key default gen_random_uuid(),
  month date not null, business_id uuid not null references public.businesses(id), owner_id uuid not null references public.business_owners(id),
  email text, status text not null check (status in ('sent','failed','skipped')), error text,
  sent_at timestamptz not null default now(),
  unique (month, owner_id)
);
alter table public.statement_emails enable row level security;
drop policy if exists se_owner on public.statement_emails;
create policy se_owner on public.statement_emails for select to authenticated using (public.is_owner());

-- =========================================================================================
-- 14. Audit trail on every ownership and shareholder table
-- =========================================================================================
do $$ declare t text; begin
  foreach t in array array['business_owners','owner_capital','owner_drawings','capital_items','dividend_declarations','dividend_allocations','dividend_payments',
                           'business_cash_balances','shareholder_announcements','shareholder_documents','user_business_access','ownership_changes'] loop
    execute format('drop trigger if exists trg_audit_%1$s on public.%1$I', t);
    execute format('create trigger trg_audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.audit_trigger()', t);
  end loop;
end $$;

-- Added after first apply (16 Dec): one shareholder login may cover several businesses, so the
-- login ID is unique per business rather than across the whole table. (Applied live.)
alter table public.business_owners drop constraint if exists business_owners_login_code_key;
create unique index if not exists business_owners_biz_login_code on public.business_owners (business_id, login_code) where login_code is not null;
