-- Company Secretary access for a shareholder login (Dec 24 2026): Emmanuel Obeng Akotua, PATH Group Limited.
-- Run after 2026-12-24_path_share_register.sql and 2026-12-24_ownership_registers.sql. If either is run again, run
-- both in order and then this one.
--
-- The secretary of a business may:
--   * edit its company profile (which makes it provisional until the CEO verifies it) and upload company documents
--   * PREPARE share issues, allotments, transfers and corrections. A prepared change touches nothing: it waits in
--     share_change_requests, and only the CEO's approval writes it to the register, through the same checked functions.
-- The secretary may not approve, record directly, add capital, verify, withdraw documents or change anyone's access,
-- and gets nothing new on accounts, debts, expenses or payroll. What they already see as a shareholder stays.
-- Access is per business row in business_owners and only the CEO can switch it on or off (row-level security bo_owner).
--
-- Additive: changes no existing figure. Safe to run more than once.
begin;

alter table public.business_owners add column if not exists is_secretary boolean not null default false;

create table if not exists public.share_change_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  kind text not null check (kind in ('issue','allotment','transfer','correction')),
  from_owner uuid references public.business_owners(id), from_name text,
  to_owner uuid references public.business_owners(id), to_name text,   -- to_owner empty + to_name = a new shareholder
  shares bigint not null check (shares > 0 and shares <= 1000000000),
  amount numeric(14,2) not null default 0 check (amount >= 0),
  form text not null default 'cash' check (form in ('cash','in_kind')),
  effective_date date not null,
  document_ref text,
  document_id uuid references public.shareholder_documents(id),
  note text,
  corrects_id uuid references public.share_transactions(id),
  client_key uuid not null unique,                                     -- also the key of the register entry, so approval records once
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  prepared_by uuid not null, prepared_by_name text not null, prepared_at timestamptz not null default now(),
  decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text,
  share_txn_id uuid references public.share_transactions(id),
  check ((kind = 'correction') = (corrects_id is not null)),
  check ((status = 'approved') = (share_txn_id is not null))
);
create index if not exists share_change_requests_biz on public.share_change_requests (business_id, status, prepared_at desc);
create unique index if not exists share_change_one_correction on public.share_change_requests (corrects_id) where status = 'pending';

-- =========================================================================================
-- 1. Who is the secretary, and what that opens
-- =========================================================================================
create or replace function public.is_secretary_for(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and p_business is not null and exists (
    select 1 from public.business_owners o
    where o.user_id = auth.uid() and o.business_id = p_business and o.is_secretary and o.active and o.status = 'active');
$$;
/** May edit the company profile and add company documents: whoever manages the register, and the Company Secretary. */
create or replace function public.can_edit_company(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_manage_shares(p_business) or public.is_secretary_for(p_business);
$$;

-- As before, plus the Company Secretary.
create or replace function public.can_view_share_register(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.company_profiles c where c.business_id = p_business)
    and (public.can_edit_company(p_business) or public.is_accountant_for(p_business) or exists (
      select 1 from public.business_owners o join public.businesses b on b.id = o.business_id where o.business_id = p_business and o.user_id = auth.uid()
        and o.active and o.status = 'active' and coalesce(o.can_view_register, b.share_register or b.shareholders_see_register)
        and (not b.share_register or coalesce(o.shares, 0) > 0)));
$$;
-- As before, and the secretary can always open the documents they look after. Nothing else is widened.
create or replace function public.sh_perm(p_business uuid, p_perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_owner() or public.is_accountant_for(p_business) or (p_perm = 'documents' and public.is_secretary_for(p_business)) or exists (
    select 1 from public.business_owners o join public.businesses b on b.id = o.business_id
    where o.user_id = auth.uid() and auth.uid() is not null and o.active and o.status = 'active' and o.business_id = p_business
      and case p_perm when 'transactions' then o.can_view_transactions
                      when 'documents' then o.can_view_documents
                      when 'register' then coalesce(o.can_view_register, b.shareholders_see_register)
                      else true end);
$$;

-- =========================================================================================
-- 2. Documents: the secretary adds company records (never removes them, never financial statements)
-- =========================================================================================
drop policy if exists sd_secretary_ins on public.shareholder_documents;
create policy sd_secretary_ins on public.shareholder_documents for insert to authenticated with check (
  public.is_secretary_for(business_id) and withdrawn_at is null and uploaded_by = auth.uid()
  and kind in ('registration','constitution','share_document','minutes','resolution') and file_path like business_id::text || '/%');
-- The 24 Dec version of this policy compared the folder with the business's NAME (an unqualified "name" inside the
-- subquery), so it refused every upload except the CEO's. storage.objects.name is the file's path.
drop policy if exists "shdocs manager insert" on storage.objects;
create policy "shdocs manager insert" on storage.objects for insert to authenticated with check (bucket_id = 'shareholder-docs'
  and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(storage.objects.name))[1] and public.can_edit_company(b.id)));

