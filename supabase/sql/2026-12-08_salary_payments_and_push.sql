-- 1) Salary payments: an owner "Salaries & Wages" expense linked to an employee + month.
-- 2) Phone/browser push notifications for every in-app notification.

-- ---------- 1. Salary payments ----------
create table if not exists public.salary_payments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  month date not null check (extract(day from month) = 1),
  amount numeric(12,2) not null check (amount > 0),
  transaction_id uuid unique references public.transactions(id),
  reference text,
  payment_method text,
  business_name text,
  note text,
  voided boolean not null default false,
  paid_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists salary_payments_emp_month on public.salary_payments(employee_id, month);
alter table public.salary_payments enable row level security;
drop policy if exists salary_payments_owner on public.salary_payments;
create policy salary_payments_owner on public.salary_payments for select using (public.is_owner());
drop policy if exists salary_payments_self on public.salary_payments;
create policy salary_payments_self on public.salary_payments for select using (employee_id = auth.uid());
revoke all on public.salary_payments from anon, authenticated;
grant select on public.salary_payments to authenticated;   -- writes only through record_salary_payment / triggers
drop trigger if exists trg_audit_salary_payments on public.salary_payments;
create trigger trg_audit_salary_payments after insert or update or delete on public.salary_payments
  for each row execute function public.audit_trigger();

create or replace function public.record_salary_payment(
  p_client_key uuid, p_employee_id uuid, p_month date, p_business_id uuid,
  p_payment_method_id uuid, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.profiles; m date; cat uuid; t public.transactions; sp public.salary_payments; pm text;
begin
  if not public.is_owner() then raise exception 'Only the owner can record salary payments' using errcode = '42501'; end if;
  select * into e from public.profiles where id = p_employee_id and role = 'employee';
  if e.id is null then raise exception 'Choose the employee who was paid.'; end if;
  if p_month is null then raise exception 'Choose the month this salary is for.'; end if;
  m := date_trunc('month', p_month)::date;
  select id into cat from public.categories where name = 'Salaries & Wages' and type = 'Expense' and active limit 1;
  if cat is null then raise exception 'Add an active "Salaries & Wages" expense category first.'; end if;

  t := public.submit_transaction(p_client_key, p_business_id, 'Expense'::public.txn_type, cat,
         'Salary ' || to_char(m, 'FMMonth YYYY') || ' - ' || e.full_name || ' (' || e.employee_code || ')'
           || coalesce(' - ' || nullif(trim(p_note), ''), ''),
         p_payment_method_id, p_amount, now(), null, null, null);

  select * into sp from public.salary_payments where transaction_id = t.id;
  if sp.id is not null then  -- same form submitted twice: nothing new
    return jsonb_build_object('payment_id', sp.id, 'reference', t.reference, 'duplicate', true);
  end if;

  insert into public.salary_payments(employee_id, month, amount, transaction_id, reference, payment_method, business_name, note, paid_at)
  values (e.id, m, t.amount, t.id, t.reference, t.payment_method_name, t.business_name, nullif(trim(p_note), ''), now())
  returning * into sp;

  insert into public.notifications(user_id, kind, title, body, link)
  values (e.id, 'salary_paid', 'Salary paid: ' || to_char(m, 'FMMonth YYYY'),
          'GH₵' || to_char(t.amount, 'FM999,999,990.00') || ' has been paid to you (' || coalesce(t.payment_method_name, '') || '). Reference ' || t.reference || '.',
          '/my-pay');
  return jsonb_build_object('payment_id', sp.id, 'reference', t.reference, 'duplicate', false);
end $$;
revoke all on function public.record_salary_payment(uuid, uuid, date, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.record_salary_payment(uuid, uuid, date, uuid, uuid, numeric, text) to authenticated;

-- Keep a payment in step with its expense: corrected amount, or voided expense = payment no longer counts.
create or replace function public.sync_salary_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.salary_payments set amount = new.amount, voided = (new.status = 'voided')
  where transaction_id = new.id and (amount <> new.amount or voided <> (new.status = 'voided'));
  return new;
end $$;
drop trigger if exists trg_txn_salary_sync on public.transactions;
create trigger trg_txn_salary_sync after update of amount, status on public.transactions
  for each row execute function public.sync_salary_payment();

-- ---------- 2. Push notifications ----------
create extension if not exists pg_net with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.push_config (key text primary key, value text not null);
insert into private.push_config(key, value) values ('dispatch_secret', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_self_read on public.push_subscriptions;
create policy push_self_read on public.push_subscriptions for select using (user_id = auth.uid());
revoke all on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Bad push endpoint'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;   -- a shared phone moves to whoever signed in last
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300));
end $$;
create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.remove_push_subscription(text) to authenticated;

-- Used only by the push-dispatch Edge Function (service role).
create or replace function public.push_config_get(p_key text) returns text
language sql security definer set search_path = public as $$ select value from private.push_config where key = p_key $$;
create or replace function public.push_config_set(p_key text, p_value text) returns void
language sql security definer set search_path = public as $$
  insert into private.push_config(key, value) values (p_key, p_value) on conflict (key) do nothing $$;
revoke all on function public.push_config_get(text) from public, anon, authenticated;
revoke all on function public.push_config_set(text, text) from public, anon, authenticated;
grant execute on function public.push_config_get(text) to service_role;
grant execute on function public.push_config_set(text, text) to service_role;

-- Every new notification for someone with a registered phone/browser is pushed.
create or replace function private.notify_push() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  if not exists (select 1 from public.push_subscriptions where user_id = new.user_id) then return new; end if;
  select value into s from private.push_config where key = 'dispatch_secret';
  perform net.http_post(
    url := 'https://zpkavnrffeolryyuasmd.supabase.co/functions/v1/push-dispatch',
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', s));
  return new;
exception when others then
  return new;  -- a push problem must never block the notification itself
end $$;
drop trigger if exists trg_notifications_push on public.notifications;
create trigger trg_notifications_push after insert on public.notifications
  for each row execute function private.notify_push();
