-- LeoPrints project work (thesis/project writing): contracts, customer payments, and staff commission (30% of the amount charged).
-- Commission is EARNED only when the project is fully paid, completed and verified (same rule as the workbook's Gala sheet).
create table if not exists public.project_contracts (
  id uuid primary key default gen_random_uuid(),
  project_code text not null unique,
  date_agreed date not null,
  student_name text not null,
  index_number text,
  topic text,
  nature text,
  amount_charged numeric(12,2) not null check (amount_charged > 0),
  employee_id uuid references public.profiles(id),
  commission_percent numeric(5,2) not null default 30,
  completion_date date,
  verification_date date,
  note text,
  created_at timestamptz not null default now()
);
create table if not exists public.project_payments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project_contracts(id) on delete restrict,
  paid_on date not null,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text,
  note text,
  transaction_id uuid references public.transactions(id),
  created_at timestamptz not null default now()
);
create table if not exists public.commission_payments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  project_id uuid references public.project_contracts(id),
  paid_on date not null,
  amount numeric(12,2) not null check (amount <> 0),
  payment_method text,
  note text,
  transaction_id uuid references public.transactions(id),
  created_at timestamptz not null default now()
);
alter table public.project_contracts enable row level security;
alter table public.project_payments enable row level security;
alter table public.commission_payments enable row level security;
drop policy if exists pc_read on public.project_contracts;
create policy pc_read on public.project_contracts for select to authenticated using (public.is_owner() or employee_id = auth.uid());
drop policy if exists pc_owner on public.project_contracts;
create policy pc_owner on public.project_contracts for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists pp_read on public.project_payments;
create policy pp_read on public.project_payments for select to authenticated
  using (public.is_owner() or exists (select 1 from public.project_contracts c where c.id = project_id and c.employee_id = auth.uid()));
drop policy if exists cp_read on public.commission_payments;
create policy cp_read on public.commission_payments for select to authenticated using (public.is_owner() or employee_id = auth.uid());
grant select, insert, update on public.project_contracts to authenticated;
grant select on public.project_payments, public.commission_payments to authenticated;