create or replace function public.tell_owner_of_document()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_owner() then
    perform public.notify_owners('share_register', 'Company document uploaded', format('%s uploaded "%s".', public._actor_name(new.business_id), new.title), '/owner/share-register?b=' || new.business_id);
  end if;
  return null;
end $$;
drop trigger if exists trg_tell_owner_document on public.shareholder_documents;
create trigger trg_tell_owner_document after insert on public.shareholder_documents for each row execute function public.tell_owner_of_document();

-- =========================================================================================
-- 3. Prepared share changes
-- =========================================================================================
alter table public.share_change_requests enable row level security;
revoke all on public.share_change_requests from anon, authenticated;
grant select on public.share_change_requests to authenticated;
drop policy if exists scr_read on public.share_change_requests;
create policy scr_read on public.share_change_requests for select to authenticated using (public.can_edit_company(business_id));

-- What was prepared cannot be altered, only decided, and only once.
create or replace function public.guard_share_change_requests()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Prepared share changes stay on record.' using errcode = '42501'; end if;
  if old.status <> 'pending' or (to_jsonb(new) - array['status','decided_by','decided_by_name','decided_at','decision_note','share_txn_id'])
      is distinct from (to_jsonb(old) - array['status','decided_by','decided_by_name','decided_at','decision_note','share_txn_id']) then
    raise exception 'A prepared share change cannot be edited. Withdraw it and prepare a new one.' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists trg_guard_share_change on public.share_change_requests;
create trigger trg_guard_share_change before update or delete on public.share_change_requests for each row execute function public.guard_share_change_requests();
drop trigger if exists trg_bump_register on public.share_change_requests;
create trigger trg_bump_register after insert or update on public.share_change_requests for each row execute function public.bump_share_register();
drop trigger if exists trg_audit_share_change_requests on public.share_change_requests;
create trigger trg_audit_share_change_requests after insert or update or delete on public.share_change_requests for each row execute function public.audit_trigger();

