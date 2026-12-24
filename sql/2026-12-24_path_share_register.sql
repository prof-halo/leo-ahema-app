-- PATH GROUP LIMITED: live company profile and shareholder register (Dec 24 2026).
--
-- One source of truth: share_transactions is an append-only ledger. business_owners.shares and
-- businesses.shares_in_issue (already read by share value, dividends, statements and the shareholder app)
-- are kept equal to the ledger by triggers, so no screen can disagree with the register.
--   * issue / allotment : total shares in issue goes up, everyone's % is worked out again
--   * transfer          : total stays the same, shares (and the capital paid up on them) move
--   * correction        : a reversing entry; the original line is never edited or removed
-- Shareholder loans stay in public.debts and never touch this file's tables.
-- Dividends already declared keep the % and amounts fixed when they were declared (dividend_allocations).
--
-- Additive: deletes nothing and changes no existing figure. Safe to run more than once;
-- if you run it again, run 2026-12-24_ownership_registers.sql again after it.
begin;

-- =========================================================================================
-- 1. Tables
-- =========================================================================================
alter table public.businesses add column if not exists share_register boolean not null default false;

create table if not exists public.company_profiles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id),
  registered_name text,
  incorporated_on date,
  registered_address text,
  business_activities text,
  ceo_name text,
  directors text[] not null default '{}',
  company_secretary text,
  authorized_shares bigint check (authorized_shares is null or authorized_shares > 0),
  nominal_value numeric(12,4) check (nominal_value is null or nominal_value >= 0),
  records_reference text,                       -- where the supporting records are kept
  version int not null default 1,
  verified_at timestamptz, verified_by uuid, verified_by_name text, verified_ref text,
  updated_at timestamptz not null default now(), updated_by uuid, updated_by_name text
);

create table if not exists public.share_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  entry_no int not null,
  reference text not null,
  kind text not null check (kind in ('opening','issue','allotment','transfer','correction')),
  from_owner uuid references public.business_owners(id), from_name text,
  to_owner uuid references public.business_owners(id), to_name text,
  shares bigint not null check (shares > 0 and shares <= 1000000000),
  amount numeric(14,2) not null default 0 check (amount >= 0),      -- issue: paid to the company; transfer: price between the two people
  paid_up numeric(14,2) not null default 0 check (paid_up >= 0),    -- share capital that goes with these shares
  effective_date date not null,
  document_ref text,
  document_id uuid references public.shareholder_documents(id),
  note text,
  reverses_id uuid unique references public.share_transactions(id), -- a line can be corrected once
  client_key uuid not null unique,                                  -- a double tap or retry saves once
  recorded_by uuid, recorded_by_name text, recorded_at timestamptz not null default now(),
  verified_at timestamptz, verified_by uuid, verified_by_name text, verified_ref text,
  unique (business_id, entry_no),
  check (from_owner is distinct from to_owner),
  check ((kind in ('opening','issue','allotment') and from_owner is null and to_owner is not null and reverses_id is null)
      or (kind = 'transfer' and from_owner is not null and to_owner is not null and reverses_id is null)
      or (kind = 'correction' and reverses_id is not null and coalesce(trim(note), '') <> ''))
);
create index if not exists share_txn_from_idx on public.share_transactions (from_owner);
create index if not exists share_txn_to_idx on public.share_transactions (to_owner);

alter table public.owner_capital add column if not exists share_txn_id uuid references public.share_transactions(id);
alter table public.owner_capital add column if not exists client_key uuid;
create unique index if not exists owner_capital_client_key on public.owner_capital (client_key) where client_key is not null;

-- People the CEO has authorised to keep the register. Empty by default: nobody but the CEO.
create table if not exists public.share_register_admins (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  granted_by uuid, granted_at timestamptz not null default now(),
  revoked_by uuid, revoked_at timestamptz
);
create unique index if not exists share_admin_one_live on public.share_register_admins (business_id, user_id) where revoked_at is null;

-- One small row per business that changes whenever the register does. Open screens listen to it and reload.
-- It carries no shareholder data.
create table if not exists public.share_register_state (
  business_id uuid primary key references public.businesses(id),
  version bigint not null default 1,
  changed_at timestamptz not null default now()
);

alter table public.shareholder_documents drop constraint if exists shareholder_documents_kind_check;
alter table public.shareholder_documents add constraint shareholder_documents_kind_check check (kind in
  ('annual_report','financial_statement','business_plan','investment_proposal','shareholder_agreement','minutes','resolution','other',
   'registration','constitution','share_document'));

-- =========================================================================================
-- 2. Who may see and who may change
-- =========================================================================================
create or replace function public.share_holding(p_owner uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when to_owner = p_owner then shares else -shares end), 0)::bigint
  from public.share_transactions where to_owner = p_owner or from_owner = p_owner;
$$;
create or replace function public.share_paid_up(p_owner uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when to_owner = p_owner then paid_up else -paid_up end), 0)
  from public.share_transactions where to_owner = p_owner or from_owner = p_owner;
$$;
/** Shares in issue at a date (null = now). */
create or replace function public.shares_issued(p_business uuid, p_asof date default null)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when from_owner is null then shares when to_owner is null then -shares else 0 end), 0)::bigint
  from public.share_transactions where business_id = p_business and (p_asof is null or effective_date <= p_asof);
$$;

