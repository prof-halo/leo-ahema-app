-- Import PATH Group Limited's books ('PATH Group LTD.xlsm'): shareholders (shares), capital, capital equipment,
-- the short-term loan from Stanley, and every income and operating-expense entry. Safe to re-run.
-- Run AFTER 2026-12-16_path_group_and_shareholders.sql.
-- Totals check (books): income 10,872.00; operating expenses 15,349.80; capital equipment 16,960.00; trading result -4,477.80.
-- Not imported: the 'Opening / other adj.' 1,500 on the Income sheet (meaning unclear) and two GH₵0 light-bill rows.

-- Shareholders (from the Shareholders register: 210 shares at GH₵50).
do $$
declare b uuid := (select id from public.businesses where name = 'PATH Group Limited');
        ceo uuid := (select id from public.profiles where role = 'owner' order by created_at limit 1);
begin
  perform set_config('app.change_reason', 'Opening register imported from PATH Group LTD books', true);
  perform set_config('app.effective_date', '2025-11-30', true);
  insert into public.business_owners (business_id, full_name, is_ceo, user_id, shares, shareholder_role, invested_on, active, status, notes)
  select b, v.n, v.c, case when v.c then ceo end, v.s, case when v.c then 'director' else 'ordinary' end, '2025-11-30', true, 'active', 'From PATH Group LTD books'
  from (values ('Stanley Appiah Essuman', true, 59), ('Edmund Nartey', false, 40), ('Benjamin Asante-Amoah', false, 40), ('Ahafia Yoni', false, 40), ('Emmanuel Obeng Akotua', false, 31)) v(n, c, s)
  where not exists (select 1 from public.business_owners o where o.business_id = b and o.full_name = v.n);
end $$;

-- Capital (Contribution Log). Opening capital is dated 30 Nov 2025, the date the equipment it paid for was bought.
insert into public.owner_capital (owner_id, contributed_on, amount, form, details, kind, reference)
select o.id, v.d::date, v.a, 'cash', v.note, v.k, v.ref
from (values ('Stanley Appiah Essuman','2025-11-30',2950,'Opening capital','share_capital','PTH-CAP-1'),
             ('Edmund Nartey','2025-11-30',2000,'Opening capital','share_capital','PTH-CAP-2'),
             ('Benjamin Asante-Amoah','2025-11-30',2000,'Opening capital','share_capital','PTH-CAP-3'),
             ('Ahafia Yoni','2025-11-30',2000,'Opening capital','share_capital','PTH-CAP-4'),
             ('Emmanuel Obeng Akotua','2025-11-30',1500,'Opening capital','share_capital','PTH-CAP-5'),
             ('Emmanuel Obeng Akotua','2026-08-26',50,'Another investment','additional_capital','PTH-CAP-6')) v(n, d, a, note, k, ref)
join public.business_owners o on o.full_name = v.n join public.businesses b on b.id = o.business_id and b.name = 'PATH Group Limited'
where not exists (select 1 from public.owner_capital c where c.reference = v.ref);

-- Capital equipment (not expenses; depreciated over 3 years like LeoPrints equipment).
insert into public.capital_items (business_id, acquired_on, name, kind, cost, depreciate, life_months, source, note)
select b.id, v.d::date, v.n, 'equipment', v.a, true, 36, 'purchase', v.note
from (values
  ('2025-11-30', 'Equipment purchase (funded by shareholder capital)', 10450.0, 'Imported from PATH Group LTD books'),
  ('2026-09-28', 'Expansion equipment purchase: Ruijie (GH₵3,850), POE switch (GH₵380), two sets of poles (GH₵2,020), transportation (GH₵200) and transaction charges (GH₵60)', 6510.0, 'Imported from PATH Group LTD books')
) v(d, n, a, note)
join public.businesses b on b.name = 'PATH Group Limited'
where not exists (select 1 from public.capital_items c where c.business_id = b.id and c.name = v.n and c.acquired_on = v.d::date);