/** The secretary prepares a change. Obvious mistakes are refused here; every check of the register runs again on approval. */
create or replace function public.prepare_share_change(p_business uuid, p_kind text, p_from uuid, p_to uuid, p_new_name text, p_shares numeric, p_effective date,
  p_amount numeric, p_form text, p_doc_ref text, p_doc_id uuid, p_note text, p_corrects uuid, p_key uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.share_change_requests; t public.share_transactions; v_id uuid; v_who text;
  v_new text := nullif(regexp_replace(trim(coalesce(p_new_name, '')), '\s+', ' ', 'g'), '');
begin
  if not public.is_secretary_for(p_business) then raise exception 'Only the Company Secretary of this business can prepare share changes.' using errcode = '42501'; end if;
  if not exists (select 1 from public.businesses where id = p_business and share_register) then raise exception 'No shares have been set up for this business yet.'; end if;
  if p_key is null then raise exception 'Missing entry key.'; end if;
  select * into r from public.share_change_requests where client_key = p_key;
  if r.id is not null then
    if r.business_id = p_business and r.prepared_by = auth.uid() then return r.id; end if;   -- the same tap sent twice
    raise exception 'This entry key was already used.';
  end if;
  v_who := public._actor_name(p_business);
  r.business_id := p_business; r.kind := p_kind; r.client_key := p_key; r.note := nullif(trim(coalesce(p_note, '')), ''); r.document_ref := nullif(trim(coalesce(p_doc_ref, '')), '');

  if p_kind = 'correction' then
    select * into t from public.share_transactions where id = p_corrects and business_id = p_business;
    if t.id is null then raise exception 'Choose the entry to correct.'; end if;
    if t.kind = 'correction' then raise exception 'A correction cannot be corrected. Prepare the right entry instead.'; end if;
    if exists (select 1 from public.share_transactions where reverses_id = t.id) then raise exception '% was already corrected.', t.reference; end if;
    if exists (select 1 from public.share_change_requests where corrects_id = t.id and status = 'pending') then raise exception 'A correction of % is already waiting for the CEO.', t.reference; end if;
    if length(coalesce(r.note, '')) < 5 then raise exception 'Give the reason for the correction. It stays on the register.'; end if;
    r.corrects_id := t.id; r.from_owner := t.to_owner; r.from_name := t.to_name; r.to_owner := t.from_owner; r.to_name := t.from_name;
    r.shares := t.shares; r.amount := t.amount; r.effective_date := t.effective_date; r.form := 'cash';
  elsif p_kind in ('issue','allotment','transfer') then
    if p_shares is null or p_shares::text in ('NaN','Infinity','-Infinity') or p_shares <= 0 or p_shares <> trunc(p_shares) or p_shares > 1000000000 then
      raise exception 'Enter a whole number of shares, 1 or more.'; end if;
    if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount < 0 then raise exception 'Enter the amount paid (0 if nothing was paid).'; end if;
    if p_effective is null or p_effective > (now() at time zone 'Africa/Accra')::date then raise exception 'The effective date cannot be in the future.'; end if;
    if coalesce(p_form, '') not in ('cash','in_kind') then raise exception 'Say whether it was paid in cash or in kind.'; end if;
    if (p_to is null) = (v_new is null) then raise exception 'Choose the shareholder receiving the shares, or enter a new one.'; end if;
    if p_to is not null then
      select full_name into r.to_name from public.business_owners where id = p_to and business_id = p_business;
      if r.to_name is null then raise exception 'The shareholder receiving the shares was not found.'; end if;
    else r.to_name := v_new; end if;
    if p_kind = 'transfer' then
      select full_name into r.from_name from public.business_owners where id = p_from and business_id = p_business;
      if r.from_name is null then raise exception 'Choose the shareholder who is selling or transferring.'; end if;
      if p_from = p_to then raise exception 'The seller and the buyer are the same person.'; end if;
      if p_shares > public.share_holding(p_from) then raise exception '% holds % shares, so % cannot be transferred.', r.from_name, public.share_holding(p_from), p_shares; end if;
      r.from_owner := p_from;
    elsif p_from is not null then raise exception 'New shares come from the company, not from a shareholder.'; end if;
    if p_doc_id is not null and not exists (select 1 from public.shareholder_documents where id = p_doc_id and business_id = p_business and withdrawn_at is null) then
      raise exception 'That document does not belong to this business.'; end if;
    r.to_owner := p_to; r.shares := p_shares; r.amount := round(p_amount, 2); r.form := p_form; r.effective_date := p_effective; r.document_id := p_doc_id;
  else raise exception 'Choose an issue, an allotment, a transfer or a correction.'; end if;

  insert into public.share_change_requests (business_id, kind, from_owner, from_name, to_owner, to_name, shares, amount, form, effective_date, document_ref, document_id, note, corrects_id, client_key, prepared_by, prepared_by_name)
  values (r.business_id, r.kind, r.from_owner, r.from_name, r.to_owner, r.to_name, r.shares, r.amount, r.form, r.effective_date, r.document_ref, r.document_id, r.note, r.corrects_id, r.client_key, auth.uid(), v_who)
  returning id into v_id;
  perform public.notify_owners('share_register', 'Share change waiting for your approval',
    case when p_kind = 'correction' then format('%s prepared a correction of %s: %s', v_who, t.reference, r.note)
         else format('%s prepared %s: %s shares%s to %s.', v_who, case p_kind when 'transfer' then 'a transfer' when 'issue' then 'an issue' else 'an allotment' end, r.shares, coalesce(' from ' || r.from_name, ''), r.to_name) end,
    '/owner/share-register?b=' || p_business);
  return v_id;
end $$;

/** CEO only. Approving writes the change to the register with the same checks as a direct entry; if the register has moved
    on and it no longer fits, nothing is saved and the request keeps waiting. */
create or replace function public.review_share_change(p_id uuid, p_approve boolean, p_note text)
returns text language plpgsql security definer set search_path = public as $$
declare r public.share_change_requests; v_ref text; v_by text; v_txn uuid; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Approve or reject the change.'; end if;
  select * into r from public.share_change_requests where id = p_id for update;
  if r.id is null then raise exception 'Prepared change not found.'; end if;
  if r.status <> 'pending' then raise exception 'This change was already %.', r.status; end if;
  if p_approve then
    v_by := 'Prepared by ' || r.prepared_by_name || ' (Company Secretary), approved by the CEO.';
    if r.kind = 'correction' then
      v_ref := public.correct_share_entry(r.corrects_id, r.note || ' ' || v_by, r.document_ref, r.client_key);
    else
      v_ref := public.record_share_entry(r.business_id, r.kind, r.from_owner, r.to_owner, case when r.to_owner is null then r.to_name end, r.shares, r.effective_date, r.amount, r.form,
        r.document_ref, r.document_id, concat_ws(' ', r.note, v_by), r.client_key);
    end if;
    select id into strict v_txn from public.share_transactions where client_key = r.client_key;
  elsif v_note is null then raise exception 'Tell the secretary why it is rejected.'; end if;
  update public.share_change_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_by_name = public._actor_name(r.business_id),
    decided_at = now(), decision_note = v_note, share_txn_id = v_txn where id = p_id;
  return v_ref;
end $$;

/** The secretary takes back a change the CEO has not decided yet. */
create or replace function public.withdraw_share_change(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.share_change_requests;
begin
  select * into r from public.share_change_requests where id = p_id for update;
  if r.id is null or r.prepared_by is distinct from auth.uid() or not public.is_secretary_for(r.business_id) then
    raise exception 'Only the Company Secretary who prepared this change can withdraw it.' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'This change was already %.', r.status; end if;
  update public.share_change_requests set status = 'withdrawn', decided_by = auth.uid(), decided_by_name = r.prepared_by_name, decided_at = now() where id = p_id;
end $$;

/** Prepared changes for the register screen: the CEO, register managers and the secretary only. Waiting ones first. */
create or replace function public._share_requests(p_business uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not public.can_edit_company(p_business) then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'from_owner', q.from_owner, 'from_name', q.from_name, 'to_owner', q.to_owner, 'to_name', q.to_name, 'shares', q.shares, 'amount', q.amount, 'form', q.form,
      'effective_date', q.effective_date, 'document_ref', q.document_ref, 'document_title', (select d.title from public.shareholder_documents d where d.id = q.document_id), 'note', q.note,
      'corrects', (select x.reference from public.share_transactions x where x.id = q.corrects_id), 'status', q.status, 'prepared_by', q.prepared_by_name, 'prepared_at', q.prepared_at, 'mine', q.prepared_by = auth.uid(),
      'decided_by', q.decided_by_name, 'decided_at', q.decided_at, 'decision_note', q.decision_note, 'entry', (select x.reference from public.share_transactions x where x.id = q.share_txn_id))
      order by q.status = 'pending' desc, q.prepared_at desc)
    from (select * from public.share_change_requests where business_id = p_business order by status = 'pending' desc, prepared_at desc limit 50) q), '[]'::jsonb) end;