/** The CEO, or an active account the CEO has authorised for this business. */
create or replace function public.can_manage_shares(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (public.is_owner() or (
    exists (select 1 from public.share_register_admins a where a.business_id = p_business and a.user_id = auth.uid() and a.revoked_at is null)
    and (public.is_active_user() or exists (select 1 from public.business_owners o where o.user_id = auth.uid() and o.active and o.status = 'active'))));
$$;
/** Managers, the business's Chief Accountant, and signed-in shareholders who hold shares in this business now
    (unless the CEO has switched the register off for that person). Staff accounts: no. */
create or replace function public.can_view_share_register(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.businesses b where b.id = p_business and b.share_register)
    and (public.can_manage_shares(p_business) or public.is_accountant_for(p_business) or exists (
      select 1 from public.business_owners o where o.business_id = p_business and o.user_id = auth.uid()
        and o.active and o.status = 'active' and coalesce(o.can_view_register, true) and coalesce(o.shares, 0) > 0));
$$;

alter table public.company_profiles enable row level security;
alter table public.share_transactions enable row level security;
alter table public.share_register_admins enable row level security;
alter table public.share_register_state enable row level security;
-- Read only for everyone: every write goes through the checked functions below, the CEO's included.
revoke all on public.company_profiles, public.share_transactions, public.share_register_admins, public.share_register_state from anon, authenticated;
grant select on public.company_profiles, public.share_transactions, public.share_register_admins, public.share_register_state to authenticated;
drop policy if exists cp_read on public.company_profiles;
create policy cp_read on public.company_profiles for select to authenticated using (public.can_view_share_register(business_id));
drop policy if exists st_read on public.share_transactions;
create policy st_read on public.share_transactions for select to authenticated using (public.can_view_share_register(business_id));
drop policy if exists sra_read on public.share_register_admins;
create policy sra_read on public.share_register_admins for select to authenticated using (public.is_owner());
drop policy if exists srs_read on public.share_register_state;
create policy srs_read on public.share_register_state for select to authenticated using (public.can_view_share_register(business_id));

-- Authorised administrators may add and open supporting documents of that business (never remove them).
drop policy if exists sd_mgr_read on public.shareholder_documents;
create policy sd_mgr_read on public.shareholder_documents for select to authenticated using (withdrawn_at is null and public.can_manage_shares(business_id));
drop policy if exists sd_mgr_ins on public.shareholder_documents;
create policy sd_mgr_ins on public.shareholder_documents for insert to authenticated with check (public.can_manage_shares(business_id) and withdrawn_at is null and file_path like business_id::text || '/%');
drop policy if exists "shdocs manager insert" on storage.objects;
create policy "shdocs manager insert" on storage.objects for insert to authenticated with check (bucket_id = 'shareholder-docs'
  and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and public.can_manage_shares(b.id)));
drop policy if exists "shdocs manager read" on storage.objects;
create policy "shdocs manager read" on storage.objects for select to authenticated using (bucket_id = 'shareholder-docs'
  and exists (select 1 from public.shareholder_documents d where d.file_path = storage.objects.name and d.withdrawn_at is null and public.can_manage_shares(d.business_id)));

-- =========================================================================================
-- 3. Opening position from the PATH workbook (only once; stops if anything does not add up)
--    One line per recorded capital payment at GHS 50 a share. The dates are the payment dates in the workbook,
--    so every line starts as "not verified".
-- =========================================================================================
do $$
declare b public.businesses; v_no int := 0; r record; v_id uuid; v_bad text;
begin
  select * into b from public.businesses where brand_group = 'path' and ownership_basis = 'shares' order by created_at limit 1;
  if b.id is null then raise exception 'PATH Group Limited was not found.'; end if;
  if not exists (select 1 from public.share_transactions where business_id = b.id) then
    for r in select c.id cid, c.owner_id, c.amount, c.contributed_on, c.reference, o.full_name
             from public.owner_capital c join public.business_owners o on o.id = c.owner_id
             where o.business_id = b.id and c.status = 'active' order by c.contributed_on, o.is_ceo desc, c.reference, o.created_at loop
      if r.amount % 50 <> 0 then raise exception 'Capital entry % is not a whole number of GHS 50 shares.', r.reference; end if;
      v_no := v_no + 1;
      insert into public.share_transactions (business_id, entry_no, reference, kind, to_owner, to_name, shares, amount, paid_up, effective_date, document_ref, note, client_key, recorded_by_name)
      values (b.id, v_no, 'PTH-SH-' || lpad(v_no::text, 4, '0'), 'opening', r.owner_id, r.full_name, (r.amount / 50)::bigint, r.amount, r.amount, r.contributed_on,
        r.reference, 'Provisional: from the PATH Group LTD workbook at GHS 50 a share. The date is the capital payment date in the workbook, not a confirmed share issue date.',
        gen_random_uuid(), 'Workbook import') returning id into v_id;
      update public.owner_capital set share_txn_id = v_id where id = r.cid;
    end loop;
    select string_agg(format('%s: register %s, records %s', o.full_name, public.share_holding(o.id), coalesce(o.shares, 0)), '; ') into v_bad
      from public.business_owners o where o.business_id = b.id and coalesce(o.shares, 0) <> public.share_holding(o.id);
    if v_bad is not null then raise exception 'Opening shares do not match the shareholder records (%).', v_bad; end if;
    if b.shares_in_issue is distinct from public.shares_issued(b.id) then
      raise exception 'Opening shares (%) do not match the shares in issue (%).', public.shares_issued(b.id), b.shares_in_issue; end if;
  end if;
  update public.businesses set share_register = true where id = b.id and not share_register;
  -- Only what is already known. Registration number, incorporation date, address, directors and authorised shares stay empty.
  insert into public.company_profiles (business_id, registered_name, business_activities, ceo_name, nominal_value, updated_by_name)
  values (b.id, 'PATH GROUP LIMITED', 'Wi-Fi hotspot internet services', (select full_name from public.business_owners where business_id = b.id and is_ceo limit 1), 50, 'Workbook import')
  on conflict (business_id) do nothing;
  insert into public.share_register_state (business_id) values (b.id) on conflict (business_id) do nothing;
end $$;

