-- Live value per share for every business (Dec 18 2026).
--
-- Basis: book value (net assets / shareholders' equity).
--   Equity          = capital put in by shareholders
--                   + net profit since the business started (income − operating expenses − depreciation, from pnl_statement)
--                   − dividends approved − profit shares taken by owners
--   Value per share = equity ÷ shares.
--   Shares          = shares in issue if the business has them (PATH Group: 210 shares at GH₵50);
--                     businesses owned by capital (LeoPrints) count every GH₵100 of capital put in as one share;
--                     a business wholly the CEO's with no capital recorded (Ahema Aqua, LeoNet Wifi) counts as 100 shares,
--                     so one share is 1% of the business.
-- Because profit goes into equity, the value per share rises with every profitable day and falls with a loss.
-- The month-end history uses the shares outstanding at the time (capital paid in by then ÷ the paid-in price per share).
--
-- Safe to run more than once. Adds functions only; changes no data.

create or replace function public.share_value(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_basis text; v_iss numeric; v_name text; v_owners int;
  v_capital numeric; v_net numeric; v_div numeric; v_ps numeric; v_equity numeric;
  v_shares numeric; v_par numeric; v_first date; v_hist jsonb; v_holders jsonb;
begin
  if not (public.is_owner() or auth.uid() is null or p_business in (select public.shareholder_business_ids())) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  select b.ownership_basis, b.shares_in_issue, b.name into v_basis, v_iss, v_name from public.businesses b where b.id = p_business;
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
             'per_share', case when v_par is not null and e.cap > 0 then round((e.cap + e.cum_net - e.dist) * v_par / e.cap, 2)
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

-- CEO: every business in one call.
create or replace function public.share_values()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'CEO only' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(public.share_value(b.id) order by b.sort_order, b.name), '[]'::jsonb) from public.businesses b);
end $$;

revoke all on function public.share_value(uuid) from public, anon;
revoke all on function public.share_values() from public, anon;
grant execute on function public.share_value(uuid) to authenticated, service_role;
grant execute on function public.share_values() to authenticated;
