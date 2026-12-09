-- 1) Two-step sign-in for the CEO, enforced in the database:
--    once the CEO has a verified authenticator, CEO rights need a session that passed the code step (aal2).
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.active)
     and (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
          or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'));
$$;

-- 2) Health alerts, tuned: monthly bills (electricity, internet, Starlink) are paid once a month,
--    so expense spikes compare the last 30 days with the average month of the 3 months before.
create or replace function public.check_business_health() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_end date := v_today - 1;
  v_start date := v_today - 7;
  v_m0 date := v_today - 30;
  b record; c record; v_last numeric; v_avg numeric; v_key text; v_title text; v_body text; v_n int := 0;
begin
  for b in select id, name from public.businesses where active loop
    select coalesce(sum(amount), 0) into v_last from public.transactions
      where business_id = b.id and type = 'Income' and status <> 'voided' and txn_date between v_start and v_end;
    select coalesce(sum(amount), 0) / 4 into v_avg from public.transactions
      where business_id = b.id and type = 'Income' and status <> 'voided' and txn_date between v_start - 28 and v_start - 1;
    if v_avg >= 100 and v_last < v_avg * 0.6 then
      v_key := 'sales_drop:' || b.id;
      if not exists (select 1 from public.health_alerts where alert_key = v_key and raised_on > v_today - 7) then
        v_title := b.name || ' sales are down';
        v_body := format('%s took GH₵%s in the last 7 days, %s%% below its usual GH₵%s a week (average of the 4 weeks before).',
          b.name, to_char(v_last, 'FM999,999,990.00'), round((1 - v_last / v_avg) * 100), to_char(v_avg, 'FM999,999,990.00'));
        insert into public.health_alerts(alert_key, business_name, kind, title, body) values (v_key, b.name, 'sales_drop', v_title, v_body);
        perform public.notify_owners('health_alert', v_title, v_body, '/owner');
        v_n := v_n + 1;
      end if;
    end if;
  end loop;

  for c in
    select t.business_id, t.business_name, t.category_name,
           sum(t.amount) filter (where t.txn_date between v_m0 and v_end) as last30,
           coalesce(sum(t.amount) filter (where t.txn_date between v_m0 - 90 and v_m0 - 1), 0) / 3 as avgm,
           count(*) filter (where t.txn_date between v_m0 - 90 and v_m0 - 1) as hist
    from public.transactions t
    where t.type = 'Expense' and t.status <> 'voided' and t.txn_date between v_m0 - 90 and v_end
      and t.category_name not in ('Salaries & Wages', 'Employee Bonus (30% Project Share)')
    group by 1, 2, 3
  loop
    -- Needs some history, a real amount, and well above normal: at least 1.5 times and GH₵200 more than an average month.
    if c.hist > 0 and coalesce(c.last30, 0) >= 300 and c.last30 > greatest(c.avgm * 1.5, c.avgm + 200) then
      v_key := 'expense_spike:' || c.business_id || ':' || c.category_name;
      if not exists (select 1 from public.health_alerts where alert_key = v_key and raised_on > v_today - 30) then
        v_title := c.category_name || ' spending is up at ' || c.business_name;
        v_body := format('%s spent GH₵%s on %s in the last 30 days, against a usual GH₵%s a month (average of the 3 months before).',
          c.business_name, to_char(c.last30, 'FM999,999,990.00'), c.category_name, to_char(c.avgm, 'FM999,999,990.00'));
        insert into public.health_alerts(alert_key, business_name, kind, title, body) values (v_key, c.business_name, 'expense_spike', v_title, v_body);
        perform public.notify_owners('health_alert', v_title, v_body, '/owner/transactions');
        v_n := v_n + 1;
      end if;
    end if;
  end loop;
  return v_n;
end $$;
revoke all on function public.check_business_health() from public, anon, authenticated;
