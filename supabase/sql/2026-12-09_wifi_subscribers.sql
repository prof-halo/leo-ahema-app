-- LeoNet Wifi subscribers: who pays monthly, until when they are paid, payments that also record income, and daily reminders.

create table if not exists public.wifi_subscribers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  location text,
  plan text,
  monthly_fee numeric(12,2) not null check (monthly_fee >= 0),
  start_date date not null default (now() at time zone 'Africa/Accra')::date,
  paid_until date,                 -- service is paid up to and including this day
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);
create table if not exists public.wifi_payments (
  id uuid primary key default gen_random_uuid(),
  subscriber_id uuid not null references public.wifi_subscribers(id),
  months int not null check (months between 1 and 24),
  amount numeric(12,2) not null check (amount > 0),
  period_from date not null,
  period_to date not null,
  transaction_id uuid unique references public.transactions(id),
  reference text,
  received_by uuid references public.profiles(id) default auth.uid(),
  received_by_name text,
  created_at timestamptz not null default now()
);
alter table public.wifi_subscribers enable row level security;
alter table public.wifi_payments enable row level security;
drop policy if exists wifi_subs_read on public.wifi_subscribers;
create policy wifi_subs_read on public.wifi_subscribers for select using (auth.uid() is not null);
drop policy if exists wifi_subs_owner on public.wifi_subscribers;
create policy wifi_subs_owner on public.wifi_subscribers for all using (public.is_owner()) with check (public.is_owner());
drop policy if exists wifi_pay_read on public.wifi_payments;
create policy wifi_pay_read on public.wifi_payments for select using (public.is_owner() or received_by = auth.uid());
revoke all on public.wifi_subscribers, public.wifi_payments from anon, authenticated;
grant select on public.wifi_subscribers, public.wifi_payments to authenticated;
grant insert, update on public.wifi_subscribers to authenticated;   -- RLS: CEO only
drop trigger if exists trg_audit_wifi_subs on public.wifi_subscribers;
create trigger trg_audit_wifi_subs after insert or update or delete on public.wifi_subscribers for each row execute function public.audit_trigger();
drop trigger if exists trg_audit_wifi_pay on public.wifi_payments;
create trigger trg_audit_wifi_pay after insert or update or delete on public.wifi_payments for each row execute function public.audit_trigger();

-- Take a subscription payment: records LeoNet Wifi income (Wifi Subscriptions) and extends paid_until.
create or replace function public.record_wifi_payment(p_client_key uuid, p_subscriber_id uuid, p_months int, p_payment_method_id uuid, p_amount numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me public.profiles; s public.wifi_subscribers; b uuid; cat uuid; t public.transactions; f date; tto date; amt numeric; wp public.wifi_payments;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.wifi_subscribers where id = p_subscriber_id and active for update;
  if s.id is null then raise exception 'Choose the subscriber.'; end if;
  if coalesce(p_months, 0) < 1 or p_months > 24 then raise exception 'Choose 1 to 24 months.'; end if;
  select id into b from public.businesses where name = 'LeoNet Wifi';
  select id into cat from public.categories where name = 'Wifi Subscriptions' and type = 'Income' and active limit 1;
  if b is null or cat is null then raise exception 'The LeoNet Wifi business or the "Wifi Subscriptions" category is missing.'; end if;
  amt := coalesce(nullif(p_amount, 0), s.monthly_fee * p_months);
  if amt <= 0 then raise exception 'Enter the amount paid.'; end if;
  -- New period starts the day after paid_until, or today if they had lapsed.
  f := greatest(coalesce(s.paid_until + 1, s.start_date), (now() at time zone 'Africa/Accra')::date);
  if s.paid_until is not null and s.paid_until >= (now() at time zone 'Africa/Accra')::date then f := s.paid_until + 1; end if;
  tto := (f + make_interval(months => p_months))::date - 1;
  t := public.submit_transaction(p_client_key, b, 'Income'::public.txn_type, cat,
         format('Wifi %s month%s: %s (%s to %s)', p_months, case when p_months > 1 then 's' else '' end, s.name, to_char(f, 'DD Mon YYYY'), to_char(tto, 'DD Mon YYYY')),
         p_payment_method_id, amt, now(), null, null, null);
  select * into wp from public.wifi_payments where transaction_id = t.id;
  if wp.id is not null then return jsonb_build_object('reference', t.reference, 'paid_until', s.paid_until, 'duplicate', true); end if;
  insert into public.wifi_payments(subscriber_id, months, amount, period_from, period_to, transaction_id, reference, received_by, received_by_name)
  values (s.id, p_months, amt, f, tto, t.id, t.reference, me.id, me.full_name) returning * into wp;
  update public.wifi_subscribers set paid_until = tto where id = s.id;
  return jsonb_build_object('reference', t.reference, 'paid_until', tto, 'amount', amt);
end $$;
revoke all on function public.record_wifi_payment(uuid, uuid, int, uuid, numeric) from public, anon;
grant execute on function public.record_wifi_payment(uuid, uuid, int, uuid, numeric) to authenticated;

-- 8 am daily: one reminder to the CEO listing subscribers due in the next 3 days and those already unpaid.
create or replace function public.wifi_daily_reminders()
returns int language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Africa/Accra')::date; due text; late text; n int;
begin
  select string_agg(name || ' (' || to_char(paid_until, 'DD Mon') || ')', ', ' order by paid_until), count(*) into due
    from public.wifi_subscribers where active and paid_until between today and today + 3;
  select string_agg(name || ' (since ' || to_char(coalesce(paid_until + 1, start_date), 'DD Mon') || ')', ', ' order by paid_until nulls first) into late
    from public.wifi_subscribers where active and coalesce(paid_until, start_date - 1) < today;
  if due is null and late is null then return 0; end if;
  perform public.notify_owners('wifi_due', 'LeoNet Wifi payments due',
    concat_ws(' ', case when late is not null then 'Unpaid: ' || late || '.' end, case when due is not null then 'Due within 3 days: ' || due || '.' end), '/owner/wifi');
  return 1;
end $$;
revoke all on function public.wifi_daily_reminders() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'wifi-reminders';
select cron.schedule('wifi-reminders', '0 8 * * *', 'select public.wifi_daily_reminders()');