-- =========================================================================================
-- 4. Integrity guards (these hold for every route into the database, the CEO's screens included)
-- =========================================================================================
create or replace function public.guard_share_transactions()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Share register entries cannot be deleted. Record a correction instead.' using errcode = '42501'; end if;
  if (to_jsonb(new) - array['verified_at','verified_by','verified_by_name','verified_ref']) is distinct from (to_jsonb(old) - array['verified_at','verified_by','verified_by_name','verified_ref'])
     or old.verified_at is not null then
    raise exception 'Share register entries cannot be changed. Record a correction instead.' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists trg_guard_share_txn on public.share_transactions;
create trigger trg_guard_share_txn before update or delete on public.share_transactions for each row execute function public.guard_share_transactions();

create or replace function public.guard_registered_shares()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_reg boolean;
begin
  select share_register into v_reg from public.businesses where id = new.business_id;
  if tg_op = 'UPDATE' and new.business_id <> old.business_id and exists (select 1 from public.share_transactions where from_owner = new.id or to_owner = new.id) then
    raise exception 'This shareholder has share register entries and cannot be moved to another business.'; end if;
  if not coalesce(v_reg, false) then return new; end if;
  if (tg_op = 'INSERT' or new.shares is distinct from old.shares) and coalesce(new.shares, 0) <> public.share_holding(new.id) then
    raise exception 'Shares can only change through the share register: record an issue, a transfer or a correction there.' using errcode = '42501'; end if;
  if new.status = 'exited' and public.share_holding(new.id) > 0 and (tg_op = 'INSERT' or old.status <> 'exited') then
    raise exception '% still holds % shares. Transfer them before marking this shareholder as exited.', new.full_name, public.share_holding(new.id); end if;
  return new;
end $$;
drop trigger if exists trg_guard_registered_shares on public.business_owners;
create trigger trg_guard_registered_shares before insert or update on public.business_owners for each row execute function public.guard_registered_shares();

create or replace function public.guard_registered_business()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.share_register then
    if not new.share_register or new.ownership_basis <> 'shares' then raise exception 'This business keeps a share register, so its ownership follows shares.' using errcode = '42501'; end if;
    if new.shares_in_issue is distinct from old.shares_in_issue and new.shares_in_issue is distinct from public.shares_issued(new.id) then
      raise exception 'Shares in issue can only change through the share register.' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_registered_business on public.businesses;
create trigger trg_guard_registered_business before update on public.businesses for each row execute function public.guard_registered_business();

create or replace function public.guard_registered_capital()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_reg boolean; v_max numeric; v_used numeric;
begin
  select b.share_register into v_reg from public.business_owners o join public.businesses b on b.id = o.business_id where o.id = new.owner_id;
  if not coalesce(v_reg, false) then return new; end if;
  if tg_op = 'INSERT' then
    if new.share_txn_id is not null then
      select paid_up into v_max from public.share_transactions where id = new.share_txn_id and to_owner = new.owner_id and reverses_id is null;
      select coalesce(sum(amount), 0) into v_used from public.owner_capital where share_txn_id = new.share_txn_id and status = 'active';
      if v_max is null or v_used + new.amount > v_max then raise exception 'This capital does not match its share entry.'; end if;
    end if;
    return new;
  end if;
  if (to_jsonb(new) - array['status','reversed_reason','reversed_at','reversed_by']) is distinct from (to_jsonb(old) - array['status','reversed_reason','reversed_at','reversed_by'])
     or old.status = 'reversed' then
    raise exception 'Capital entries cannot be changed. Reverse the entry and record it again.' using errcode = '42501'; end if;
  if new.status = 'reversed' and new.share_txn_id is not null and not exists (select 1 from public.share_transactions where reverses_id = new.share_txn_id) then
    raise exception 'This capital was paid for shares. Correct the share entry in the share register instead, and the capital follows.'; end if;
  return new;
end $$;
drop trigger if exists trg_guard_registered_capital on public.owner_capital;
create trigger trg_guard_registered_capital before insert or update on public.owner_capital for each row execute function public.guard_registered_capital();

-- Tell open screens that something changed.
create or replace function public.bump_share_register()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_biz uuid;
begin
  if tg_table_name = 'owner_capital' then select business_id into v_biz from public.business_owners where id = new.owner_id;
  else v_biz := new.business_id; end if;
  update public.share_register_state set version = version + 1, changed_at = clock_timestamp() where business_id = v_biz;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['share_transactions','company_profiles','owner_capital','business_owners','shareholder_documents'] loop
    execute format('drop trigger if exists trg_bump_register on public.%I', t);
    execute format('create trigger trg_bump_register after insert or update on public.%I for each row execute function public.bump_share_register()', t);
  end loop;
  foreach t in array array['share_transactions','company_profiles','share_register_admins'] loop
    execute format('drop trigger if exists trg_audit_%1$s on public.%1$I', t);
    execute format('create trigger trg_audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.audit_trigger()', t);
  end loop;
  foreach t in array array['company_profiles','share_register_admins'] loop
    execute format('drop trigger if exists trg_no_delete on public.%I', t);
    execute format('create trigger trg_no_delete before delete on public.%I for each row execute function public.forbid_delete()', t);
  end loop;
end $$;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'share_register_state') then
    alter publication supabase_realtime add table public.share_register_state;
  end if;
end $$;

-- =========================================================================================
-- 5. Recording: issues, allotments, transfers, corrections, capital, profile
-- =========================================================================================
create or replace function public._actor_name(p_business uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from public.profiles where id = auth.uid()),
                  (select full_name from public.business_owners where user_id = auth.uid() order by (business_id = p_business) desc limit 1), 'Unknown');
$$;

/** Locks the business so two people cannot sell the same shares at once, and checks permission. */
create or replace function public._open_share_register(p_business uuid)
returns public.businesses language plpgsql security definer set search_path = public as $$
declare b public.businesses;
begin
  if not public.can_manage_shares(p_business) then raise exception 'Only the CEO or an authorised company administrator can change the share register.' using errcode = '42501'; end if;
  select * into b from public.businesses where id = p_business for update;
  if b.id is null or not b.share_register then raise exception 'This business does not keep a share register.'; end if;
  return b;
end $$;

/** After an entry: nobody may have held less than zero on any date, and the stored totals follow the ledger. */
create or replace function public._settle_shares(p_business uuid, p_owners uuid[], p_reason text, p_effective date, p_doc text)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid; v_low bigint; v_day date; v_name text;
begin
  perform set_config('app.change_reason', coalesce(p_reason, ''), true);
  perform set_config('app.effective_date', p_effective::text, true);
  perform set_config('app.change_doc', coalesce(p_doc, ''), true);
  foreach o in array p_owners loop
    continue when o is null;
    select full_name into v_name from public.business_owners where id = o;
    select bal, d into v_low, v_day from (
      select d, sum(q) over (order by d) bal from (
        select effective_date d, sum(case when to_owner = o then shares else -shares end) q from public.share_transactions where to_owner = o or from_owner = o group by 1) x) y
      order by bal, d limit 1;
    if v_low < 0 then raise exception '% did not hold enough shares: this would leave % short by % on %. Nothing was saved.', v_name, v_name, -v_low, to_char(v_day, 'DD Mon YYYY'); end if;
    if public.share_paid_up(o) < 0 then raise exception 'Later entries depend on this one. Correct those first, then this one.'; end if;
  end loop;
  update public.businesses set shares_in_issue = public.shares_issued(p_business) where id = p_business and shares_in_issue is distinct from public.shares_issued(p_business);
  foreach o in array p_owners loop
    continue when o is null;
    update public.business_owners set shares = public.share_holding(o) where id = o and coalesce(shares, -1) <> public.share_holding(o);
  end loop;
