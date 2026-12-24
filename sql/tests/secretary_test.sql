-- Checks what the PATH Company Secretary can and cannot do. Like the other tests it ALWAYS ends in an error whose text is
-- the result ("ALL n CHECKS PASSED" or the first failure), so everything it does is rolled back.
do $test$
declare
  biz uuid; other uuid; ceo uuid; u_em uuid; u_ed uuid; u_ben uuid; em uuid; ed uuid; ah uuid; op uuid;
  n int := 0; r jsonb; q uuid; k uuid := gen_random_uuid(); s text; iss int; ent int; doc uuid; v int; txns int;
begin
  select id into biz from public.businesses where brand_group = 'path' and share_register;
  select id into other from public.businesses where brand_group <> 'path' order by sort_order limit 1;
  select id into ceo from public.profiles where role::text = 'owner' and active order by created_at limit 1;
  select id, user_id into em, u_em from public.business_owners where business_id = biz and login_code = 'SH-EMMANUEL';
  select id, user_id into ed, u_ed from public.business_owners where business_id = biz and login_code = 'SH-EDMUND';
  select id into ah from public.business_owners where business_id = biz and login_code = 'SH-AHAFIA';
  select user_id into u_ben from public.business_owners where business_id = biz and login_code = 'SH-BENJAMIN';
  select id into op from public.share_transactions where business_id = biz and kind = 'opening' and to_owner = ah limit 1;
  iss := public.shares_issued(biz); select count(*) into ent from public.share_transactions where business_id = biz;
  create function pg_temp.become(u uuid) returns void language plpgsql as $f$ begin
    perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
    perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal2')::text end, true); end $f$;
  create function pg_temp.ok(c boolean, w text) returns int language plpgsql as $f$ begin if c is not true then raise exception 'FAILED: %', w; end if; return 1; end $f$;
  create function pg_temp.refused(q text, words text, w text) returns int language plpgsql as $f$ declare m text; begin
    begin execute q; exception when others then m := sqlerrm; end;
    if m is null then raise exception 'FAILED (was allowed): %', w; end if;
    if m !~* words then raise exception 'FAILED (wrong refusal "%"): %', m, w; end if; return 1; end $f$;
  create function pg_temp.prep(b uuid, kind text, f uuid, t uuid, nm text, sh numeric, d date, amt numeric, note text, c uuid) returns uuid language sql as $f$
    select public.prepare_share_change(b, kind, f, t, nm, sh, d, amt, 'cash', 'SEC-' || coalesce(note, ''), null, note, c, gen_random_uuid()) $f$;

  -- ---- what the secretary sees ----
  perform pg_temp.become(u_em); set local role authenticated;
  r := public.share_register(biz);
  n := n + pg_temp.ok((r->>'can_edit')::boolean and (r->>'can_prepare')::boolean and not (r->>'can_manage')::boolean and not (r->>'is_ceo')::boolean, 'the secretary may edit and prepare, not manage');
  n := n + pg_temp.ok((select bool_and(h->>'account' is null) from jsonb_array_elements(r->'holders') h), 'account links stay hidden');
  n := n + pg_temp.ok((select count(*) from public.business_owners where business_id = biz) = 1, 'other shareholders'' private rows stay hidden');
  n := n + pg_temp.refused(format('select public.share_register(%L)', other), 'do not have access', 'another business''s register');

  -- ---- company profile ----
  v := (r->'profile'->>'version')::int;
  perform public.save_company_profile(biz, '{"registered_name":"PATH GROUP LIMITED","registration_no":"TEST-9","company_secretary":"Emmanuel Obeng Akotua","nominal_value":"50"}', v);
  n := n + pg_temp.ok(public.share_register(biz)->'profile'->>'registration_no' = 'TEST-9' and public.share_register(biz)->'profile'->>'verified_at' is null, 'the secretary edits the profile and it is provisional');
  n := n + pg_temp.refused(format('select public.save_company_profile(%L, ''{}'', 1)', other), 'only the CEO', 'profile of another business');
  n := n + pg_temp.refused(format('select public.verify_company_records(%L,''profile'',''abc'',%s)', biz, v + 1), 'CEO only', 'the secretary verifying');

  -- ---- documents ----
  insert into storage.objects (bucket_id, name) values ('shareholder-docs', biz || '/test.pdf');
  insert into public.shareholder_documents (business_id, kind, title, file_path) values (biz, 'registration', 'Test certificate', biz || '/test.pdf');
  n := n + pg_temp.ok(exists (select 1 from storage.objects where name = biz || '/test.pdf'), 'the secretary uploads and opens a company document');
  select id into doc from public.shareholder_documents where file_path = biz || '/test.pdf';
  n := n + pg_temp.refused(format('insert into storage.objects (bucket_id, name) values (''shareholder-docs'', %L)', other || '/x.pdf'), 'row-level security', 'a file for another business');
  n := n + pg_temp.refused(format('insert into public.shareholder_documents (business_id, kind, title, file_path) values (%L,''registration'',''x'',%L)', other, other || '/x.pdf'), 'row-level security', 'a document for another business');
  n := n + pg_temp.refused(format('insert into public.shareholder_documents (business_id, kind, title, file_path) values (%L,''financial_statement'',''x'',%L)', biz, biz || '/x.pdf'), 'row-level security', 'a financial statement');
  update public.shareholder_documents set withdrawn_at = now() where id = doc;
  n := n + pg_temp.ok((select withdrawn_at is null from public.shareholder_documents where id = doc), 'the secretary cannot withdraw a document');

  -- ---- nothing goes into the register directly ----
  n := n + pg_temp.refused(format('select public.record_share_entry(%L,''transfer'',%L,%L,null,1,current_date,0,''cash'',''h'',null,null,gen_random_uuid())', biz, ed, em), 'only the CEO', 'recording directly');
  n := n + pg_temp.refused(format('select public.correct_share_entry(%L,''a mistake'',null,gen_random_uuid())', op), 'only the CEO', 'correcting directly');
  n := n + pg_temp.refused(format('select public.record_capital_contribution(%L,%L,5,current_date,''cash'',null,null,gen_random_uuid())', biz, em), 'only the CEO', 'adding capital');
  n := n + pg_temp.refused(format('select public.set_share_admin(%L,%L,true)', biz, u_em), 'CEO only', 'giving themselves management access');
  update public.business_owners set is_accountant = true, shares = 200 where user_id = u_em;
  n := n + pg_temp.ok((select not is_accountant and shares = 31 from public.business_owners where id = em), 'changing their own access or shares does nothing');
  n := n + pg_temp.refused('insert into public.share_change_requests (business_id) values (null)', 'permission denied', 'writing a prepared change directly');
  n := n + pg_temp.refused('update public.share_change_requests set status = ''approved''', 'permission denied', 'marking a change as approved directly');

  -- ---- preparing ----
  q := public.prepare_share_change(biz, 'transfer', ed, ah, null, 10, current_date, 900, 'cash', 'SEC-T', doc, 'agreed sale', null, k);
  n := n + pg_temp.ok(q = public.prepare_share_change(biz, 'transfer', ed, ah, null, 10, current_date, 900, 'cash', 'SEC-T', doc, 'agreed sale', null, k), 'the same tap sent twice prepares once');
  n := n + pg_temp.ok((select shares from public.share_register(biz) j, jsonb_to_recordset(j->'holders') h(owner_id uuid, shares int) where owner_id = ed) = 40 and (select count(*) from public.share_transactions where business_id = biz) = ent, 'preparing changes nothing on the register');
  n := n + pg_temp.refused(format('select public.review_share_change(%L,true,null)', q), 'CEO only', 'approving their own change');
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''transfer'',%L,%L,null,41,current_date,0,''a'',null)', biz, ed, ah), 'holds 40 shares', 'more shares than held');
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''issue'',null,%L,null,1.5,current_date,0,''b'',null)', biz, ed), 'whole number', 'part of a share');
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''issue'',null,%L,null,5,current_date+1,0,''c'',null)', biz, ed), 'future', 'a future date');
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''issue'',null,%L,null,5,current_date,0,''d'',null)', other, ed), 'only the Company Secretary', 'preparing for another business');

  -- ---- others: shareholders and the accountant neither see drafts nor prepare them ----
  reset role; perform pg_temp.become(u_ed); set local role authenticated;
  n := n + pg_temp.ok((select count(*) from public.share_change_requests) = 0 and public.share_register(biz)->'requests' = '[]', 'an ordinary shareholder does not see prepared changes');
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''transfer'',%L,%L,null,1,current_date,0,''e'',null)', biz, ed, ah), 'only the Company Secretary', 'an ordinary shareholder preparing');
  n := n + pg_temp.refused(format('select public.withdraw_share_change(%L)', q), 'only the Company Secretary', 'someone else withdrawing it');
  n := n + pg_temp.refused(format('select public.save_company_profile(%L,''{}'',%s)', biz, v + 1), 'only the CEO', 'an ordinary shareholder editing the profile');
  n := n + pg_temp.refused(format('insert into storage.objects (bucket_id, name) values (''shareholder-docs'', %L)', biz || '/y.pdf'), 'row-level security', 'an ordinary shareholder uploading');
  reset role; perform pg_temp.become(u_ben); set local role authenticated;
  r := public.share_register(biz);
  n := n + pg_temp.ok(not (r->>'can_edit')::boolean and not (r->>'can_prepare')::boolean and r->'requests' = '[]', 'the Chief Accountant stays view-only');
  n := n + pg_temp.refused(format('select public.save_company_profile(%L,''{}'',%s)', biz, v + 1), 'only the CEO', 'the Chief Accountant editing the profile');

  -- ---- the CEO decides ----
  reset role;
  n := n + pg_temp.ok((select count(*) from public.notifications where user_id = ceo and title in ('Share change waiting for your approval', 'Company profile changed', 'Company document uploaded') and created_at >= now()) = 3, 'the CEO is told about each step');
  n := n + pg_temp.refused(format('update public.share_change_requests set shares = 20 where id = %L', q), 'cannot be edited', 'changing a prepared change, even as the database owner');
  perform pg_temp.become(ceo); set local role authenticated;
  n := n + pg_temp.ok((select count(*) from jsonb_array_elements(public.share_register(biz)->'requests') x where x->>'status' = 'pending') = 1, 'the CEO sees one waiting');
  s := public.review_share_change(q, true, null);
  n := n + pg_temp.ok((select shares from public.business_owners where id = ed) = 30 and (select shares from public.business_owners where id = ah) = 50 and public.share_register(biz)->>'issued' = iss::text, 'approval moves the shares');
  n := n + pg_temp.ok((select recorded_by = ceo and note like 'agreed sale%Emmanuel%approved by the CEO.' and document_id = doc from public.share_transactions where business_id = biz and reference = s), 'the entry names who prepared and who approved');
  n := n + pg_temp.refused(format('select public.review_share_change(%L,true,null)', q), 'already approved', 'approving twice');
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''issue'',null,%L,null,1,current_date,0,''f'',null)', biz, ed), 'only the Company Secretary', 'the CEO records directly instead of preparing');

  -- ---- reject, withdraw, correction, new shareholder, overtaken by events ----
  reset role; perform pg_temp.become(u_em); set local role authenticated;
  q := pg_temp.prep(biz, 'issue', null, em, null, 5, current_date, 250, 'reject me', null);
  reset role; perform pg_temp.become(ceo); set local role authenticated;
  n := n + pg_temp.refused(format('select public.review_share_change(%L,false,'' '')', q), 'why', 'rejecting without a reason');
  perform public.review_share_change(q, false, 'No resolution yet');
  n := n + pg_temp.ok(public.share_register(biz)->>'issued' = iss::text, 'a rejected issue changes nothing');
  reset role; perform pg_temp.become(u_em); set local role authenticated;
  n := n + pg_temp.ok(exists (select 1 from jsonb_array_elements(public.share_register(biz)->'requests') x where x->>'status' = 'rejected' and x->>'decision_note' = 'No resolution yet'), 'the secretary sees why');
  n := n + pg_temp.refused(format('select public.withdraw_share_change(%L)', q), 'already rejected', 'withdrawing after a decision');
  q := pg_temp.prep(biz, 'issue', null, em, null, 5, current_date, 250, 'withdraw me', null); perform public.withdraw_share_change(q);
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''correction'',null,null,null,null,null,null,''x'',%L)', biz, op), 'reason', 'a correction without a reason');
  q := pg_temp.prep(biz, 'issue', null, null, 'Test  Newholder', 40, current_date, 2000, 'new person', null);
  reset role; perform pg_temp.become(ceo); set local role authenticated;
  s := public.review_share_change(q, true, null);
  n := n + pg_temp.ok((public.share_register(biz)->>'issued')::int = iss + 40 and (select shares from public.business_owners where business_id = biz and full_name = 'Test Newholder') = 40, 'an approved issue adds the new shareholder');
  reset role; perform pg_temp.become(u_em); set local role authenticated;
  q := pg_temp.prep(biz, 'correction', null, null, null, null, null, null, 'issued in error', (select id from public.share_transactions where business_id = biz and reference = s));
  n := n + pg_temp.refused(format('select pg_temp.prep(%L,''correction'',null,null,null,null,null,null,''issued in error'',%L)', biz, (select id from public.share_transactions where business_id = biz and reference = s)), 'already waiting', 'a second correction of the same entry');
  reset role; perform pg_temp.become(ceo); set local role authenticated; perform public.review_share_change(q, true, null);
  n := n + pg_temp.ok((public.share_register(biz)->>'issued')::int = iss, 'an approved correction reverses the entry');
  reset role; perform pg_temp.become(u_em); set local role authenticated;
  q := pg_temp.prep(biz, 'transfer', ed, ah, null, 30, current_date, 0, 'too late', null);
  reset role; perform pg_temp.become(ceo); set local role authenticated;
  perform public.record_share_entry(biz, 'transfer', ed, em, null, 5, current_date, 0, 'cash', 'CEO-1', null, null, gen_random_uuid());
  n := n + pg_temp.refused(format('select public.review_share_change(%L,true,null)', q), 'holds 25 shares', 'a change that no longer fits');
  n := n + pg_temp.ok((select status from public.share_change_requests where id = q) = 'pending', 'it keeps waiting');

  -- ---- switched off ----
  update public.business_owners set is_secretary = false where id = em;
  reset role; perform pg_temp.become(u_em); set local role authenticated;
  r := public.share_register(biz);
  n := n + pg_temp.ok(not (r->>'can_edit')::boolean and not (r->>'can_prepare')::boolean and r->'requests' = '[]', 'the CEO switches it off: back to an ordinary shareholder');
  n := n + pg_temp.refused(format('select public.withdraw_share_change(%L)', q), 'only the Company Secretary', 'a former secretary withdrawing');
  reset role; perform pg_temp.become(null); set local role anon;
  n := n + pg_temp.refused(format('select public.review_share_change(%L,true,null)', q), 'permission denied', 'a signed-out visitor');
  reset role;
  raise exception 'ALL % CHECKS PASSED (rolled back)', n;
end $test$;
