-- LeoPrints, LeoNet Wifi and Ahema Aqua: company profile and ownership register (Dec 24 2026).
-- Run after 2026-12-24_path_share_register.sql.
--
-- These businesses have no recorded shares, so none are made up: ownership keeps following the capital each owner put in,
-- exactly as business_ownership() already works it out. If the CEO confirms that a business has shares, "Set up shares"
-- (start_share_register) opens its share ledger from the numbers the CEO enters, and from then on it works like PATH's.
--
-- Additive: deletes nothing and changes no existing figure. Safe to run more than once.
begin;

-- =========================================================================================
-- 1. A profile row is what switches the register on for a business. Unknown details stay empty.
-- =========================================================================================
alter table public.owner_capital add column if not exists verified_at timestamptz;
alter table public.owner_capital add column if not exists verified_by uuid;
alter table public.owner_capital add column if not exists verified_by_name text;
alter table public.owner_capital add column if not exists verified_ref text;

insert into public.company_profiles (business_id, ceo_name, updated_by_name)
select b.id, (select p.full_name from public.profiles p where p.role::text = 'owner' and p.active order by p.created_at limit 1), 'App set-up'
from public.businesses b where b.brand_group = 'leo_ahema' and b.active on conflict (business_id) do nothing;
insert into public.share_register_state (business_id) select business_id from public.company_profiles on conflict (business_id) do nothing;

-- =========================================================================================
-- 2. Access: as for PATH. An owner sees only the businesses they have a stake in.
-- =========================================================================================
create or replace function public.can_view_share_register(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.company_profiles c where c.business_id = p_business)
    and (public.can_manage_shares(p_business) or public.is_accountant_for(p_business) or exists (
      select 1 from public.business_owners o join public.businesses b on b.id = o.business_id where o.business_id = p_business and o.user_id = auth.uid()
        and o.active and o.status = 'active' and coalesce(o.can_view_register, b.share_register or b.shareholders_see_register)
        and (not b.share_register or coalesce(o.shares, 0) > 0)));
$$;
create or replace function public.my_share_registers()
returns table(business_id uuid, name text, can_manage boolean) language sql stable security definer set search_path = public as $$
  select b.id, b.name, public.can_manage_shares(b.id) from public.businesses b where public.can_view_share_register(b.id) order by b.sort_order;
$$;

/** Locks a business that has a profile, and checks permission. */
create or replace function public._open_company_register(p_business uuid)
returns public.businesses language plpgsql security definer set search_path = public as $$
declare b public.businesses;
begin
  if not public.can_manage_shares(p_business) then raise exception 'Only the CEO or an authorised company administrator can change the share register.' using errcode = '42501'; end if;
  select * into b from public.businesses where id = p_business for update;
  if b.id is null or not exists (select 1 from public.company_profiles where business_id = p_business) then raise exception 'This business does not keep a register.'; end if;
  return b;
end $$;
create or replace function public._open_share_register(p_business uuid)
returns public.businesses language plpgsql security definer set search_path = public as $$
declare b public.businesses;
begin
  b := public._open_company_register(p_business);
  if not b.share_register then raise exception 'No shares have been set up for this business yet.'; end if;
  return b;
end $$;

