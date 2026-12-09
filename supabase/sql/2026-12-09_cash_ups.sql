-- Daily cash-up: at closing, staff count the cash and Mobile Money taken today for a shop.
-- The server works out what the recorded transactions say should be there and flags any gap.
-- Staff never see the expected figure before they submit (blind count), and cannot change a submitted cash-up.

create table if not exists public.cash_ups (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  business_name text not null,
  cashup_date date not null,
  counted_cash numeric(12,2) not null check (counted_cash >= 0),
  counted_momo numeric(12,2) not null check (counted_momo >= 0),
  expected_cash numeric(12,2) not null,
  expected_momo numeric(12,2) not null,
  difference numeric(12,2) not null,            -- counted minus expected (cash + MoMo); negative = short
  status text not null check (status in ('balanced', 'short', 'over')),
  note text,
  submitted_by uuid not null references public.profiles(id) default auth.uid(),
  submitted_by_name text,
  submitted_at timestamptz not null default now(),
  owner_note text,
  reviewed_at timestamptz,
  unique (business_id, cashup_date)
);
alter table public.cash_ups enable row level security;
drop policy if exists cash_ups_owner on public.cash_ups;
create policy cash_ups_owner on public.cash_ups for select using (public.is_owner());
drop policy if exists cash_ups_self on public.cash_ups;
create policy cash_ups_self on public.cash_ups for select using (submitted_by = auth.uid());
revoke all on public.cash_ups from anon, authenticated;
grant select on public.cash_ups to authenticated;   -- writes only through the functions below
drop trigger if exists trg_audit_cash_ups on public.cash_ups;
create trigger trg_audit_cash_ups after insert or update or delete on public.cash_ups
  for each row execute function public.audit_trigger();

-- What the books say for one shop and day: income minus expenses, by payment method (voided entries left out).
create or replace function public.cash_up_expected(p_business_id uuid, p_date date)
returns table(cash numeric, momo numeric) language sql stable security definer set search_path = public as $$
  select
    coalesce(sum(case when payment_method_name = 'Cash' then (case when type = 'Income' then amount else -amount end) end), 0),
    coalesce(sum(case when payment_method_name = 'Mobile Money' then (case when type = 'Income' then amount else -amount end) end), 0)
  from public.transactions
  where business_id = p_business_id and txn_date = p_date and status <> 'voided';
$$;
revoke all on function public.cash_up_expected(uuid, date) from public, anon, authenticated;

create or replace function public.submit_cash_up(p_business_id uuid, p_date date, p_cash numeric, p_momo numeric, p_note text default null)
returns public.cash_ups language plpgsql security definer set search_path = public as $$
declare me public.profiles; b public.businesses; e record; c public.cash_ups; diff numeric; st text;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into b from public.businesses where id = p_business_id and active;
  if b.id is null then raise exception 'Choose the shop you are cashing up.'; end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Accra')::date then raise exception 'The date cannot be in the future.'; end if;
  if me.role <> 'owner' and p_date < (now() at time zone 'Africa/Accra')::date - 1 then
    raise exception 'Staff can only cash up today or yesterday. Ask the CEO for older days.';
  end if;
  if coalesce(p_cash, -1) < 0 or coalesce(p_momo, -1) < 0 then raise exception 'Enter the cash and Mobile Money you counted (0 if none).'; end if;
  if exists (select 1 from public.cash_ups where business_id = b.id and cashup_date = p_date) then
    raise exception '% has already been cashed up for this day. Ask the CEO if it needs to be redone.', b.name;
  end if;
  select * into e from public.cash_up_expected(b.id, p_date);
  diff := round((p_cash + p_momo) - (e.cash + e.momo), 2);
  st := case when abs(diff) < 1 then 'balanced' when diff < 0 then 'short' else 'over' end;
  insert into public.cash_ups(business_id, business_name, cashup_date, counted_cash, counted_momo, expected_cash, expected_momo, difference, status, note, submitted_by, submitted_by_name)
  values (b.id, b.name, p_date, round(p_cash, 2), round(p_momo, 2), e.cash, e.momo, diff, st, nullif(trim(p_note), ''), me.id, me.full_name)
  returning * into c;
  perform public.notify_owners('cash_up', case st when 'balanced' then 'Cash-up balanced: ' when 'short' then 'Cash-up SHORT: ' else 'Cash-up over: ' end || b.name,
    format('%s cashed up %s for %s. Counted GH₵%s, books say GH₵%s%s.', me.full_name, b.name, to_char(p_date, 'DD Mon'),
      to_char(p_cash + p_momo, 'FM999,999,990.00'), to_char(e.cash + e.momo, 'FM999,999,990.00'),
      case when st = 'balanced' then '' else format(' (%s GH₵%s)', st, to_char(abs(diff), 'FM999,999,990.00')) end), '/owner/cash-ups');
  return c;
end $$;
revoke all on function public.submit_cash_up(uuid, date, numeric, numeric, text) from public, anon;
grant execute on function public.submit_cash_up(uuid, date, numeric, numeric, text) to authenticated;

-- CEO: add a note to a cash-up, or remove it so the shop can count again.
create or replace function public.review_cash_up(p_id uuid, p_note text, p_reopen boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare c public.cash_ups;
begin
  if not public.is_owner() then raise exception 'Only the CEO can review cash-ups' using errcode = '42501'; end if;
  select * into c from public.cash_ups where id = p_id;
  if c.id is null then raise exception 'Cash-up not found.'; end if;
  if p_reopen then
    delete from public.cash_ups where id = p_id;
    perform public.notify(c.submitted_by, 'cash_up', 'Please cash up again',
      format('The CEO asked for %s on %s to be counted again.%s', c.business_name, to_char(c.cashup_date, 'DD Mon'), coalesce(' Note: ' || nullif(trim(p_note), ''), '')), '/cash-up');
  else
    update public.cash_ups set owner_note = nullif(trim(p_note), ''), reviewed_at = now() where id = p_id;
  end if;
end $$;
revoke all on function public.review_cash_up(uuid, text, boolean) from public, anon;
grant execute on function public.review_cash_up(uuid, text, boolean) to authenticated;
