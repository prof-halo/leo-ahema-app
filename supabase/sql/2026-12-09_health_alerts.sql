-- Business health alerts: every morning, warn the CEO when a business's sales drop well below normal,
-- or an expense category jumps well above normal. Each alert is sent at most once a week.
create table if not exists public.health_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_key text not null, raised_on date not null default (now() at time zone 'Africa/Accra')::date,
  business_name text, kind text not null, title text not null, body text not null,
  created_at timestamptz not null default now()
);
create index if not exists health_alerts_key on public.health_alerts(alert_key, raised_on);
alter table public.health_alerts enable row level security;
drop policy if exists health_alerts_owner on public.health_alerts;
create policy health_alerts_owner on public.health_alerts for select to authenticated using (public.is_owner());
grant select on public.health_alerts to authenticated;

create or replace function public.check_business_health() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_end date := v_today - 1;            -- last full day
  v_start date := v_today - 7;          -- last 7 full days
  b record; c record; v_last numeric; v_avg numeric; v_key text; v_title text; v_body text; v_n int := 0;
begin
  -- Sales drop: last 7 days vs the average week of the 4 weeks before.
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

  -- Expense spike: a category's last 7 days vs its average week over the 8 weeks before.
  -- Salaries, rent and staff bonuses are paid in monthly lumps, so they are left out.
  for c in
    select t.business_id, t.business_name, t.category_name,
           sum(t.amount) filter (where t.txn_date between v_start and v_end) as last7,
           coalesce(sum(t.amount) filter (where t.txn_date between v_start - 56 and v_start - 1), 0) / 8 as avgw
    from public.transactions t
    where t.type = 'Expense' and t.status <> 'voided' and t.txn_date between v_start - 56 and v_end
      and t.category_name not in ('Salaries & Wages', 'Rent', 'Employee Bonus (30% Project Share)')
    group by 1, 2, 3
  loop
    if coalesce(c.last7, 0) >= 200 and c.last7 > greatest(c.avgw * 2, c.avgw + 150) then
      v_key := 'expense_spike:' || c.business_id || ':' || c.category_name;
      if not exists (select 1 from public.health_alerts where alert_key = v_key and raised_on > v_today - 7) then
        v_title := c.category_name || ' spending is up at ' || c.business_name;
        v_body := format('%s spent GH₵%s on %s in the last 7 days, against a usual GH₵%s a week (average of the 8 weeks before).',
          c.business_name, to_char(c.last7, 'FM999,999,990.00'), c.category_name, to_char(c.avgw, 'FM999,999,990.00'));
        insert into public.health_alerts(alert_key, business_name, kind, title, body) values (v_key, c.business_name, 'expense_spike', v_title, v_body);
        perform public.notify_owners('health_alert', v_title, v_body, '/owner/transactions');
        v_n := v_n + 1;
      end if;
    end if;
  end loop;
  return v_n;
end $$;
revoke all on function public.check_business_health() from public, anon, authenticated;

select cron.unschedule('business-health') where exists (select 1 from cron.job where jobname = 'business-health');
select cron.schedule('business-health', '0 6 * * *', 'select public.check_business_health()');