end $$;

create or replace function public.record_share_entry(p_business uuid, p_kind text, p_from uuid, p_to uuid, p_new_name text, p_shares numeric,
  p_effective date, p_amount numeric, p_form text, p_doc_ref text, p_doc_id uuid, p_note text, p_key uuid)
returns text language plpgsql security definer set search_path = public as $$
declare b public.businesses; v_to uuid := p_to; v_name text := nullif(regexp_replace(trim(coalesce(p_new_name, '')), '\s+', ' ', 'g'), '');
  v_from_name text; v_to_name text; v_held bigint; v_paid numeric := 0; v_no int; v_ref text; v_id uuid; v_auth bigint; v_old public.share_transactions;
  v_doc text := nullif(trim(coalesce(p_doc_ref, '')), ''); v_who text; v_today date := (now() at time zone 'Africa/Accra')::date;
begin
  b := public._open_share_register(p_business);
  if p_key is null then raise exception 'Missing entry key.'; end if;
  select * into v_old from public.share_transactions where client_key = p_key;
  if v_old.id is not null then
    if v_old.business_id = p_business then return v_old.reference; end if;   -- the same tap sent twice
    raise exception 'This entry key was already used.';
  end if;
  if p_kind is null or p_kind not in ('issue','allotment','transfer') then raise exception 'Choose an issue, an allotment or a transfer.'; end if;
  if p_shares is null or p_shares::text in ('NaN','Infinity','-Infinity') or p_shares <= 0 or p_shares <> trunc(p_shares) or p_shares > 1000000000 then
    raise exception 'Enter a whole number of shares, 1 or more.'; end if;
  if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount < 0 then raise exception 'Enter the amount paid (0 if nothing was paid).'; end if;
  if p_effective is null or p_effective > v_today then raise exception 'The effective date cannot be in the future.'; end if;
  if (v_to is null) = (v_name is null) then raise exception 'Choose the shareholder receiving the shares, or enter a new one.'; end if;
  if p_doc_id is not null and not exists (select 1 from public.shareholder_documents where id = p_doc_id and business_id = p_business and withdrawn_at is null) then
    raise exception 'That document does not belong to this business.'; end if;

  if p_kind = 'transfer' then
    select full_name into v_from_name from public.business_owners where id = p_from and business_id = p_business;
    if v_from_name is null then raise exception 'Choose the shareholder who is selling or transferring.'; end if;
    if p_from = v_to then raise exception 'The seller and the buyer are the same person.'; end if;
    v_held := public.share_holding(p_from);
    if p_shares > v_held then raise exception '% holds % shares, so % cannot be transferred.', v_from_name, v_held, p_shares; end if;
    v_paid := case when p_shares = v_held then public.share_paid_up(p_from) else round(public.share_paid_up(p_from) * p_shares / v_held, 2) end;
  else
    if p_from is not null then raise exception 'New shares come from the company, not from a shareholder.'; end if;
    select authorized_shares into v_auth from public.company_profiles where business_id = p_business;
    if v_auth is not null and public.shares_issued(p_business) + p_shares > v_auth then
      raise exception 'That would bring shares in issue to %, more than the % authorised.', public.shares_issued(p_business) + p_shares, v_auth; end if;
    if p_amount > 0 and coalesce(p_form, '') not in ('cash','in_kind') then raise exception 'Say whether it was paid in cash or in kind.'; end if;
    v_paid := round(p_amount, 2);
  end if;

  if v_to is null then
    if length(v_name) < 3 then raise exception 'Enter the new shareholder''s full name.'; end if;
    if exists (select 1 from public.business_owners where business_id = p_business and lower(regexp_replace(trim(full_name), '\s+', ' ', 'g')) = lower(v_name)) then
      raise exception '% is already on the register. Choose them from the list.', v_name; end if;
    insert into public.business_owners (business_id, full_name, invested_on, shares) values (p_business, v_name, p_effective, 0) returning id into v_to;
  end if;
  select full_name into v_to_name from public.business_owners where id = v_to and business_id = p_business and status <> 'exited';
  if v_to_name is null then raise exception 'The shareholder receiving the shares was not found, or has exited.'; end if;

  if exists (select 1 from public.share_transactions t where t.business_id = p_business and t.kind = p_kind and t.from_owner is not distinct from p_from and t.to_owner = v_to
      and t.shares = p_shares and t.effective_date = p_effective and lower(coalesce(t.document_ref, '')) = lower(coalesce(v_doc, ''))
      and not exists (select 1 from public.share_transactions r where r.reverses_id = t.id)) then
    raise exception 'The same entry is already on the register (same people, shares, date and document reference). If this is a second one, give it its own document reference.'; end if;

  v_who := public._actor_name(p_business);
  select coalesce(max(entry_no), 0) + 1 into v_no from public.share_transactions where business_id = p_business;
  v_ref := case when b.brand_group = 'path' then 'PTH-SH-' else 'SH-' end || lpad(v_no::text, 4, '0');
  insert into public.share_transactions (business_id, entry_no, reference, kind, from_owner, from_name, to_owner, to_name, shares, amount, paid_up, effective_date, document_ref, document_id, note, client_key, recorded_by, recorded_by_name)
  values (p_business, v_no, v_ref, p_kind, p_from, v_from_name, v_to, v_to_name, p_shares, round(p_amount, 2), v_paid, p_effective, v_doc, p_doc_id, nullif(trim(coalesce(p_note, '')), ''), p_key, auth.uid(), v_who)
  returning id into v_id;
  if p_kind <> 'transfer' and v_paid > 0 then
    insert into public.owner_capital (owner_id, contributed_on, amount, form, details, kind, reference, created_by, share_txn_id)
    values (v_to, p_effective, v_paid, p_form, format('Paid for %s shares (%s)', p_shares::bigint, v_ref), 'share_capital', coalesce(v_doc, v_ref), auth.uid(), v_id);
  end if;
  perform public._settle_shares(p_business, array[p_from, v_to], format('%s %s', initcap(p_kind), v_ref), p_effective, v_doc);
  if not public.is_owner() then
    perform public.notify_owners('share_register', 'Share register changed', format('%s recorded %s: %s shares%s to %s.', v_who, v_ref, p_shares::bigint, coalesce(' from ' || v_from_name, ''), v_to_name), '/owner/share-register');
  end if;
  return v_ref;
end $$;

