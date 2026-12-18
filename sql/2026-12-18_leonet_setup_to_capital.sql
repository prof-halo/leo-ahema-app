-- LeoNet Wifi set-up cost moved to capital (CEO decision 18 Dec 2026, same treatment as LeoPrints equipment).
-- Applied live 18 Dec 2026. Safe to run again (each step skips itself if already done).
begin;
update transactions set status='voided', flags = array_append(coalesce(flags,'{}'),'moved_to_capital'), reviewed_at=now(),
  review_note = review_note || ' | Moved to capital (equipment) - CEO decision 18 Dec 2026'
 where id='6af7eda9-d355-4683-bde6-12f3952ceaee' and status<>'voided';   -- WB-261026-0024, GH₵8,025
insert into capital_items (business_id, acquired_on, name, kind, cost, depreciate, life_months, source, note, source_txn_id)
 select '0849ec90-6af3-4680-9582-ee7444f8012c','2026-10-26','Pole, access point and Starlink kit (set-up)','equipment',8025,true,36,'purchase','Moved from expenses WB-261026-0024 (CEO decision 18 Dec 2026)','6af7eda9-d355-4683-bde6-12f3952ceaee'
 where not exists (select 1 from capital_items where source_txn_id='6af7eda9-d355-4683-bde6-12f3952ceaee');
-- The CEO as LeoNet's owner, with the set-up money as capital (so LeoNet is valued like LeoPrints: GH₵100 of capital = 1 share).
insert into business_owners (business_id, full_name, is_ceo, user_id, active, status, shareholder_role, email, phone, email_statements, can_view_documents, can_view_transactions)
 select '0849ec90-6af3-4680-9582-ee7444f8012c', full_name, true, user_id, true, 'active', 'director', email, phone, email_statements, true, true
 from business_owners where id='390e2a9d-846f-468e-bf21-f768767b5d62'
 and not exists (select 1 from business_owners where business_id='0849ec90-6af3-4680-9582-ee7444f8012c' and is_ceo);
insert into owner_capital (owner_id, contributed_on, amount, form, kind, details)
 select o.id, '2026-10-26', 8025, 'cash', 'share_capital', 'Paid for LeoNet set-up: pole, access point and Starlink (WB-261026-0024)'
 from business_owners o where o.business_id='0849ec90-6af3-4680-9582-ee7444f8012c' and o.is_ceo
 and not exists (select 1 from owner_capital c where c.owner_id=o.id);
commit;
