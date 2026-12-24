-- Checks the registers of LeoPrints, LeoNet Wifi and Ahema Aqua, and setting up shares. It ALWAYS ends in an error whose
-- text is the result ("ALL n CHECKS PASSED" or the first failure), so everything it does is rolled back. Safe on the live database.
do $test$
declare
  lp uuid; ln uuid; aq uuid; pa uuid; ceo uuid; u_sh uuid; u_ben uuid; u_staff uuid; st uuid; sh uuid;
  n int := 0; r jsonb; v0 jsonb; v1 jsonb; o0 jsonb; path0 jsonb; cap numeric; shcap numeric; k uuid := gen_random_uuid(); d uuid; b text;
begin
  select id into lp from public.businesses where name = 'LeoPrints'; select id into ln from public.businesses where name = 'LeoNet Wifi';
  select id into aq from public.businesses where name = 'Ahema Aqua'; select id into pa from public.businesses where brand_group = 'path';
  select id into ceo from public.profiles where role::text = 'owner' and active limit 1;
  select id into u_staff from public.profiles where role::text = 'employee' and active limit 1;
  select id into st from public.business_owners where business_id = lp and is_ceo;
  select id, user_id into sh, u_sh from public.business_owners where business_id = lp and not is_ceo and user_id is not null limit 1;
  select user_id into u_ben from public.business_owners where business_id = pa and is_accountant limit 1;
  create function pg_temp.become(u uuid) returns void language plpgsql as $f$ begin
    perform set_config('request.jwt.sub', coalesce(u::text, ''), true);
    perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal2')::text end, true); end $f$;
  create function pg_temp.ok(c boolean, w text) returns int language plpgsql as $f$ begin if c is not true then raise exception 'FAILED: %', w; end if; return 1; end $f$;
  create function pg_temp.refused(q text, words text, w text) returns int language plpgsql as $f$ declare m text; begin
    begin execute q; exception when others then m := sqlerrm; end;
    if m is null then raise exception 'FAILED (was allowed): %', w; end if;
    if m !~* words then raise exception 'FAILED (wrong refusal "%"): %', m, w; end if; return 1; end $f$;
  path0 := public.share_value(pa); v0 := public.share_value(lp);

  -- ---- without shares: ownership follows capital, the same as the existing figures ----
  perform pg_temp.become(ceo); set local role authenticated;
  n := n + pg_temp.ok((select count(*) from public.my_share_registers()) = 4, 'the CEO sees four registers');
  r := public.share_register(lp); cap := (r->>'capital')::numeric; shcap := (select (h->>'contributed')::numeric from jsonb_array_elements(r->'holders') h where h->>'owner_id' = sh::text);
  n := n + pg_temp.ok(r->>'basis' = 'capital' and (r->>'issued')::int = 0 and jsonb_array_length(r->'transactions') = 0, 'LeoPrints shows capital, no invented shares');
  n := n + pg_temp.ok((select bool_and(round((h->>'pct')::numeric, 6) = x.pct and (h->>'contributed')::numeric = x.capital) and count(*) = jsonb_array_length(r->'holders')
    from public.business_ownership(lp) x join jsonb_array_elements(r->'holders') h on h->>'owner_id' = x.owner_id::text), 'LeoPrints % and capital equal the existing ownership figures');
  n := n + pg_temp.ok(r->'profile'->>'registered_name' is null and r->'profile'->>'nominal_value' is null and r->'profile'->>'registration_no' is null, 'unknown details are left empty');
  n := n + pg_temp.ok((public.share_register(ln)->'holders'->0->>'pct')::numeric = 1 and (public.share_register(ln)->>'capital')::numeric = 8025, 'LeoNet is wholly the CEO''s with 8,025');
  r := public.share_register(aq);
  n := n + pg_temp.ok(jsonb_array_length(r->'holders') = 0 and (r->>'capital')::numeric = 0, 'Ahema Aqua has no owner capital recorded');
  n := n + pg_temp.ok(public.share_register(lp)::text !~* 'loan', 'no loan figures');
  n := n + pg_temp.refused(format('select public.record_share_entry(%L,''issue'',null,%L,null,5,current_date,0,''cash'',null,null,null,gen_random_uuid())', lp, sh), 'No shares have been set up', 'issuing shares that do not exist');

  -- ---- capital, duplicates, edits, reversal, profile, verification ----
  d := public.record_capital_contribution(lp, sh, 100, current_date, 'cash', 'R-1', null, k);
  n := n + pg_temp.ok(d = public.record_capital_contribution(lp, sh, 100, current_date, 'cash', 'R-1', null, k), 'the same tap sent twice saves once');
  n := n + pg_temp.ok((select pct from public.business_ownership(lp) where owner_id = sh) = round((shcap + 100) / (cap + 100), 6), 'new capital changes the percentages');
  n := n + pg_temp.refused(format('select public.record_capital_contribution(%L,%L,100,current_date,''cash'',''r-1'',null,gen_random_uuid())', lp, sh), 'already recorded', 'duplicate contribution');
  n := n + pg_temp.refused(format('update public.owner_capital set amount = 1 where id = %L', d), 'cannot be changed', 'editing capital');
  perform public.reverse_owner_entry('owner_capital', d, 'test');
  n := n + pg_temp.ok((public.share_register(lp)->>'capital')::numeric = cap and exists (select 1 from jsonb_array_elements(public.share_register(lp)->'contributions') c where c->>'id' = d::text and c->>'status' = 'reversed'), 'a reversal restores capital and stays on record');
  n := n + pg_temp.refused(format('select public.verify_company_records(%L,''register'',''Capital book'',0)', lp), 'changed', 'verifying a register that changed');
  perform public.verify_company_records(lp, 'register', 'Capital book', (public.share_register(lp)->>'version')::int);
  n := n + pg_temp.ok((select bool_and(c->>'verified_ref' = 'Capital book') from jsonb_array_elements(public.share_register(lp)->'contributions') c where c->>'status' = 'active'), 'capital entries verified');
  perform public.save_company_profile(ln, '{"registered_name":"X"}', (public.share_register(ln)->'profile'->>'version')::int);
  n := n + pg_temp.ok(public.share_register(ln)->'profile'->>'registered_name' = 'X' and public.share_register(aq)->'profile'->>'registered_name' is null, 'a profile is saved for one business only');
  perform public.record_ceo_capital(aq, 50, current_date, 'cash', 'A-1', null, gen_random_uuid());
  n := n + pg_temp.ok((public.share_register(aq)->>'capital')::numeric = 50 and (select count(*) from public.business_owners where business_id = aq and is_ceo) = 1, 'the CEO''s first capital in Ahema Aqua');

  -- ---- who sees what ----
  reset role; perform pg_temp.become(u_sh); set local role authenticated;
  n := n + pg_temp.ok(not (public.share_register(lp)->>'can_manage')::boolean, 'the LeoPrints shareholder reads LeoPrints');
  n := n + pg_temp.refused(format('select public.share_register(%L)', ln), 'do not have access', 'LeoPrints shareholder on LeoNet');
  n := n + pg_temp.refused(format('select public.share_register(%L)', aq), 'do not have access', 'LeoPrints shareholder on Ahema Aqua');
  n := n + pg_temp.refused(format('select public.record_capital_contribution(%L,%L,5,current_date,''cash'',null,null,gen_random_uuid())', lp, sh), 'only the CEO', 'shareholder recording');
  n := n + pg_temp.refused(format('select public.start_share_register(%L,''[]'',null,current_date,null)', lp), 'CEO only', 'shareholder setting up shares');
  reset role; perform pg_temp.become(u_ben); set local role authenticated;
  n := n + pg_temp.ok((select string_agg(business_id::text, ',') from public.my_share_registers()) = pa::text, 'the PATH accountant sees PATH only');
  reset role; perform pg_temp.become(u_staff); set local role authenticated;
  n := n + pg_temp.ok((select count(*) from public.my_share_registers()) + (select count(*) from public.company_profiles) + (select count(*) from public.share_register_state) = 0, 'staff see none');
  reset role; perform pg_temp.become(ceo); set local role authenticated; perform public.set_share_admin(lp, u_staff, true);
  reset role; perform pg_temp.become(u_staff); set local role authenticated;
  n := n + pg_temp.ok((select string_agg(business_id::text, ',') from public.my_share_registers()) = lp::text, 'an administrator sees only the business given');
  perform public.record_capital_contribution(lp, sh, 7, current_date, 'cash', 'ADM', null, gen_random_uuid());
  n := n + pg_temp.refused(format('select public.record_capital_contribution(%L,(select id from public.business_owners limit 1),7,current_date,''cash'',null,null,gen_random_uuid())', pa), 'only the CEO', 'administrator on another business');
  n := n + pg_temp.refused(format('select public.start_share_register(%L,''[]'',null,current_date,null)', lp), 'CEO only', 'administrator setting up shares');
  reset role; n := n + pg_temp.ok(exists (select 1 from public.notifications where user_id = ceo and kind = 'share_register' and link = '/owner/share-register?b=' || lp), 'the CEO''s notice opens the right business');
  perform public.reverse_owner_entry('owner_capital', (select id from public.owner_capital where reference = 'ADM' and owner_id = sh), 'x') from (select pg_temp.become(ceo)) z;

  -- ---- setting up shares ----
  set local role authenticated;
  n := n + pg_temp.refused(format('select public.start_share_register(%L,%L,null,current_date,null)', lp, json_build_array(json_build_object('owner_id', st, 'shares', 10))), 'Missing', 'an owner left out');
  n := n + pg_temp.refused(format('select public.start_share_register(%L,%L,null,current_date,null)', lp, json_build_array(json_build_object('owner_id', st, 'shares', 1.5))), 'whole number', 'part of a share');
  n := n + pg_temp.refused(format('select public.start_share_register(%L,%L,null,current_date,null)', lp, json_build_array(json_build_object('owner_id', (select id from public.business_owners where business_id = pa limit 1), 'shares', 5))), 'does not belong', 'an owner of another business');
  perform public.start_share_register(lp, jsonb_build_array(jsonb_build_object('owner_id', st, 'shares', 750), jsonb_build_object('owner_id', sh, 'shares', 250)), 25, current_date, 'RES-1');
  r := public.share_register(lp); v1 := public.share_value(lp);
  n := n + pg_temp.ok(r->>'basis' = 'shares' and (r->>'issued')::int = 1000 and (r->>'capital')::numeric = cap and (select sum((h->>'paid_up')::numeric) from jsonb_array_elements(r->'holders') h) = cap, 'shares set up: 1,000 in issue, capital unchanged');
  n := n + pg_temp.ok((select sum(capital) from public.business_ownership(lp)) = cap and (select pct from public.business_ownership(lp) where owner_id = sh) = 0.25, 'ownership follows the shares');
  n := n + pg_temp.ok((v1->>'equity') = (v0->>'equity') and (v1->>'profit_shares') = (v0->>'profit_shares') and jsonb_array_length(v1->'history') = jsonb_array_length(v0->'history')
    and (v1->'history'->0->>'per_share') is not null, 'business value, profit shares and history kept');
  n := n + pg_temp.refused(format('select public.start_share_register(%L,''[]'',null,current_date,null)', lp), 'already set up', 'setting up twice');
  b := public.record_share_entry(lp, 'transfer', st, sh, null, 50, current_date, 0, 'cash', 'T', null, null, gen_random_uuid());
  n := n + pg_temp.ok(b = 'SH-0003' and (select pct from public.business_ownership(lp) where owner_id = sh) = 0.3 and (public.share_register(lp)->>'issued')::int = 1000, 'a transfer afterwards works as for PATH');
  n := n + pg_temp.refused(format('update public.business_owners set shares = 9 where id = %L', sh), 'share register', 'editing shares directly');
  perform public.start_share_register(aq, '[{"ceo":true,"shares":10}]', null, current_date, null);
  n := n + pg_temp.ok((public.share_register(aq)->>'issued')::int = 10 and (public.share_register(aq)->'holders'->0->>'is_ceo')::boolean, 'shares for a business with only the CEO');
  reset role; perform pg_temp.become(null);
  n := n + pg_temp.ok(public.share_value(pa) = path0, 'PATH figures did not move');
  raise exception 'ALL % CHECKS PASSED (rolled back)', n;
end $test$;
