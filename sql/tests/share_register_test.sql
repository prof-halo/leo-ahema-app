-- Checks the PATH share register's sums, limits and access rules. It ALWAYS ends in an error whose text is the
-- result ("ALL n CHECKS PASSED" or the first failure), so everything it does is rolled back. Safe on the live database.
do $test$
declare
  biz uuid; other uuid; ceo uuid; u_edm uuid; u_ben uuid; u_aha uuid; u_staff uuid;
  st uuid; ed uuid; be uuid; ah uuid; em uuid; nw uuid;
  n int := 0; r jsonb; v0 jsonb; v1 jsonb; t uuid; k uuid; div uuid; x numeric; s text; loans0 numeric; cap0 numeric;
begin
  select id into biz from public.businesses where share_register;
  select business_id into other from public.business_owners where business_id <> biz limit 1;
  select id into ceo from public.profiles where role::text = 'owner' and active limit 1;
  select id into u_staff from public.profiles where role::text = 'employee' and active limit 1;
  select id into st from public.business_owners where business_id = biz and is_ceo;
  select id, user_id into ed, u_edm from public.business_owners where business_id = biz and login_code = 'SH-EDMUND';
  select id, user_id into be, u_ben from public.business_owners where business_id = biz and login_code = 'SH-BENJAMIN';
  select id, user_id into ah, u_aha from public.business_owners where business_id = biz and login_code = 'SH-AHAFIA';
  select id into em from public.business_owners where business_id = biz and login_code = 'SH-EMMANUEL';
  select coalesce(sum(amount - paid), 0) into loans0 from public.debts where business_id = biz and owner_id is not null;
  -- helpers: become(user), ok(condition, name), refused(sql, expected words, name)
  create function pg_temp.become(u uuid) returns void language plpgsql as $f$ begin
    perform set_config('request.jwt.sub', coalesce(u::text, ''), true);
    perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal2')::text end, true); end $f$;
  create function pg_temp.ok(c boolean, w text) returns int language plpgsql as $f$ begin if c is not true then raise exception 'FAILED: %', w; end if; return 1; end $f$;
  create function pg_temp.refused(q text, words text, w text) returns int language plpgsql as $f$ declare m text; begin
    begin execute q; exception when others then m := sqlerrm; end;
    if m is null then raise exception 'FAILED (was allowed): %', w; end if;
    if m !~* words then raise exception 'FAILED (wrong refusal "%"): %', m, w; end if; return 1; end $f$;
  create function pg_temp.entry(b uuid, kind text, f uuid, t uuid, nm text, sh numeric, d date, amt numeric, doc text) returns text language sql as $f$
    select public.record_share_entry(b, kind, f, t, nm, sh, d, amt, 'cash', doc, null, null, gen_random_uuid()) $f$;

  -- ---- opening position ----
  perform pg_temp.become(ceo); set local role authenticated;
  r := public.share_register(biz);
  n := n + pg_temp.ok((r->>'issued')::int = 210 and (r->>'capital')::numeric = 10500, 'opening totals are 210 shares and 10,500');
  n := n + pg_temp.ok((select string_agg(h->>'shares' || '/' || (h->>'contributed')::numeric::int || '/' || round((h->>'pct')::numeric * 100, 2), ' ' order by h->>'full_name') from jsonb_array_elements(r->'holders') h)
    = '40/2000/19.05 40/2000/19.05 40/2000/19.05 31/1550/14.76 59/2950/28.10', 'each opening holding, capital and % as in the workbook');
  n := n + pg_temp.ok((select sum((h->>'pct')::numeric) from jsonb_array_elements(r->'holders') h) between 0.999999 and 1.000001, 'percentages from share counts add to 100%');
  n := n + pg_temp.ok(r::text !~* 'loan', 'the register carries no loan figures');

  -- ---- dividend fixed before a transfer ----
  div := public.declare_dividend(biz, '2026-01-01', '2026-01-31', 2100, 2100, 'test', null); perform public.approve_dividend(div);
  v0 := (select jsonb_object_agg(owner_id, amount) from public.dividend_allocations where declaration_id = div);

  -- ---- transfer ----
  s := pg_temp.entry(biz, 'transfer', ed, ah, null, 10, current_date, 900, 'T-1');
  r := public.share_register(biz);
  n := n + pg_temp.ok((r->>'issued')::int = 210 and (r->>'capital')::numeric = 10500, 'a transfer changes neither shares in issue nor company capital');
  n := n + pg_temp.ok((select shares from public.business_owners where id = ed) = 30 and (select shares from public.business_owners where id = ah) = 50, 'transfer moves 10 shares');
  n := n + pg_temp.ok((select e->>'verified_at' is null from jsonb_array_elements(r->'transactions') e where e->>'reference' = s), 'a new entry starts provisional');
  n := n + pg_temp.ok((select pct from public.business_ownership(biz) where owner_id = ah) = round(50/210.0, 6), 'ownership function agrees after a transfer');
  n := n + pg_temp.ok((select capital from public.business_ownership(biz) where owner_id = ah) = 2500 and (select sum(capital) from public.business_ownership(biz)) = 10500, 'paid-up capital follows the shares, total unchanged');
  v1 := public.share_value(biz);
  n := n + pg_temp.ok((v1->>'shares')::int = 210 and (select (h->>'shares')::int from jsonb_array_elements(v1->'holders') h where h->>'owner_id' = ah::text) = 50, 'share value agrees after a transfer');
  n := n + pg_temp.ok(v0 = (select jsonb_object_agg(owner_id, amount) from public.dividend_allocations where declaration_id = div), 'a declared dividend does not move with a later transfer');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''transfer'',%L,%L,null,10,current_date,900,''t-1'')', biz, ed, ah), 'already on the register', 'duplicate entry');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''transfer'',%L,%L,null,31,current_date,0,''x'')', biz, ed, ah), 'holds 30 shares', 'transfer above the holding');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''transfer'',%L,%L,null,5,''2025-01-01'',0,''x'')', biz, ed, ah), 'did not hold enough', 'transfer dated before the seller had shares');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''transfer'',%L,%L,null,31,''2026-08-01'',0,''x'')', biz, em, ah), 'did not hold enough', 'transfer dated before the last share was held');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''transfer'',%L,%L,null,5,current_date,0,''x'')', biz, ed, ed), 'same person', 'transfer to self');
  foreach x in array array[0, -5, 1.5, 'NaN'::numeric, 1e12] loop
    n := n + pg_temp.refused(format('select pg_temp.entry(%L,''issue'',null,%L,null,%L,current_date,0,''x'')', biz, ed, x), 'whole number', 'share quantity ' || x);
  end loop;
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''issue'',null,%L,null,5,current_date+1,0,''x'')', biz, ed), 'future', 'future date');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''issue'',null,(select id from public.business_owners where business_id = %L limit 1),null,5,current_date,0,''x'')', biz, other), 'not found', 'someone from another business');

  -- ---- issue to a new shareholder, allotment, same tap twice ----
  k := gen_random_uuid();
  s := public.record_share_entry(biz, 'issue', null, null, 'Test  Newholder', 40, current_date, 4000, 'cash', 'I-1', null, null, k);
  n := n + pg_temp.ok(s = public.record_share_entry(biz, 'issue', null, null, 'Test Newholder', 40, current_date, 4000, 'cash', 'I-1', null, null, k), 'the same tap sent twice saves once');
  select id into nw from public.business_owners where business_id = biz and full_name = 'Test Newholder';
  r := public.share_register(biz);
  n := n + pg_temp.ok((r->>'issued')::int = 250 and (r->>'capital')::numeric = 14500 and (select shares_in_issue from public.businesses where id = biz) = 250, 'an issue raises shares in issue and capital');
  n := n + pg_temp.ok((select pct from public.business_ownership(biz) where owner_id = st) = round(59/250.0, 6), 'an issue dilutes existing holders');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''issue'',null,null,''test newholder'',1,current_date,0,''z'')', biz), 'already on the register', 'the same person added twice');
  perform pg_temp.entry(biz, 'allotment', null, nw, null, 10, current_date, 0, 'A-1');
  v1 := public.share_value(biz);
  n := n + pg_temp.ok((v1->>'shares')::int = 260 and (v1->>'capital')::numeric = 14500 and abs((v1->>'per_share')::numeric - round((v1->>'equity')::numeric / 260, 2)) < 0.01
    and ((v1->'history'->-1)->>'per_share') = (v1->>'per_share') and ((v1->'history'->0)->>'per_share')::numeric = 50, 'share value and its history follow an issue and an allotment');

  -- ---- corrections ----
  select id into t from public.share_transactions where reference = s and business_id = biz;
  n := n + pg_temp.refused(format('select public.correct_share_entry(%L, '''', null, gen_random_uuid())', t), 'reason', 'correction without a reason');
  perform pg_temp.entry(biz, 'transfer', nw, st, null, 45, current_date, 0, 'T-2');
  n := n + pg_temp.refused(format('select public.correct_share_entry(%L, ''entered in error'', null, gen_random_uuid())', t), 'did not hold enough', 'correcting an issue whose shares were sold on');
  perform public.correct_share_entry((select id from public.share_transactions where business_id = biz and document_ref = 'T-2'), 'entered in error', 'C-1', gen_random_uuid());
  perform public.correct_share_entry(t, 'entered in error', 'C-2', gen_random_uuid());
  r := public.share_register(biz);
  n := n + pg_temp.ok((r->>'issued')::int = 220 and (r->>'capital')::numeric = 10500, 'a correction reverses shares and the capital paid for them');
  n := n + pg_temp.ok((select count(*) from public.share_transactions where business_id = biz) = 12 and exists (select 1 from public.share_transactions where id = t and shares = 40), 'the original line is still there beside its correction');
  n := n + pg_temp.refused(format('select public.correct_share_entry(%L, ''entered in error'', null, gen_random_uuid())', t), 'already corrected', 'second correction');

  -- ---- capital without shares, loans apart ----
  perform public.record_capital_contribution(biz, be, 300, current_date, 'cash', 'M-1', null, gen_random_uuid());
  n := n + pg_temp.ok((public.share_register(biz)->>'capital')::numeric = 10800 and (public.share_register(biz)->>'issued')::int = 220, 'a capital contribution adds capital, not shares');
  n := n + pg_temp.refused(format('select public.record_capital_contribution(%L,%L,300,current_date,''cash'',''m-1'',null,gen_random_uuid())', biz, be), 'already recorded', 'duplicate contribution');
  n := n + pg_temp.ok((select coalesce(sum(amount - paid), 0) from public.debts where business_id = biz and owner_id is not null) = loans0, 'shareholder loans untouched');

  -- ---- profile and verification ----
  n := n + pg_temp.refused(format('select public.save_company_profile(%L, ''{"authorized_shares":"100"}'', %s)', biz, (select version from public.company_profiles where business_id = biz)), 'fewer than', 'authorised below issued');
  n := n + pg_temp.refused(format('select public.save_company_profile(%L, ''{}'', 99)', biz), 'someone else', 'stale edit');
  perform public.save_company_profile(biz, '{"registered_name":"PATH GROUP LIMITED","registration_no":"TEST-1","authorized_shares":"225","nominal_value":"50","directors":["A B"," ",""]}', (select version from public.company_profiles where business_id = biz));
  n := n + pg_temp.ok((public.share_register(biz)->'profile'->>'registration_no') = 'TEST-1' and (public.share_register(biz)->'profile'->'directors') = '["A B"]', 'profile saved');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''issue'',null,%L,null,6,current_date,0,''q'')', biz, ed), 'authorised', 'issue above authorised shares');
  x := (select count(*) from public.share_transactions where business_id = biz and entry_no <= 7 and verified_at is null);
  n := n + pg_temp.ok(public.verify_company_records(biz, 'register', 'Official register', 7) = x, 'the CEO verifies the entries checked, not later ones');

  -- ---- nobody can go round the register, the CEO included ----
  n := n + pg_temp.refused(format('update public.business_owners set shares = 99 where id = %L', ed), 'share register', 'editing shares directly');
  n := n + pg_temp.refused(format('select public.set_ownership(%L, 99, null, null, current_date, ''x'', null)', ed), 'share register', 'the old edit form');
  n := n + pg_temp.refused(format('update public.businesses set shares_in_issue = 999 where id = %L', biz), 'share register', 'editing shares in issue');
  n := n + pg_temp.refused(format('update public.businesses set share_register = false where id = %L', biz), 'share register', 'switching the register off');
  n := n + pg_temp.refused(format('update public.business_owners set status = ''exited'' where id = %L', ed), 'still holds', 'exit while holding shares');
  n := n + pg_temp.refused(format('update public.owner_capital set amount = 1 where owner_id = %L', ed), 'cannot be changed', 'editing capital');
  n := n + pg_temp.refused(format('select public.reverse_owner_entry(''owner_capital'', (select id from public.owner_capital where owner_id = %L limit 1), ''x'')', ed), 'paid for shares', 'reversing share capital alone');
  n := n + pg_temp.refused('update public.share_transactions set shares = 1', 'permission denied', 'editing the ledger');
  n := n + pg_temp.refused('delete from public.share_transactions', 'permission denied', 'deleting from the ledger');
  n := n + pg_temp.refused('insert into public.share_register_admins(business_id,user_id) select null,null', 'permission denied', 'granting access directly');
  reset role;
  n := n + pg_temp.refused('update public.share_transactions set shares = 1', 'cannot be changed', 'editing the ledger as the database owner');
  n := n + pg_temp.refused('delete from public.share_transactions', 'cannot be deleted', 'deleting as the database owner');

  -- ---- shareholders: read only ----
  perform pg_temp.become(u_edm); set local role authenticated;
  r := public.share_register(biz);
  n := n + pg_temp.ok(jsonb_array_length(r->'holders') = 6 and not (r->>'can_manage')::boolean, 'a shareholder reads the whole register');
  n := n + pg_temp.ok((select bool_and(h->>'account' is null) from jsonb_array_elements(r->'holders') h), 'account links are hidden from shareholders');
  n := n + pg_temp.ok((select count(*) from public.share_transactions where business_id = biz) = 12 and (select count(*) from public.share_register_state where business_id = biz) = 1, 'a shareholder gets the live signal');
  n := n + pg_temp.ok((select count(*) from public.business_owners where business_id = biz) = 1 and (select count(*) from public.business_ownership(biz)) = 1, 'other shareholders'' private rows and loans stay hidden');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''transfer'',%L,%L,null,1,current_date,0,''h'')', biz, ah, ed), 'only the CEO', 'shareholder recording');
  n := n + pg_temp.refused(format('select public.save_company_profile(%L,''{}'',1)', biz), 'only the CEO', 'shareholder editing the profile');
  n := n + pg_temp.refused(format('select public.set_share_admin(%L,%L,true)', biz, u_edm), 'CEO only', 'shareholder granting themselves access');
  reset role; perform pg_temp.become(u_ben); set local role authenticated;
  n := n + pg_temp.ok(not (public.share_register(biz)->>'can_manage')::boolean, 'the Chief Accountant can read');
  n := n + pg_temp.refused(format('select public.share_register(%L)', other), 'do not have access', 'register of another business');
  n := n + pg_temp.refused(format('select pg_temp.entry(%L,''issue'',null,%L,null,1,current_date,0,''h'')', biz, be), 'only the CEO', 'the Chief Accountant recording');

  -- ---- staff: nothing, until the CEO authorises an account ----
  reset role; perform pg_temp.become(u_staff); set local role authenticated;
  n := n + pg_temp.refused(format('select public.share_register(%L)', biz), 'do not have access', 'staff reading the register');
  n := n + pg_temp.ok((select count(*) from public.share_transactions) + (select count(*) from public.company_profiles) + (select count(*) from public.share_register_state) + (select count(*) from public.my_share_registers()) = 0, 'staff see no rows');
  reset role; perform pg_temp.become(ceo); set local role authenticated; perform public.set_share_admin(biz, u_staff, true);
  reset role; perform pg_temp.become(u_staff); set local role authenticated;
  s := pg_temp.entry(biz, 'transfer', ah, ed, null, 1, current_date, 0, 'ADM');
  n := n + pg_temp.ok((select recorded_by = u_staff and recorded_by_name is not null from public.share_transactions where reference = s), 'an authorised administrator records under their own name');
  n := n + pg_temp.refused(format('select public.verify_company_records(%L,''register'',''abc'',99)', biz), 'CEO only', 'administrator marking as verified');
  reset role; n := n + pg_temp.ok(exists (select 1 from public.notifications where user_id = ceo and kind = 'share_register'), 'the CEO is told about an administrator''s entry');
  perform pg_temp.become(ceo); set local role authenticated; perform public.set_share_admin(biz, u_staff, false);
  reset role; perform pg_temp.become(u_staff); set local role authenticated;
  n := n + pg_temp.refused(format('select public.share_register(%L)', biz), 'do not have access', 'administrator after removal');

  -- ---- a shareholder who sells everything loses the register; signed-out visitors never had it ----
  reset role; perform pg_temp.become(ceo); set local role authenticated;
  perform pg_temp.entry(biz, 'transfer', ah, st, null, (select shares from public.business_owners where id = ah), current_date, 0, 'ALL');
  n := n + pg_temp.ok((select sum((h->>'paid_up')::numeric) from jsonb_array_elements(public.share_register(biz)->'holders') h) + 300 = 10800, 'paid-up capital still adds up after a full sale');
  reset role; perform pg_temp.become(u_aha); set local role authenticated;
  n := n + pg_temp.refused(format('select public.share_register(%L)', biz), 'do not have access', 'former shareholder');
  reset role; perform pg_temp.become(null); set local role anon;
  n := n + pg_temp.refused(format('select public.share_register(%L)', biz), 'permission denied', 'signed-out visitor');
  reset role;
  raise exception 'ALL % CHECKS PASSED (rolled back)', n;
end $test$;