-- Functions that only need the profile, not shares; and notices that open the right business.
do $$ declare f record; src text; begin
  for f in select * from (values
      ('save_company_profile', '_open_share_register(p_business)', '_open_company_register(p_business)'),
      ('set_share_admin', '_open_share_register(p_business)', '_open_company_register(p_business)'),
      ('record_capital_contribution', '_open_share_register(p_business)', '_open_company_register(p_business)'),
      ('record_capital_contribution', '''/owner/share-register''', '''/owner/share-register?b='' || p_business'),
      ('record_share_entry', '''/owner/share-register''', '''/owner/share-register?b='' || p_business'),
      ('correct_share_entry', '''/owner/share-register''', '''/owner/share-register?b='' || t.business_id'),
      ('reverse_owner_entry', 'b.share_register and public.can_manage_shares', 'public.can_manage_shares'),
      -- value per share before the first share entry is worked out as it was before shares were set up
      ('share_value', 'when v_reg then case when public.shares_issued(p_business, e.me) > 0 then round((e.cap + e.cum_net - e.dist) / public.shares_issued(p_business, e.me), 2) end',
                      'when v_reg and public.shares_issued(p_business, e.me) > 0 then round((e.cap + e.cum_net - e.dist) / public.shares_issued(p_business, e.me), 2)')
    ) v(fn, old, new) loop
    select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f.fn;
    if position(f.old in src) = 0 then
      if position(f.new in src) > 0 then continue; end if;
      raise exception 'Unexpected version of %', f.fn; end if;
    execute replace(src, f.old, f.new);
  end loop;
end $$;

-- =========================================================================================
-- 3. Capital entries: no silent edits and no duplicates, for every business with a register
-- =========================================================================================
create or replace function public.guard_registered_capital()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_reg boolean; v_prof boolean; v_max numeric; v_used numeric;
begin
  select b.share_register, exists (select 1 from public.company_profiles p where p.business_id = b.id) into v_reg, v_prof
    from public.business_owners o join public.businesses b on b.id = o.business_id where o.id = new.owner_id;
  if not coalesce(v_reg or v_prof, false) then return new; end if;
  if tg_op = 'INSERT' then
    if new.share_txn_id is not null then
      select paid_up into v_max from public.share_transactions where id = new.share_txn_id and to_owner = new.owner_id and reverses_id is null;
      select coalesce(sum(amount), 0) into v_used from public.owner_capital where share_txn_id = new.share_txn_id and status = 'active';
      if v_max is null or v_used + new.amount > v_max then raise exception 'This capital does not match its share entry.'; end if;
    end if;
    if new.status = 'active' and exists (select 1 from public.owner_capital c where c.owner_id = new.owner_id and c.status = 'active' and c.amount = new.amount and c.contributed_on = new.contributed_on
        and c.share_txn_id is not distinct from new.share_txn_id and lower(coalesce(c.reference, '')) = lower(coalesce(new.reference, '')) and coalesce(c.details, '') = coalesce(new.details, '')) then
      raise exception 'The same contribution is already recorded. If this is a second one, give it its own reference.'; end if;
    return new;
  end if;
  -- Existing capital is tied to an opening share entry once, when the CEO sets up shares.
  if old.share_txn_id is null and new.share_txn_id is not null then
    select paid_up into v_max from public.share_transactions where id = new.share_txn_id and to_owner = new.owner_id and kind = 'opening';
    select coalesce(sum(amount), 0) into v_used from public.owner_capital where share_txn_id = new.share_txn_id;
    if v_max is null or v_used + new.amount > v_max or (to_jsonb(new) - 'share_txn_id') is distinct from (to_jsonb(old) - 'share_txn_id') then
      raise exception 'This capital does not match its share entry.' using errcode = '42501'; end if;
    return new;
  end if;
  if (to_jsonb(new) - array['status','reversed_reason','reversed_at','reversed_by','verified_at','verified_by','verified_by_name','verified_ref']) is distinct from (to_jsonb(old) - array['status','reversed_reason','reversed_at','reversed_by','verified_at','verified_by','verified_by_name','verified_ref'])
     or old.status = 'reversed' then
    raise exception 'Capital entries cannot be changed. Reverse the entry and record it again.' using errcode = '42501'; end if;
  if new.status = 'reversed' and new.share_txn_id is not null and not exists (select 1 from public.share_transactions where reverses_id = new.share_txn_id) then
    raise exception 'This capital was paid for shares. Correct the share entry in the share register instead, and the capital follows.'; end if;
  return new;
end $$;

/** The CEO's own line among a business's owners; made the first time it is needed (Ahema Aqua has none yet). */
create or replace function public._ceo_owner(p_business uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.business_owners where business_id = p_business and is_ceo limit 1;
  if v_id is null then
    insert into public.business_owners (business_id, full_name, is_ceo, user_id)
    select p_business, p.full_name, true, p.id from public.profiles p where p.role::text = 'owner' and p.active order by p.created_at limit 1 returning id into v_id;
  end if;
  return v_id;
end $$;
/** Capital from the CEO for a business where the CEO is not listed as an owner yet. */
create or replace function public.record_ceo_capital(p_business uuid, p_amount numeric, p_date date, p_form text, p_doc_ref text, p_note text, p_key uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  perform public._open_company_register(p_business);
  return public.record_capital_contribution(p_business, public._ceo_owner(p_business), p_amount, p_date, p_form, p_doc_ref, p_note, p_key);
end $$;

/** CEO only: marks the profile, share entries or capital entries on screen as checked against official records.
    p_upto: profile version; highest share entry number; or, without shares, the register version on screen. */
create or replace function public.verify_company_records(p_business uuid, p_scope text, p_reference text, p_upto int)
returns int language plpgsql security definer set search_path = public as $$
declare n int; b public.businesses; v_ref text := trim(coalesce(p_reference, ''));
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  b := public._open_company_register(p_business);
  if length(v_ref) < 3 then raise exception 'Say which official record you checked against.'; end if;
  if p_scope = 'profile' then
    update public.company_profiles set verified_at = now(), verified_by = auth.uid(), verified_by_name = public._actor_name(p_business), verified_ref = v_ref where business_id = p_business and version = p_upto;
  elsif p_scope = 'register' and b.share_register then
    update public.share_transactions set verified_at = now(), verified_by = auth.uid(), verified_by_name = public._actor_name(p_business), verified_ref = v_ref
      where business_id = p_business and verified_at is null and entry_no <= p_upto;
  elsif p_scope = 'register' then
    if (select s.version from public.share_register_state s where s.business_id = p_business) <> p_upto then raise exception 'It changed while you were looking. Reload and check again.'; end if;
    update public.owner_capital c set verified_at = now(), verified_by = auth.uid(), verified_by_name = public._actor_name(p_business), verified_ref = v_ref
      from public.business_owners o where o.id = c.owner_id and o.business_id = p_business and c.status = 'active' and c.verified_at is null;
  else raise exception 'Unknown scope'; end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Nothing to verify, or it changed while you were looking. Reload and check again.'; end if;
  return n;
end $$;

-- =========================================================================================
-- 4. Setting up shares. The CEO enters each owner's number of shares; nothing is assumed.
--    p_lines: [{"owner_id": "...", "shares": 100}, ...]; {"ceo": true, "shares": 100} when the CEO is not listed yet.
-- =========================================================================================
create or replace function public.start_share_register(p_business uuid, p_lines jsonb, p_nominal numeric, p_effective date, p_doc_ref text)
returns bigint language plpgsql security definer set search_path = public as $$
declare b public.businesses; l jsonb; v_owner uuid; v_owners uuid[] := '{}'; v_name text; v_sh numeric; v_cap numeric; v_no int; v_id uuid; v_total bigint; v_auth bigint; v_miss text;
  v_doc text := nullif(trim(coalesce(p_doc_ref, '')), '');
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  b := public._open_company_register(p_business);
  if b.share_register then raise exception 'Shares are already set up for this business.'; end if;
  if p_effective is null or p_effective > (now() at time zone 'Africa/Accra')::date then raise exception 'The effective date cannot be in the future.'; end if;
  if p_nominal is not null and (p_nominal::text in ('NaN','Infinity','-Infinity') or p_nominal <= 0) then raise exception 'Check the nominal value.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Enter the shares of each owner.'; end if;
  select coalesce(max(entry_no), 0) into v_no from public.share_transactions where business_id = p_business;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_owner := case when (l->>'ceo')::boolean then public._ceo_owner(p_business) else (l->>'owner_id')::uuid end;
    select full_name into v_name from public.business_owners where id = v_owner and business_id = p_business and status <> 'exited';
    if v_name is null then raise exception 'An owner on the list does not belong to this business.'; end if;
    if v_owner = any(v_owners) then raise exception '% is on the list twice.', v_name; end if;
    v_sh := (l->>'shares')::numeric;
    if v_sh is null or v_sh::text in ('NaN','Infinity','-Infinity') or v_sh <= 0 or v_sh <> trunc(v_sh) or v_sh > 1000000000 then raise exception 'Enter a whole number of shares, 1 or more, for %.', v_name; end if;
    select coalesce(sum(amount), 0) into v_cap from public.owner_capital where owner_id = v_owner and status = 'active';
    v_no := v_no + 1; v_owners := v_owners || v_owner;
    insert into public.share_transactions (business_id, entry_no, reference, kind, to_owner, to_name, shares, amount, paid_up, effective_date, document_ref, note, client_key, recorded_by, recorded_by_name)
    values (p_business, v_no, 'SH-' || lpad(v_no::text, 4, '0'), 'opening', v_owner, v_name, v_sh, v_cap, v_cap, p_effective, v_doc,
      'Provisional: number of shares entered by the CEO when shares were set up. The amount is the capital already recorded for this owner.', gen_random_uuid(), auth.uid(), public._actor_name(p_business)) returning id into v_id;
    update public.owner_capital set share_txn_id = v_id where owner_id = v_owner and status = 'active';
  end loop;
  select string_agg(o.full_name, ', ') into v_miss from public.business_owners o where o.business_id = p_business and o.status <> 'exited' and not (o.id = any(v_owners));
  if v_miss is not null then raise exception 'Enter shares for every owner. Missing: %.', v_miss; end if;
  if exists (select 1 from public.owner_capital c join public.business_owners o on o.id = c.owner_id where o.business_id = p_business and c.status = 'active' and c.share_txn_id is null) then
    raise exception 'A former owner still has capital recorded. Settle that first.'; end if;
  v_total := public.shares_issued(p_business);
  select authorized_shares into v_auth from public.company_profiles where business_id = p_business;
  if v_auth < v_total then raise exception 'That is % shares, more than the % authorised in the company profile.', v_total, v_auth; end if;
  perform set_config('app.change_reason', 'Shares set up', true); perform set_config('app.effective_date', p_effective::text, true); perform set_config('app.change_doc', coalesce(v_doc, ''), true);
  update public.businesses set ownership_basis = 'shares', shares_in_issue = v_total, share_register = true where id = p_business;
  if p_nominal is not null then
    update public.company_profiles set nominal_value = p_nominal, version = version + 1, verified_at = null, verified_by = null, verified_by_name = null, verified_ref = null,
      updated_at = now(), updated_by = auth.uid(), updated_by_name = public._actor_name(p_business) where business_id = p_business; end if;
  perform public._settle_shares(p_business, v_owners, 'Shares set up', p_effective, v_doc);
  return v_total;
end $$;

-- =========================================================================================
-- 5. The register in one read, for businesses with and without shares
-- =========================================================================================
create or replace function public.share_register(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_mgr boolean := public.can_manage_shares(p_business); v_iss bigint; v_cap numeric; v_mode text; r jsonb;
begin
  if not public.can_view_share_register(p_business) then raise exception 'You do not have access to this share register.' using errcode = '42501'; end if;
  v_iss := public.shares_issued(p_business);
  select case when b.share_register then 'shares' when b.ownership_basis = 'stated' then 'stated' else 'capital' end into v_mode from public.businesses b where b.id = p_business;
  select coalesce(sum(k.amount), 0) into v_cap from public.owner_capital k join public.business_owners o on o.id = k.owner_id where o.business_id = p_business and k.status = 'active' and o.status <> 'exited';
  select jsonb_build_object(
    'business_id', b.id, 'business_name', b.name, 'basis', v_mode, 'brand_group', b.brand_group, 'can_manage', v_mgr, 'is_ceo', public.is_owner(), 'generated_at', now(),
    'version', (select s.version from public.share_register_state s where s.business_id = b.id),
    'profile', jsonb_build_object('registered_name', c.registered_name, 'registration_no', b.registration_no, 'incorporated_on', c.incorporated_on, 'registered_address', c.registered_address,
      'business_activities', c.business_activities, 'ceo_name', c.ceo_name, 'directors', to_jsonb(c.directors), 'company_secretary', c.company_secretary, 'authorized_shares', c.authorized_shares,
      'nominal_value', c.nominal_value, 'records_reference', c.records_reference, 'version', c.version, 'updated_at', c.updated_at, 'updated_by', c.updated_by_name,
      'verified_at', c.verified_at, 'verified_by', c.verified_by_name, 'verified_ref', c.verified_ref),
    'issued', v_iss,
    'capital', (select coalesce(sum(k.amount), 0) from public.owner_capital k join public.business_owners o on o.id = k.owner_id where o.business_id = b.id and k.status = 'active'),
    'holders', (select coalesce(jsonb_agg(jsonb_build_object('owner_id', o.id, 'full_name', o.full_name, 'is_ceo', o.is_ceo, 'is_me', coalesce(o.user_id = auth.uid(), false),
        'shares', h.sh, 'pct', case when v_mode = 'shares' then case when v_iss > 0 then round(h.sh::numeric / v_iss, 10) else 0 end
                    when o.status = 'exited' then 0 when v_mode = 'stated' then coalesce(o.ownership_pct, 0) / 100
                    when v_cap > 0 then round(m.contributed / v_cap, 10) else 0 end,
        'contributed', m.contributed,
        'paid_up', public.share_paid_up(o.id), 'since', coalesce(h.first_on, m.first_on),
        'account', case when not v_mgr then null when o.is_ceo then 'CEO account' when o.user_id is null then '' when o.active and o.status = 'active' then coalesce(o.login_code, 'linked') else coalesce(o.login_code, 'linked') || ' (blocked)' end)
        order by h.sh desc, case when v_mode = 'shares' then 0 else m.contributed end desc, o.is_ceo desc, h.first_no, o.created_at), '[]'::jsonb)
      from public.business_owners o cross join lateral (select public.share_holding(o.id) sh, min(t.effective_date) first_on, min(t.entry_no) first_no from public.share_transactions t where t.to_owner = o.id or t.from_owner = o.id) h
        cross join lateral (select coalesce(sum(k.amount) filter (where k.status = 'active'), 0) contributed, min(k.contributed_on) filter (where k.status = 'active') first_on, count(*) n from public.owner_capital k where k.owner_id = o.id) m
      where o.business_id = b.id and (h.first_no is not null or m.n > 0 or (v_mode <> 'shares' and o.status <> 'exited'))),
    'transactions', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'entry_no', t.entry_no, 'reference', t.reference, 'kind', t.kind, 'from_owner', t.from_owner, 'from_name', t.from_name, 'to_owner', t.to_owner, 'to_name', t.to_name,
        'shares', t.shares, 'amount', t.amount, 'paid_up', t.paid_up, 'effective_date', t.effective_date, 'document_ref', t.document_ref, 'document_id', t.document_id,
        'document_title', (select d.title from public.shareholder_documents d where d.id = t.document_id), 'note', t.note,
        'reverses', (select x.reference from public.share_transactions x where x.id = t.reverses_id), 'reversed_by', (select x.reference from public.share_transactions x where x.reverses_id = t.id),
        'recorded_by', t.recorded_by_name, 'recorded_at', t.recorded_at, 'verified_at', t.verified_at, 'verified_by', t.verified_by_name, 'verified_ref', t.verified_ref) order by t.entry_no desc), '[]'::jsonb)
      from public.share_transactions t where t.business_id = b.id),
    'contributions', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'owner_id', k.owner_id, 'full_name', o.full_name, 'date', k.contributed_on, 'amount', k.amount, 'form', k.form, 'details', k.details, 'reference', k.reference,
        'status', k.status, 'reversed_reason', k.reversed_reason, 'share_ref', (select x.reference from public.share_transactions x where x.id = k.share_txn_id),
        'verified_at', k.verified_at, 'verified_by', k.verified_by_name, 'verified_ref', k.verified_ref) order by k.contributed_on desc, k.created_at desc), '[]'::jsonb)
      from public.owner_capital k join public.business_owners o on o.id = k.owner_id where o.business_id = b.id),
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'business_id', d.business_id, 'kind', d.kind, 'title', d.title, 'period_label', d.period_label, 'file_path', d.file_path, 'file_name', d.file_name, 'mime', d.mime,
        'size_bytes', d.size_bytes, 'uploaded_at', d.uploaded_at, 'withdrawn_at', null, 'withdrawn_reason', null) order by d.uploaded_at desc), '[]'::jsonb)
      from public.shareholder_documents d where d.business_id = b.id and d.withdrawn_at is null and (v_mgr or public.sh_perm(b.id, 'documents')))
  ) into r from public.businesses b join public.company_profiles c on c.business_id = b.id where b.id = p_business;
  return r;
end $$;

do $$ declare f text; begin
  foreach f in array array['_open_company_register(uuid)','_open_share_register(uuid)','_ceo_owner(uuid)','guard_registered_capital()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['can_view_share_register(uuid)','my_share_registers()','record_ceo_capital(uuid,numeric,date,text,text,text,uuid)','verify_company_records(uuid,text,text,int)','start_share_register(uuid,jsonb,numeric,date,text)','share_register(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
end $$;
commit;

-- Check: four businesses with a register; only PATH has shares.
select b.name, b.ownership_basis, b.share_register, b.shares_in_issue from public.businesses b join public.company_profiles c on c.business_id = b.id order by b.sort_order;