/** Corrects an entry by adding an equal and opposite line from the same effective date. The original stays as it was. */
create or replace function public.correct_share_entry(p_id uuid, p_reason text, p_doc_ref text, p_key uuid)
returns text language plpgsql security definer set search_path = public as $$
declare t public.share_transactions; v_old public.share_transactions; b public.businesses; v_no int; v_ref text; v_who text; v_reason text := trim(coalesce(p_reason, ''));
begin
  select * into t from public.share_transactions where id = p_id;
  if t.id is null or not public.can_manage_shares(t.business_id) then raise exception 'Only the CEO or an authorised company administrator can change the share register.' using errcode = '42501'; end if;
  b := public._open_share_register(t.business_id);
  if p_key is null then raise exception 'Missing entry key.'; end if;
  select * into v_old from public.share_transactions where client_key = p_key;
  if v_old.id is not null then
    if v_old.reverses_id = p_id then return v_old.reference; end if;
    raise exception 'This entry key was already used.';
  end if;
  if length(v_reason) < 5 then raise exception 'Give the reason for the correction. It stays on the register.'; end if;
  if t.kind = 'correction' then raise exception 'A correction cannot be corrected. Record the right entry instead.'; end if;
  if exists (select 1 from public.share_transactions where reverses_id = p_id) then raise exception '% was already corrected.', t.reference; end if;
  v_who := public._actor_name(t.business_id);
  select coalesce(max(entry_no), 0) + 1 into v_no from public.share_transactions where business_id = t.business_id;
  v_ref := case when b.brand_group = 'path' then 'PTH-SH-' else 'SH-' end || lpad(v_no::text, 4, '0');
  insert into public.share_transactions (business_id, entry_no, reference, kind, from_owner, from_name, to_owner, to_name, shares, amount, paid_up, effective_date, document_ref, note, reverses_id, client_key, recorded_by, recorded_by_name)
  values (t.business_id, v_no, v_ref, 'correction', t.to_owner, t.to_name, t.from_owner, t.from_name, t.shares, t.amount, t.paid_up, t.effective_date, nullif(trim(coalesce(p_doc_ref, '')), ''), v_reason, t.id, p_key, auth.uid(), v_who);
  update public.owner_capital set status = 'reversed', reversed_reason = format('%s corrected by %s: %s', t.reference, v_ref, v_reason), reversed_at = now(), reversed_by = auth.uid()
    where share_txn_id = t.id and status = 'active';
  perform public._settle_shares(t.business_id, array[t.from_owner, t.to_owner], format('Correction %s of %s: %s', v_ref, t.reference, v_reason), t.effective_date, p_doc_ref);
  if not public.is_owner() then
    perform public.notify_owners('share_register', 'Share register corrected', format('%s corrected %s (%s): %s', v_who, t.reference, v_ref, v_reason), '/owner/share-register');
  end if;
  return v_ref;
end $$;