$$;

-- =========================================================================================
-- 4. Company profile: opened to the secretary; the register read tells the screen what this person may do
-- =========================================================================================
create or replace function public._open_company_profile(p_business uuid)
returns public.businesses language plpgsql security definer set search_path = public as $$
declare b public.businesses;
begin
  if not public.can_edit_company(p_business) then raise exception 'Only the CEO, the Company Secretary or an authorised company administrator can change the company profile.' using errcode = '42501'; end if;
  select * into b from public.businesses where id = p_business for update;
  if b.id is null or not exists (select 1 from public.company_profiles where business_id = p_business) then raise exception 'This business does not keep a register.'; end if;
  return b;
end $$;
do $$ declare f record; src text; begin
  for f in select * from (values
      ('save_company_profile', '_open_company_register(p_business)', '_open_company_profile(p_business)'),
      ('save_company_profile', '  return v_ver;', '  if not public.is_owner() then perform public.notify_owners(''share_register'', ''Company profile changed'', format(''%s changed the company profile. Check it and mark it as verified.'', public._actor_name(p_business)), ''/owner/share-register?b='' || p_business); end if; return v_ver;'),
      ('share_register', '''can_manage'', v_mgr, ''is_ceo''', '''can_manage'', v_mgr, ''can_edit'', public.can_edit_company(p_business), ''can_prepare'', public.is_secretary_for(p_business) and not v_mgr, ''requests'', public._share_requests(p_business), ''is_ceo''')
    ) v(fn, old, new) loop
    select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f.fn;
    if position(f.new in src) > 0 then continue; end if;
    if position(f.old in src) = 0 then raise exception 'Unexpected version of %', f.fn; end if;
    execute replace(src, f.old, f.new);
  end loop;
end $$;

-- =========================================================================================
-- 5. Execute rights, and Emmanuel
-- =========================================================================================
do $$ declare f text; begin
  foreach f in array array['tell_owner_of_document()','guard_share_change_requests()','_share_requests(uuid)','_open_company_profile(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['is_secretary_for(uuid)','can_edit_company(uuid)','can_view_share_register(uuid)','prepare_share_change(uuid,text,uuid,uuid,text,numeric,date,numeric,text,text,uuid,text,uuid,uuid)','review_share_change(uuid,boolean,text)','withdraw_share_change(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
end $$;

do $$ declare n int; begin
  update public.business_owners o set is_secretary = true from public.businesses b
    where b.id = o.business_id and b.brand_group = 'path' and o.login_code = 'SH-EMMANUEL';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'Expected one PATH login SH-EMMANUEL, found %.', n; end if;
end $$;
commit;

-- Check: exactly one line, Emmanuel Obeng Akotua at PATH Group Limited.
select b.name, o.full_name, o.login_code, o.is_secretary from public.business_owners o join public.businesses b on b.id = o.business_id where o.is_secretary;
