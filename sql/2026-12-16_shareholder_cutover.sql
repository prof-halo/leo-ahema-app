-- Shareholder privacy cutover. Run RIGHT AFTER the new app version is live (the old app read
-- other shareholders' rows directly; the new one gets names and % from business_ownership()).
-- After this a shareholder can read only their OWN shareholder row (never another shareholder's
-- phone, Ghana Card, date of birth, address or email), only their own capital and drawings,
-- and transactions only where the CEO has not switched "Transactions" off for them.
begin;

drop policy if exists bo_sh_read on public.business_owners;
create policy bo_sh_read on public.business_owners for select to authenticated
  using (user_id = auth.uid() and business_id in (select public.shareholder_business_ids()));

drop policy if exists oc_sh_read on public.owner_capital;
create policy oc_sh_read on public.owner_capital for select to authenticated
  using (exists (select 1 from public.business_owners o where o.id = owner_capital.owner_id and o.user_id = auth.uid()
                 and o.business_id in (select public.shareholder_business_ids())));

drop policy if exists od_sh_read on public.owner_drawings;
create policy od_sh_read on public.owner_drawings for select to authenticated
  using (exists (select 1 from public.business_owners o where o.id = owner_drawings.owner_id and o.user_id = auth.uid()
                 and o.business_id in (select public.shareholder_business_ids())));

drop policy if exists txn_shareholder_read on public.transactions;
create policy txn_shareholder_read on public.transactions for select to authenticated
  using (business_id in (select public.shareholder_business_ids()) and public.sh_perm(business_id, 'transactions'));

commit;