/** Capital put in without new shares. Loans are refused by design: they are recorded under Debtors & creditors. */
create or replace function public.record_capital_contribution(p_business uuid, p_owner uuid, p_amount numeric, p_date date, p_form text, p_doc_ref text, p_note text, p_key uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_ref text := nullif(trim(coalesce(p_doc_ref, '')), '');
begin
  perform public._open_share_register(p_business);
  if p_key is null then raise exception 'Missing entry key.'; end if;
  select c.id into v_id from public.owner_capital c where c.client_key = p_key;
  if v_id is not null then return v_id; end if;
  select full_name into v_name from public.business_owners where id = p_owner and business_id = p_business and status <> 'exited';
  if v_name is null then raise exception 'Choose the shareholder.'; end if;
  if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or round(p_amount, 2) <= 0 then raise exception 'Enter the amount.'; end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Accra')::date then raise exception 'The date cannot be in the future.'; end if;
  if coalesce(p_form, '') not in ('cash','in_kind') then raise exception 'Say whether it was paid in cash or in kind.'; end if;
  if exists (select 1 from public.owner_capital where owner_id = p_owner and status = 'active' and amount = round(p_amount, 2) and contributed_on = p_date and lower(coalesce(reference, '')) = lower(coalesce(v_ref, ''))) then
    raise exception 'The same contribution is already recorded. If this is a second one, give it its own reference.'; end if;
  insert into public.owner_capital (owner_id, contributed_on, amount, form, details, kind, reference, created_by, client_key)
  values (p_owner, p_date, round(p_amount, 2), p_form, nullif(trim(coalesce(p_note, '')), ''), 'additional_capital', v_ref, auth.uid(), p_key) returning id into v_id;
  if not public.is_owner() then
    perform public.notify_owners('share_register', 'Capital contribution recorded', format('%s recorded GH₵%s from %s.', public._actor_name(p_business), to_char(p_amount, 'FM999,999,990.00'), v_name), '/owner/share-register');
  end if;
  return v_id;
end $$;

-- As before, and an authorised administrator may reverse a capital entry of the business they look after.
create or replace function public.reverse_owner_entry(p_table text, p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_owner() or (p_table = 'owner_capital' and exists (
      select 1 from public.owner_capital c join public.business_owners o on o.id = c.owner_id join public.businesses b on b.id = o.business_id
      where c.id = p_id and b.share_register and public.can_manage_shares(b.id)))) then raise exception 'CEO only' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the reversal.'; end if;
  if p_table = 'owner_capital' then
    update public.owner_capital set status = 'reversed', reversed_reason = p_reason, reversed_at = now(), reversed_by = auth.uid() where id = p_id and status = 'active';
  elsif p_table = 'owner_drawings' then
    update public.owner_drawings set status = 'reversed', reversed_reason = p_reason, reversed_at = now(), reversed_by = auth.uid() where id = p_id and status = 'active';
  else raise exception 'Unknown record type'; end if;
  if not found then raise exception 'Entry not found or already reversed.'; end if;
end $$;

/** Saves the company profile. Shares in issue are not here: they come from the ledger. Any change needs verifying again. */
create or replace function public.save_company_profile(p_business uuid, p_data jsonb, p_version int)
returns int language plpgsql security definer set search_path = public as $$
declare c public.company_profiles; v_auth bigint; v_nom numeric; v_inc date; v_ver int; v_reg text := nullif(trim(coalesce(p_data->>'registration_no', '')), ''); v_dirs text[];
begin
  perform public._open_share_register(p_business);
  select * into c from public.company_profiles where business_id = p_business for update;
  if c.version <> p_version then raise exception 'Someone else changed the profile while you were editing. Close this and open it again.'; end if;
  begin
    v_auth := nullif(trim(p_data->>'authorized_shares'), '')::bigint; v_nom := nullif(trim(p_data->>'nominal_value'), '')::numeric; v_inc := nullif(p_data->>'incorporated_on', '')::date;
  exception when others then raise exception 'Check the numbers and the incorporation date.'; end;
  if v_auth is not null and v_auth < public.shares_issued(p_business) then raise exception 'Authorised shares cannot be fewer than the % already in issue.', public.shares_issued(p_business); end if;
  if v_auth <= 0 or v_nom < 0 or v_nom::text in ('NaN','Infinity') then raise exception 'Check the numbers.'; end if;
  if v_inc > (now() at time zone 'Africa/Accra')::date then raise exception 'The incorporation date cannot be in the future.'; end if;
  select coalesce(array_agg(trim(x)) filter (where trim(x) <> ''), '{}') into v_dirs from jsonb_array_elements_text(coalesce(p_data->'directors', '[]'::jsonb)) x;
  update public.businesses set registration_no = v_reg where id = p_business and registration_no is distinct from v_reg;
  update public.company_profiles set
    registered_name = nullif(trim(coalesce(p_data->>'registered_name', '')), ''), incorporated_on = v_inc,
    registered_address = nullif(trim(coalesce(p_data->>'registered_address', '')), ''), business_activities = nullif(trim(coalesce(p_data->>'business_activities', '')), ''),
    ceo_name = nullif(trim(coalesce(p_data->>'ceo_name', '')), ''), directors = v_dirs, company_secretary = nullif(trim(coalesce(p_data->>'company_secretary', '')), ''),
    authorized_shares = v_auth, nominal_value = v_nom, records_reference = nullif(trim(coalesce(p_data->>'records_reference', '')), ''),
    version = version + 1, verified_at = null, verified_by = null, verified_by_name = null, verified_ref = null,
    updated_at = now(), updated_by = auth.uid(), updated_by_name = public._actor_name(p_business)
  where business_id = p_business returning version into v_ver;
  return v_ver;
end $$;

/** CEO only: marks the profile, or the register entries on screen, as checked against official records. New entries start unverified. */
create or replace function public.verify_company_records(p_business uuid, p_scope text, p_reference text, p_upto int)
returns int language plpgsql security definer set search_path = public as $$
declare n int; v_ref text := trim(coalesce(p_reference, ''));
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  perform public._open_share_register(p_business);
  if length(v_ref) < 3 then raise exception 'Say which official record you checked against.'; end if;
  if p_scope = 'profile' then
    update public.company_profiles set verified_at = now(), verified_by = auth.uid(), verified_by_name = public._actor_name(p_business), verified_ref = v_ref where business_id = p_business and version = p_upto;
  elsif p_scope = 'register' then
    update public.share_transactions set verified_at = now(), verified_by = auth.uid(), verified_by_name = public._actor_name(p_business), verified_ref = v_ref
      where business_id = p_business and verified_at is null and entry_no <= p_upto;
  else raise exception 'Unknown scope'; end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Nothing to verify, or it changed while you were looking. Reload and check again.'; end if;
  return n;
end $$;

-- =========================================================================================
-- 6. Authorised administrators (CEO grants and removes; nobody by default)
-- =========================================================================================
create or replace function public.share_admin_accounts(p_business uuid)
returns table(user_id uuid, full_name text, account text, is_admin boolean, is_accountant boolean) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  return query
  with a as (
    select p.id uid, p.full_name nm, 'Staff ' || p.employee_code acc, false acct from public.profiles p where p.active and p.role::text <> 'owner'
    union all
    select o.user_id, o.full_name, 'Shareholder ' || coalesce(o.login_code, ''), o.is_accountant from public.business_owners o
      where o.business_id = p_business and o.user_id is not null and o.active and o.status = 'active' and not o.is_ceo)
  select a.uid, a.nm, a.acc, exists (select 1 from public.share_register_admins s where s.business_id = p_business and s.user_id = a.uid and s.revoked_at is null), a.acct from a order by 4 desc, 2;
end $$;
create or replace function public.set_share_admin(p_business uuid, p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  perform public._open_share_register(p_business);
  if p_on then
    if not exists (select 1 from public.share_admin_accounts(p_business) x where x.user_id = p_user) then raise exception 'That account is not active.'; end if;
    insert into public.share_register_admins (business_id, user_id, granted_by)
    select p_business, p_user, auth.uid() where not exists (select 1 from public.share_register_admins where business_id = p_business and user_id = p_user and revoked_at is null);
  else
    update public.share_register_admins set revoked_at = now(), revoked_by = auth.uid() where business_id = p_business and user_id = p_user and revoked_at is null;
  end if;
end $$;
/** The registers this account may open (the app shows its menu item from this). */
create or replace function public.my_share_registers()
returns table(business_id uuid, name text, can_manage boolean) language sql stable security definer set search_path = public as $$
  select b.id, coalesce(b.brand_name, b.name), public.can_manage_shares(b.id) from public.businesses b where b.share_register and public.can_view_share_register(b.id) order by b.sort_order;
$$;

-- =========================================================================================
-- 7. The register in one read, so every figure on a screen or report comes from the same moment.
--    Never returns loans, phone numbers, email, Ghana Card, address or date of birth.
-- =========================================================================================
create or replace function public.share_register(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_mgr boolean := public.can_manage_shares(p_business); v_iss bigint; r jsonb;
begin
  if not public.can_view_share_register(p_business) then raise exception 'You do not have access to this share register.' using errcode = '42501'; end if;
  v_iss := public.shares_issued(p_business);
  select jsonb_build_object(
    'business_id', b.id, 'brand_group', b.brand_group, 'can_manage', v_mgr, 'is_ceo', public.is_owner(), 'generated_at', now(),
    'version', (select s.version from public.share_register_state s where s.business_id = b.id),
    'profile', jsonb_build_object('registered_name', c.registered_name, 'registration_no', b.registration_no, 'incorporated_on', c.incorporated_on, 'registered_address', c.registered_address,
      'business_activities', c.business_activities, 'ceo_name', c.ceo_name, 'directors', to_jsonb(c.directors), 'company_secretary', c.company_secretary, 'authorized_shares', c.authorized_shares,
      'nominal_value', c.nominal_value, 'records_reference', c.records_reference, 'version', c.version, 'updated_at', c.updated_at, 'updated_by', c.updated_by_name,
      'verified_at', c.verified_at, 'verified_by', c.verified_by_name, 'verified_ref', c.verified_ref),
    'issued', v_iss,
    'capital', (select coalesce(sum(k.amount), 0) from public.owner_capital k join public.business_owners o on o.id = k.owner_id where o.business_id = b.id and k.status = 'active'),
    'holders', (select coalesce(jsonb_agg(jsonb_build_object('owner_id', o.id, 'full_name', o.full_name, 'is_ceo', o.is_ceo, 'is_me', coalesce(o.user_id = auth.uid(), false),
        'shares', h.sh, 'pct', case when v_iss > 0 then round(h.sh::numeric / v_iss, 10) else 0 end,
        'contributed', (select coalesce(sum(k.amount), 0) from public.owner_capital k where k.owner_id = o.id and k.status = 'active'),
        'paid_up', public.share_paid_up(o.id), 'since', h.first_on,
        'account', case when not v_mgr then null when o.is_ceo then 'CEO account' when o.user_id is null then '' when o.active and o.status = 'active' then coalesce(o.login_code, 'linked') else coalesce(o.login_code, 'linked') || ' (blocked)' end)
        order by h.sh desc, o.is_ceo desc, h.first_no), '[]'::jsonb)
      from public.business_owners o cross join lateral (select public.share_holding(o.id) sh, min(t.effective_date) first_on, min(t.entry_no) first_no from public.share_transactions t where t.to_owner = o.id or t.from_owner = o.id) h
      where o.business_id = b.id and (h.first_no is not null or exists (select 1 from public.owner_capital k where k.owner_id = o.id))),
    'transactions', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'entry_no', t.entry_no, 'reference', t.reference, 'kind', t.kind, 'from_owner', t.from_owner, 'from_name', t.from_name, 'to_owner', t.to_owner, 'to_name', t.to_name,
        'shares', t.shares, 'amount', t.amount, 'paid_up', t.paid_up, 'effective_date', t.effective_date, 'document_ref', t.document_ref, 'document_id', t.document_id,
        'document_title', (select d.title from public.shareholder_documents d where d.id = t.document_id), 'note', t.note,
        'reverses', (select x.reference from public.share_transactions x where x.id = t.reverses_id), 'reversed_by', (select x.reference from public.share_transactions x where x.reverses_id = t.id),
        'recorded_by', t.recorded_by_name, 'recorded_at', t.recorded_at, 'verified_at', t.verified_at, 'verified_by', t.verified_by_name, 'verified_ref', t.verified_ref) order by t.entry_no desc), '[]'::jsonb)
      from public.share_transactions t where t.business_id = b.id),
    'contributions', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'owner_id', k.owner_id, 'full_name', o.full_name, 'date', k.contributed_on, 'amount', k.amount, 'form', k.form, 'details', k.details, 'reference', k.reference,
        'status', k.status, 'reversed_reason', k.reversed_reason, 'share_ref', (select x.reference from public.share_transactions x where x.id = k.share_txn_id)) order by k.contributed_on desc, k.created_at desc), '[]'::jsonb)
      from public.owner_capital k join public.business_owners o on o.id = k.owner_id where o.business_id = b.id),
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'business_id', d.business_id, 'kind', d.kind, 'title', d.title, 'period_label', d.period_label, 'file_path', d.file_path, 'file_name', d.file_name, 'mime', d.mime,
        'size_bytes', d.size_bytes, 'uploaded_at', d.uploaded_at, 'withdrawn_at', null, 'withdrawn_reason', null) order by d.uploaded_at desc), '[]'::jsonb)
      from public.shareholder_documents d where d.business_id = b.id and d.withdrawn_at is null and (v_mgr or public.sh_perm(b.id, 'documents')))
  ) into r from public.businesses b join public.company_profiles c on c.business_id = b.id where b.id = p_business;
  return r;