-- Short-term loan from Stanley (PATH owes him): one creditor entry per borrowing; the GH₵1,075 repayment of 30 Oct 2026
-- is applied to the earliest borrowing.
insert into public.debts (direction, business_id, party, description, amount, paid, start_date, status, owner_id, loan_kind, note)
select 'we_owe', b.id, 'Stanley Appiah Essuman', v.descr, v.a, 0, v.d::date, 'open', o.id, 'shareholder_loan', v.ref
from (values
  ('PTH-LOAN-1', '2026-07-31', 2416.0, 'Short-term loan from Stanley: Subscription paid personally by Stanley, per his records; funded by loan'),
  ('PTH-LOAN-2', '2026-09-28', 6308.5, 'Short-term loan from Stanley: Short-term loan from the managing partner (Stanley), used to purchase expansion items: Ruijie GH₵3,850, POE switch GH₵380, two sets of poles GH₵2,020, transportation GH₵200 and transaction charges GH₵60 (total GH₵6,510)'),
  ('PTH-LOAN-3', '2026-09-28', 770.0, 'Short-term loan from Stanley: loan to pay sept subscription'),
  ('PTH-LOAN-4', '2026-10-02', 999.7, 'Short-term loan from Stanley: loan for the buying of materials for the poles'),
  ('PTH-LOAN-5', '2026-10-02', 2020.0, 'Short-term loan from Stanley: money for welding poles')
) v(ref, d, a, descr)
join public.businesses b on b.name = 'PATH Group Limited'
join public.business_owners o on o.business_id = b.id and o.is_ceo
where not exists (select 1 from public.debts x where x.note = v.ref);

insert into public.debt_payments (debt_id, amount, paid_on, note)
select x.id, 1075.0, '2026-10-30', 'Repayment from PATH Group LTD books (PTH-LOAN-REPAY-2026-10-30)'
from public.debts x where x.note = 'PTH-LOAN-1'
  and not exists (select 1 from public.debt_payments p where p.note like '%PTH-LOAN-REPAY-2026-10-30%');
update public.debts x set paid = (select coalesce(sum(amount), 0) from public.debt_payments p where p.debt_id = x.id) where x.note = 'PTH-LOAN-1';