-- One row per project with the money worked out (runs with the viewer's rights, so staff see only their own).
create or replace view public.project_status with (security_invoker = true) as
select c.*, p.full_name as employee_name, p.employee_code,
       coalesce(pay.total, 0) as paid,
       greatest(c.amount_charged - coalesce(pay.total, 0), 0) as remaining,
       round(c.amount_charged * c.commission_percent / 100, 2) as commission_pool,
       (coalesce(pay.total, 0) >= c.amount_charged and c.completion_date is not null and c.verification_date is not null) as commission_earned_flag,
       case when coalesce(pay.total, 0) >= c.amount_charged then 'Fully paid' when coalesce(pay.total, 0) > 0 then 'Part paid' else 'Not paid' end as payment_status,
       coalesce(cp.total, 0) as commission_paid
from public.project_contracts c
left join public.profiles p on p.id = c.employee_id
left join (select project_id, sum(amount) total from public.project_payments group by 1) pay on pay.project_id = c.id
left join (select project_id, sum(amount) total from public.commission_payments where project_id is not null group by 1) cp on cp.project_id = c.id;
grant select on public.project_status to authenticated;

-- CEO records a customer payment; optionally also as LeoPrints "Project Writing" income.
create or replace function public.record_project_payment(p_project uuid, p_amount numeric, p_paid_on date, p_method_id uuid, p_note text default null, p_as_income boolean default true)
returns public.project_payments language plpgsql security definer set search_path = public as $$
declare c public.project_contracts; m public.payment_methods; b public.businesses; cat public.categories; t public.transactions; r public.project_payments; me public.profiles;
begin
  if not public.is_owner() then raise exception 'Only the CEO can record project payments' using errcode = '42501'; end if;
  select * into c from public.project_contracts where id = p_project;
  if c.id is null then raise exception 'Project not found' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above zero' using errcode = '22023'; end if;
  select * into m from public.payment_methods where id = p_method_id;
  select * into me from public.profiles where id = auth.uid();
  if p_as_income then
    select * into b from public.businesses where name = 'LeoPrints';
    select * into cat from public.categories where name = 'Project Writing' and type = 'Income';
    insert into public.transactions(reference, client_key, employee_id, employee_code, employee_name, business_id, business_name, type, category_id, category_name,
      description, payment_method_id, payment_method_name, amount, txn_date, device_recorded_at, status, flags, customer_name)
    values ('TXN-' || to_char(now() at time zone 'Africa/Accra', 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'), gen_random_uuid(),
      me.id, me.employee_code, me.full_name, b.id, b.name, 'Income', cat.id, cat.name,
      left(format('Project payment: %s (%s)%s', c.student_name, c.project_code, coalesce(' - ' || nullif(trim(p_note), ''), '')), 200),
      m.id, m.name, round(p_amount, 2), coalesce(p_paid_on, (now() at time zone 'Africa/Accra')::date), now(), 'submitted', '{}', c.student_name)
    returning * into t;
  end if;
  insert into public.project_payments(project_id, paid_on, amount, payment_method, note, transaction_id)
  values (c.id, coalesce(p_paid_on, (now() at time zone 'Africa/Accra')::date), round(p_amount, 2), m.name, nullif(trim(p_note), ''), t.id) returning * into r;
  if c.employee_id is not null then
    perform public.notify(c.employee_id, 'project', 'Project payment received',
      format('%s paid GH₵%s for project %s.', c.student_name, to_char(p_amount, 'FM999,999,990.00'), c.project_code), '/projects');
  end if;
  return r;
end $$;

-- CEO pays an employee commission; recorded as a LeoPrints "Employee Bonus (30% Project Share)" expense.
create or replace function public.pay_commission(p_employee uuid, p_amount numeric, p_paid_on date, p_method_id uuid, p_project uuid default null, p_note text default null)
returns public.commission_payments language plpgsql security definer set search_path = public as $$
declare e public.profiles; m public.payment_methods; b public.businesses; cat public.categories; t public.transactions; r public.commission_payments; me public.profiles; c public.project_contracts;
begin
  if not public.is_owner() then raise exception 'Only the CEO can pay commission' using errcode = '42501'; end if;
  select * into e from public.profiles where id = p_employee;
  if e.id is null then raise exception 'Employee not found' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above zero' using errcode = '22023'; end if;
  select * into m from public.payment_methods where id = p_method_id;
  if m.id is null then raise exception 'Choose how it was paid' using errcode = '22023'; end if;
  select * into me from public.profiles where id = auth.uid();
  select * into c from public.project_contracts where id = p_project;
  select * into b from public.businesses where name = 'LeoPrints';
  select * into cat from public.categories where name = 'Employee Bonus (30% Project Share)' and type = 'Expense';
  insert into public.transactions(reference, client_key, employee_id, employee_code, employee_name, business_id, business_name, type, category_id, category_name,
    description, payment_method_id, payment_method_name, amount, txn_date, device_recorded_at, status, flags)
  values ('TXN-' || to_char(now() at time zone 'Africa/Accra', 'YYMMDD') || '-' || lpad(nextval('public.txn_ref_seq')::text, 5, '0'), gen_random_uuid(),
    me.id, me.employee_code, me.full_name, b.id, b.name, 'Expense', cat.id, cat.name,
    left(format('Project commission to %s%s%s', e.full_name, coalesce(' for ' || c.project_code, ''), coalesce(' - ' || nullif(trim(p_note), ''), '')), 200),
    m.id, m.name, round(p_amount, 2), coalesce(p_paid_on, (now() at time zone 'Africa/Accra')::date), now(), 'submitted', '{}')
  returning * into t;
  insert into public.commission_payments(employee_id, project_id, paid_on, amount, payment_method, note, transaction_id)
  values (e.id, c.id, coalesce(p_paid_on, (now() at time zone 'Africa/Accra')::date), round(p_amount, 2), m.name, nullif(trim(p_note), ''), t.id) returning * into r;
  perform public.notify(e.id, 'commission', 'Commission paid',
    format('You were paid GH₵%s project commission%s by %s.', to_char(p_amount, 'FM999,999,990.00'), coalesce(' for ' || c.project_code, ''), m.name), '/projects');
  return r;
end $$;
revoke all on function public.record_project_payment(uuid, numeric, date, uuid, text, boolean) from public, anon;
revoke all on function public.pay_commission(uuid, numeric, date, uuid, uuid, text) from public, anon;
grant execute on function public.record_project_payment(uuid, numeric, date, uuid, text, boolean) to authenticated;
grant execute on function public.pay_commission(uuid, numeric, date, uuid, uuid, text) to authenticated;

-- Import the three contracts and their payments from the workbook's Gala sheet (9 Dec 2026). Safe to run twice.
insert into public.project_contracts(project_code, date_agreed, student_name, index_number, topic, amount_charged, employee_id, note)
select v.code, v.d::date, v.student, v.idx, v.topic, 1600, (select id from public.profiles where employee_code = v.emp), 'Imported from the Entries workbook (Gala sheet)'
from (values
  ('PRJ-RE1234', '2026-11-18', 'Awudu', 'Re1234', 'Knowledge, Attitudes and Practices Regarding the Prevention and Control of Hypertension Among Adults in the Bongo District, Upper East Region, Ghana', 'LP002'),
  ('PRJ-1234555', '2026-12-02', 'John Agana', '1234555', 'Assessment of Nurses'' Knowledge on Surgical Site Infections Prevention and Management at St. Lucas Hospital, Wiaga, Builsa North Municipality, Upper East Region, Ghana', 'LP003'),
  ('PRJ-123456', '2026-12-06', 'Boniface', '123456', 'Assessment of Knowledge and Self-Management Practices of Diabetes Mellitus Among Adult Patients Attending the Upper East Regional Hospital, Bolgatanga, Ghana', 'LP003')
) v(code, d, student, idx, topic, emp)
on conflict (project_code) do nothing;

-- CEO chose (9 Dec) to count the two payments missing from the app as LeoPrints income. They stay out of the
-- Excel Records sheet (sync skipped), because the workbook already holds them on its Gala sheet.
insert into public.transactions(reference, client_key, business_id, business_name, type, category_id, category_name, description,
  payment_method_id, payment_method_name, amount, txn_date, device_recorded_at, status, flags, source, sync_status, review_note, customer_name)
select v.ref, md5('project-import|' || v.ref)::uuid, b.id, b.name, 'Income', cat.id, cat.name, v.descr, m.id, m.name, v.amt, v.d::date,
  (v.d || 'T12:00:00Z')::timestamptz, 'submitted', '{}', 'workbook_import', 'skip', v.review, v.student
from (values
  ('WB-PRJ-261202-1', '2026-12-02', 500, 'Project payment: John Agana (PRJ-1234555) - First payment', 'Mobile Money', 'Imported from the Entries workbook (Gala sheet). Payment method was not recorded there, so Mobile Money was assumed.', 'John Agana'),
  ('WB-PRJ-261206-1', '2026-12-06', 800, 'Project payment: Boniface (PRJ-123456) - First payment', 'Cash', 'Imported from the Entries workbook (Gala sheet).', 'Boniface')
) v(ref, d, amt, descr, method, review, student)
cross join (select id, name from public.businesses where name = 'LeoPrints') b
cross join (select id, name from public.categories where name = 'Project Writing' and type = 'Income') cat
join public.payment_methods m on m.name = v.method
where not exists (select 1 from public.transactions t where t.reference = v.ref);

insert into public.project_payments(project_id, paid_on, amount, payment_method, note, transaction_id)
select c.id, v.d::date, v.amt, v.method, v.note, (select id from public.transactions where reference = v.ref)
from (values
  ('PRJ-RE1234', '2026-11-18', 400, 'Mobile Money', 'Part payment', 'WB-261118-0126'),
  ('PRJ-1234555', '2026-12-02', 500, 'Mobile Money', 'First payment', 'WB-PRJ-261202-1'),
  ('PRJ-123456', '2026-12-06', 800, 'Cash', 'First payment', 'WB-PRJ-261206-1')
) v(code, d, amt, method, note, ref)
join public.project_contracts c on c.project_code = v.code
where not exists (select 1 from public.project_payments p where p.project_id = c.id and p.paid_on = v.d::date and p.amount = v.amt);
notify pgrst, 'reload schema';