end $$;

-- =========================================================================================
-- 8. Existing ownership and share value functions follow the register.
--    For a business with a register, "capital" beside a shareholder is the capital paid up on the shares they hold now
--    (it moves with the shares on a transfer) plus any contribution made without shares. Totals are unchanged.
--    Businesses without a register are worked out exactly as before.
-- =========================================================================================
create or replace function public.business_ownership(p_business uuid)
returns table(owner_id uuid, full_name text, is_ceo boolean, shareholder_role text, status text, pct numeric, shares numeric,
              capital numeric, profit_shares numeric, loans_to_business numeric, is_me boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare basis text; iss numeric; see_all boolean; reg boolean;
begin
  if not (public.is_owner() or auth.uid() is null or p_business in (select public.shareholder_business_ids())) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  select b.ownership_basis, b.shares_in_issue, b.share_register into basis, iss, reg from public.businesses b where b.id = p_business;
  see_all := auth.uid() is null or public.is_owner() or public.sh_perm(p_business, 'register');
  return query
  with o as (select * from public.business_owners bo where bo.business_id = p_business and bo.status <> 'exited'),
  cap as (select o.id oid, coalesce((select sum(c.amount) from public.owner_capital c where c.owner_id = o.id and c.status = 'active' and (not reg or c.share_txn_id is null)), 0)
                         + case when reg then public.share_paid_up(o.id) else 0 end amt from o),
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

-- Same as 2026-12-18_share_value.sql; month-end history uses the shares actually in issue at that date.
create or replace function public.share_value(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_basis text; v_iss numeric; v_name text; v_owners int;
  v_capital numeric; v_net numeric; v_div numeric; v_ps numeric; v_equity numeric;
  v_shares numeric; v_par numeric; v_first date; v_hist jsonb; v_holders jsonb; v_reg boolean;
begin
  if not (public.is_owner() or auth.uid() is null or p_business in (select public.shareholder_business_ids())) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  select b.ownership_basis, b.shares_in_issue, b.name, b.share_register into v_basis, v_iss, v_name, v_reg from public.businesses b where b.id = p_business;
  if v_name is null then raise exception 'No such business'; end if;

  select count(*) into v_owners from public.business_owners o where o.business_id = p_business and o.status <> 'exited';
  select coalesce(sum(c.amount), 0) into v_capital from public.owner_capital c join public.business_owners o on o.id = c.owner_id
    where o.business_id = p_business and c.status = 'active';
  v_net := coalesce((public.pnl_statement(p_business, date '2000-01-01', v_today)->>'net')::numeric, 0);
  select coalesce(sum(total_pool), 0) into v_div from public.dividend_declarations where business_id = p_business and status = 'approved';
  select coalesce(sum(d.amount), 0) into v_ps from public.owner_drawings d join public.business_owners o on o.id = d.owner_id
    where o.business_id = p_business and d.kind = 'profit_share' and d.status = 'active';
  v_equity := round(v_capital + v_net - v_div - v_ps, 2);

  v_shares := case
    when coalesce(v_iss, 0) > 0 then v_iss
    when v_basis = 'shares' then (select nullif(sum(coalesce(o.shares, 0)), 0) from public.business_owners o where o.business_id = p_business and o.status <> 'exited')
    when v_basis = 'stated' and v_owners > 0 then 100
    when v_capital > 0 then v_capital / 100
    when v_owners = 0 then 100   -- wholly the CEO's, no capital recorded: 100 shares, so 1 share = 1% of the business
    else null end;
  v_par := case when v_shares > 0 and v_capital > 0 then v_capital / v_shares else null end;

  -- Month-end history from the first entry, capital item or capital contribution.
  select least(
      (select min(txn_date) from public.transactions where business_id = p_business and status <> 'voided'),
      (select min(acquired_on) from public.capital_items where business_id = p_business),
      (select min(c.contributed_on) from public.owner_capital c join public.business_owners o on o.id = c.owner_id where o.business_id = p_business and c.status = 'active'))
    into v_first;
  if v_first is not null then
    with m as (select month, net from public.pnl_monthly(p_business, v_first, v_today)),
    c as (select m.month, least((m.month + interval '1 month - 1 day')::date, v_today) me,
                 sum(m.net) over (order by m.month) cum_net from m),
    e as (select c.month, c.me, c.cum_net,
            (select coalesce(sum(x.amount), 0) from public.owner_capital x join public.business_owners o on o.id = x.owner_id
               where o.business_id = p_business and x.status = 'active' and x.contributed_on <= c.me) cap,
            (select coalesce(sum(total_pool), 0) from public.dividend_declarations where business_id = p_business and status = 'approved' and declared_on <= c.me)
          + (select coalesce(sum(d.amount), 0) from public.owner_drawings d join public.business_owners o on o.id = d.owner_id
               where o.business_id = p_business and d.kind = 'profit_share' and d.status = 'active' and d.paid_on <= c.me) dist
          from c)
    select coalesce(jsonb_agg(jsonb_build_object(
             'month', to_char(e.month, 'YYYY-MM'), 'as_of', e.me,
             'equity', round(e.cap + e.cum_net - e.dist, 2),
             'per_share', case when v_reg then case when public.shares_issued(p_business, e.me) > 0 then round((e.cap + e.cum_net - e.dist) / public.shares_issued(p_business, e.me), 2) end
                               when v_par is not null and e.cap > 0 then round((e.cap + e.cum_net - e.dist) * v_par / e.cap, 2)
                               when v_par is null and v_shares > 0 then round((e.cap + e.cum_net - e.dist) / v_shares, 2) else null end)
             order by e.month), '[]'::jsonb)
      into v_hist from e;
  else v_hist := '[]'::jsonb; end if;

  -- Each holder's stake (business_ownership already limits a shareholder to their own line unless the CEO shows the register).
  select coalesce(jsonb_agg(jsonb_build_object(
           'owner_id', r.owner_id, 'full_name', r.full_name, 'is_ceo', r.is_ceo, 'is_me', r.is_me, 'pct', r.pct,
           'shares', case when v_basis = 'shares' then coalesce(r.shares, 0) when v_shares > 0 then round(r.pct * v_shares, 2) else null end,
           'paid_in', r.capital,
           'value', round(r.pct * v_equity, 2)) order by r.is_ceo desc, r.pct desc), '[]'::jsonb)
    into v_holders from public.business_ownership(p_business) r where r.status = 'active';

  return jsonb_build_object(
    'business_id', p_business, 'business_name', v_name, 'basis', v_basis, 'as_of', v_today,
    'capital', v_capital, 'net_profit_all_time', v_net, 'dividends_approved', v_div, 'profit_shares', v_ps,
    'equity', v_equity, 'shares', v_shares, 'shares_notional', v_basis <> 'shares' and coalesce(v_iss, 0) = 0 and v_shares is not null,
    'share_unit', case when coalesce(v_iss, 0) > 0 or v_basis = 'shares' then 'shares' when v_basis = 'stated' then 'percent' when v_capital > 0 then 'capital_100' when v_shares is not null then 'percent' else null end,
    'par', case when v_par is null then null else round(v_par, 2) end,
    'per_share', case when v_shares > 0 then round(v_equity / v_shares, 2) else null end,
    'owners_recorded', v_owners,
    'history', v_hist, 'holders', v_holders);
end $$;

-- =========================================================================================
-- 9. Execute rights
-- =========================================================================================
do $$ declare f text; begin
  foreach f in array array['share_holding(uuid)','share_paid_up(uuid)','shares_issued(uuid,date)','_actor_name(uuid)','_open_share_register(uuid)','_settle_shares(uuid,uuid[],text,date,text)',
      'guard_share_transactions()','guard_registered_shares()','guard_registered_business()','guard_registered_capital()','bump_share_register()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['can_manage_shares(uuid)','can_view_share_register(uuid)','record_share_entry(uuid,text,uuid,uuid,text,numeric,date,numeric,text,text,uuid,text,uuid)','correct_share_entry(uuid,text,text,uuid)',
      'record_capital_contribution(uuid,uuid,numeric,date,text,text,text,uuid)','reverse_owner_entry(text,uuid,text)','save_company_profile(uuid,jsonb,int)','verify_company_records(uuid,text,text,int)',
      'share_admin_accounts(uuid)','set_share_admin(uuid,uuid,boolean)','my_share_registers()','share_register(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

commit;

-- Check: 6 opening lines, 210 shares, capital 10,500.00, everything still unverified.
select b.name, b.shares_in_issue, public.shares_issued(b.id) register_shares, (select count(*) from public.share_transactions t where t.business_id = b.id) entries,
  (select sum(paid_up) from public.share_transactions t where t.business_id = b.id and t.kind = 'opening') opening_capital
from public.businesses b where b.share_register;
