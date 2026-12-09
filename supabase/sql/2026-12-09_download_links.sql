-- Private bucket for one-off download links (used when a phone app can't save a file itself).
-- Each signed-in user can only write/read/delete files in their own folder: downloads/<user id>/...
insert into storage.buckets (id, name, public, file_size_limit)
values ('downloads', 'downloads', false, 20971520)
on conflict (id) do nothing;

drop policy if exists "downloads own insert" on storage.objects;
drop policy if exists "downloads own select" on storage.objects;
drop policy if exists "downloads own delete" on storage.objects;
create policy "downloads own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'downloads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "downloads own select" on storage.objects for select to authenticated
  using (bucket_id = 'downloads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "downloads own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'downloads' and (storage.foldername(name))[1] = auth.uid()::text);