-- Income and operating expenses.
insert into public.transactions (reference, client_key, business_id, business_name, type, category_id, category_name, description, amount, txn_date, source, sync_status, review_note)
select v.ref, md5('books-path|'||v.ref)::uuid, b.id, b.name, (case v.t when 'I' then 'Income' else 'Expense' end)::txn_type, c.id, c.name, v.d, v.a, v.dt::date, 'workbook_import', 'skip', 'Imported from PATH Group LTD workbook'
from (values
('PTH-251212-0001','I','Hotspot Bundles – Weekly','Ernestina · [Books type: Weekly]',30.0,'2025-12-12'),
('PTH-251216-0001','I','Hotspot Bundles – Monthly','Kareem · [Books type: Monthly]',100.0,'2025-12-16'),
('PTH-251216-0002','I','Hotspot Bundles – Weekly','Sabina · [Books type: Weekly]',60.0,'2025-12-16'),
('PTH-251216-0003','I','Hotspot Bundles – Weekly','Woman in the shop (Mary) · [Books type: Weekly]',30.0,'2025-12-16'),
('PTH-251216-0004','I','Hotspot Bundles – Weekly','Patience · [Books type: Weekly]',30.0,'2025-12-16'),
('PTH-251216-0005','I','Hotspot Bundles – Daily','guy behind my house · [Books type: Daily]',15.0,'2025-12-16'),
('PTH-251216-0006','I','Hotspot Bundles – Weekly','Joseph · [Books type: Weekly]',60.0,'2025-12-16'),
('PTH-251216-0007','I','Hotspot Bundles – Monthly','Mary · [Books type: Monthly]',100.0,'2025-12-16'),
('PTH-251220-0001','I','Hotspot Bundles – Daily','RBS boys · [Books type: Daily]',15.0,'2025-12-20'),
('PTH-251225-0001','I','Hotspot Bundles – Weekly','Sabina · [Books type: Weekly]',30.0,'2025-12-25'),
('PTH-251225-0002','I','Hotspot Bundles – Daily','Old lady in front of the house · [Books type: Daily]',5.0,'2025-12-25'),
('PTH-251227-0001','I','Hotspot Bundles – Daily','RBS boys · [Books type: Daily]',15.0,'2025-12-27'),
('PTH-251228-0001','I','Hotspot Bundles – Weekly','Welder · [Books type: Weekly]',30.0,'2025-12-28'),
('PTH-251228-0002','I','Hotspot Bundles – Daily','RBS boys · [Books type: Daily]',2.0,'2025-12-28'),
('PTH-251231-0001','I','Hotspot Bundles – Daily','RBS boys · [Books type: Daily]',2.0,'2025-12-31'),
('PTH-251231-0002','I','Hotspot Bundles – Weekly','Sabina · [Books type: Weekly]',30.0,'2025-12-31'),
('PTH-251231-0003','I','Hotspot Bundles – Monthly','Mustapha · [Books type: Monthly]',100.0,'2025-12-31'),
('PTH-260101-0001','I','Hotspot Bundles – Daily','Nigeria guy in front · [Books type: Daily]',10.0,'2026-01-01'),
('PTH-260102-0001','I','Hotspot Bundles – Weekly','Joseph · [Books type: Weekly]',60.0,'2026-01-02'),
('PTH-260103-0001','I','Hotspot Bundles – Hourly','RBS boys · [Books type: Hourly]',2.0,'2026-01-03'),
('PTH-260104-0001','I','Hotspot Bundles – Hourly','tiktok lady · [Books type: Hourly]',2.0,'2026-01-04'),
('PTH-260105-0001','I','Hotspot Bundles – Weekly','Mary · [Books type: Weekly]',30.0,'2026-01-05'),
('PTH-260107-0001','I','Hotspot Bundles – Daily','RBS boys · [Books type: Daily]',5.0,'2026-01-07'),
('PTH-260111-0001','I','Hotspot Bundles – Daily','Sabina · [Books type: Daily]',15.0,'2026-01-11'),
('PTH-260111-0002','I','Hotspot Bundles – Weekly','Ernestina · [Books type: Weekly]',60.0,'2026-01-11'),
('PTH-260112-0001','I','Hotspot Bundles – Monthly','Kareem · [Books type: Monthly]',100.0,'2026-01-12'),
('PTH-260112-0002','I','Hotspot Bundles – Monthly','Mary · [Books type: Monthly]',100.0,'2026-01-12'),
('PTH-260114-0001','I','Hotspot Bundles – Hourly','new boy · [Books type: Hourly]',2.0,'2026-01-14'),
('PTH-260116-0001','I','Hotspot Bundles – Hourly','new boy · [Books type: Hourly]',2.0,'2026-01-16'),
('PTH-260117-0001','I','Hotspot Bundles – Weekly','Fan milk seller · [Books type: Weekly]',30.0,'2026-01-17'),
('PTH-260118-0001','I','Hotspot Bundles – Daily','some guy · [Books type: Daily]',5.0,'2026-01-18'),
('PTH-260118-0002','I','Hotspot Bundles – Hourly','small boys · [Books type: Hourly]',2.0,'2026-01-18'),
('PTH-260119-0001','I','Hotspot Bundles – Daily','small boys · [Books type: Daily]',10.0,'2026-01-19'),
('PTH-260119-0002','I','Hotspot Bundles – Hourly','small boys · [Books type: Hourly]',2.0,'2026-01-19'),
('PTH-260121-0001','I','Hotspot Bundles – Daily','the boys · [Books type: Daily]',15.0,'2026-01-21'),
('PTH-260123-0001','I','Hotspot Bundles – Daily','drunk guy · [Books type: Daily]',10.0,'2026-01-23'),
('PTH-260130-0001','I','Hotspot Bundles – Monthly','Welder · [Books type: Monthly]',100.0,'2026-01-30'),
('PTH-260130-0002','I','Hotspot Bundles – Weekly','Fan milk seller · [Books type: Weekly]',30.0,'2026-01-30'),
('PTH-260130-0003','I','Hotspot Bundles – Hourly','small boys · [Books type: Hourly]',2.0,'2026-01-30'),
('PTH-260203-0001','I','Hotspot Bundles – Hourly','Smlal boys · [Books type: Hourly]',6.0,'2026-02-03'),
('PTH-260207-0001','I','Hotspot Bundles – Weekly','Joseph · [Books type: Weekly]',60.0,'2026-02-07'),
('PTH-260207-0002','I','Hotspot Bundles – Weekly','Ernestina · [Books type: Weekly]',60.0,'2026-02-07'),
('PTH-260208-0001','I','Hotspot Bundles – Daily','small boys · [Books type: Daily]',5.0,'2026-02-08'),
('PTH-260215-0001','I','Hotspot Bundles – Monthly','Dr Kareem · [Books type: Monthly]',100.0,'2026-02-15'),
('PTH-260218-0001','I','Hotspot Bundles – Daily','small boys · [Books type: Daily]',5.0,'2026-02-18'),
('PTH-260219-0001','I','Hotspot Bundles – Monthly','Prof Campion · [Books type: Monthly]',100.0,'2026-02-19'),
('PTH-260220-0001','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',5.0,'2026-02-20'),
('PTH-260220-0002','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',20.0,'2026-02-20'),
('PTH-260221-0001','I','Hotspot Bundles – Weekly','Ernestina · [Books type: Weekly]',60.0,'2026-02-21'),
('PTH-260222-0001','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',5.0,'2026-02-22'),
('PTH-260223-0001','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',5.0,'2026-02-23'),
('PTH-260303-0001','I','Hotspot Bundles – Weekly','others · [Books type: Weekly]',30.0,'2026-03-03'),
('PTH-260307-0001','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',25.0,'2026-03-07'),
('PTH-260309-0001','I','Hotspot Bundles – Monthly','Joseph · [Books type: Monthly]',100.0,'2026-03-09'),
('PTH-260310-0001','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',10.0,'2026-03-10'),
('PTH-260310-0002','I','Hotspot Bundles – Daily','boys · [Books type: Daily]',10.0,'2026-03-10'),
('PTH-260311-0001','I','Hotspot Bundles – Hourly','others · [Books type: Hourly]',10.0,'2026-03-11'),
('PTH-260313-0001','I','Hotspot Bundles – Hourly','others · [Books type: Hourly]',10.0,'2026-03-13'),
('PTH-260315-0001','I','Hotspot Bundles – Daily','others · [Books type: Daily]',5.0,'2026-03-15'),
('PTH-260315-0002','I','Hotspot Bundles – Hourly','others · [Books type: Hourly]',4.0,'2026-03-15'),
('PTH-260319-0001','I','Hotspot Bundles – Hourly','others · [Books type: Hourly]',6.0,'2026-03-19'),
('PTH-260325-0001','I','Hotspot Bundles – Daily','others · [Books type: Daily]',30.0,'2026-03-25'),
('PTH-260326-0001','I','Hotspot Bundles – Daily','others · [Books type: Daily]',18.0,'2026-03-26'),
('PTH-260425-0001','I','Hotspot Bundles – Daily','others · [Books type: Daily]',302.0,'2026-04-25'),
('PTH-260501-0001','I','Hotspot Bundles – Daily','Sales · [Books type: Daily]',52.0,'2026-05-01'),
('PTH-260630-0001','I','Hotspot Bundles – Daily','june · [Books type: Daily]',568.0,'2026-06-30'),
('PTH-260711-0001','I','Hotspot Bundles – Daily','Sales · [Books type: Daily]',162.0,'2026-07-11'),
('PTH-260718-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',310.0,'2026-07-18'),
('PTH-260719-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',68.0,'2026-07-19'),
('PTH-260720-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',48.0,'2026-07-20'),
('PTH-260721-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',130.0,'2026-07-21'),
('PTH-260722-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',119.0,'2026-07-22'),
('PTH-260724-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',83.0,'2026-07-24'),
('PTH-260724-0002','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',60.0,'2026-07-24'),
('PTH-260728-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',43.0,'2026-07-28'),
('PTH-260801-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',18.0,'2026-08-01'),
('PTH-260802-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',86.0,'2026-08-02'),
('PTH-260803-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',117.5,'2026-08-03'),
('PTH-260804-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',42.0,'2026-08-04'),
('PTH-260805-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',16.0,'2026-08-05'),
('PTH-260806-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',21.0,'2026-08-06'),
('PTH-260813-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',28.0,'2026-08-13'),
('PTH-260813-0002','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',67.0,'2026-08-13'),
('PTH-260814-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',41.0,'2026-08-14'),
('PTH-260815-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',85.0,'2026-08-15'),
('PTH-260818-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',51.0,'2026-08-18'),
('PTH-260819-0001','I','Hotspot Bundles – Hourly','sales made; sales for today; sales · [Books type: Hourly]',5.0,'2026-08-19'),
('PTH-260819-0002','I','Hotspot Bundles – Daily','Sales for the day; sales · [Books type: Daily]',10.0,'2026-08-19'),
('PTH-260826-0001','I','Hotspot Bundles – Daily','Sales · [Books type: Daily]',300.0,'2026-08-26'),
('PTH-260830-0001','I','Hotspot Bundles – Daily','Sales · [Books type: Daily]',260.0,'2026-08-30'),
('PTH-260830-0002','I','Hotspot Bundles – Monthly','Sales · [Books type: Monthly]',130.0,'2026-08-30'),
('PTH-260831-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',189.0,'2026-08-31'),
('PTH-260930-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',2001.0,'2026-09-30'),
('PTH-261030-0001','I','Hotspot Sales (mixed)','sales for the mointh · [Books type: not given]',1865.0,'2026-10-30'),
('PTH-261126-0001','I','Hotspot Bundles – Daily','sales · [Books type: Daily]',1489.5,'2026-11-26'),
('PTH-261129-0001','I','Hotspot Bundles – Daily','Sales · [Books type: Daily]',168.0,'2026-11-29'),
('PTH-251206-0001','E','Internet Service Provider','December Subscription Subscription · [Books category: Subscription]',770.0,'2025-12-06'),
('PTH-260101-0002','E','Internet Service Provider','January Subscription · [Books category: Subscription]',770.0,'2026-01-01'),
('PTH-260202-0001','E','Internet Service Provider','February Subscription · [Books category: Subscription]',770.0,'2026-02-02'),
('PTH-260301-0001','E','Internet Service Provider','March Subscription · [Books category: Subscription]',770.0,'2026-03-01'),
('PTH-260301-0002','E','Electricity','April and march light bill · [Books category: Electricity]',60.0,'2026-03-01'),
('PTH-260401-0001','E','Internet Service Provider','April Subscription · [Books category: Subscription]',770.0,'2026-04-01'),
('PTH-260504-0001','E','Internet Service Provider','may subscribtion · [Books category: Subscription]',770.0,'2026-05-04'),
('PTH-260630-0002','E','Internet Service Provider','june subscription · [Books category: Subscription]',770.0,'2026-06-30'),
('PTH-260630-0003','E','Electricity','May and june light bill · [Books category: Electricity]',68.0,'2026-06-30'),
('PTH-260711-0002','E','Internet Service Provider','july subscription · [Books category: Subscription]',770.0,'2026-07-11'),
('PTH-260724-0003','E','Voucher Printing','printing of vouchers · [Books category: Vouchers]',10.0,'2026-07-24'),
('PTH-260731-0001','E','Internet Service Provider','July subscription (paid personally by Stanley, per his records; funded by loan) · [Books category: Subscription]',2416.0,'2026-07-31'),
('PTH-260803-0002','E','Electricity','july light bill · [Books category: Electricity]',10.0,'2026-08-03'),
('PTH-260814-0002','E','Voucher Printing','printing of vouchers · [Books category: Vouchers]',26.0,'2026-08-14'),
('PTH-260814-0003','E','Other Expense','Tranking pipe · [Books category: Other]',20.0,'2026-08-14'),
('PTH-260830-0003','E','Electricity','August bill · [Books category: Electricity]',10.0,'2026-08-30'),
('PTH-260830-0004','E','Internet Service Provider','Subscription · [Books category: Subscription]',770.0,'2026-08-30'),
('PTH-260831-0002','E','Voucher Printing','Printing of Vouchers · [Books category: Vouchers]',10.0,'2026-08-31'),
('PTH-260901-0001','E','SMS & Billing Platform','text message subscription · [Books category: Subscription]',30.0,'2026-09-01'),
('PTH-260905-0001','E','SMS & Billing Platform','Bill platform subscription · [Books category: Subscription]',60.0,'2026-09-05'),
('PTH-260928-0001','E','Voucher Printing','Printing of vouchers · [Books category: Vouchers]',30.0,'2026-09-28'),
('PTH-260928-0002','E','Internet Service Provider','September Subscription · [Books category: Subscription]',770.0,'2026-09-28'),
('PTH-260930-0002','E','Electricity','Light bill · [Books category: Electricity]',10.0,'2026-09-30'),
('PTH-260930-0003','E','SMS & Billing Platform','subscription of sms · [Books category: Subscription]',300.0,'2026-09-30'),
('PTH-261002-0001','E','Other Expense','Purchase of Metals for welding · [Books category: Other]',2999.7,'2026-10-02'),
('PTH-261028-0001','E','Internet Service Provider','Subscription · [Books category: Subscription]',770.1,'2026-10-28'),
('PTH-261030-0002','E','Electricity','light bill · [Books category: Electricity]',20.0,'2026-10-30'),
('PTH-261202-0001','E','Internet Service Provider','December subscription · [Books category: Subscription]',770.0,'2026-12-02'),
('PTH-261202-0002','E','Electricity','Light bill for november · [Books category: Electricity]',30.0,'2026-12-02')
) as v(ref, t, cat, d, a, dt)
join public.businesses b on b.name = 'PATH Group Limited'
join public.categories c on c.name = v.cat and c.brand_group = 'path' and c.type::text = (case v.t when 'I' then 'Income' else 'Expense' end)
on conflict (client_key) do nothing;

