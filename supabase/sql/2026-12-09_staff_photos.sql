-- Passport-size staff photos: private bucket "staff-photos", one file per person at <user id>/passport.jpg.
-- Each employee can upload/replace/read only their own; the CEO can read all. Max 2 MB, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-photos', 'staff-photos', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists staff_photo_read on storage.objects;
create policy staff_photo_read on storage.objects for select to authenticated
  using (bucket_id = 'staff-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));
drop policy if exists staff_photo_insert on storage.objects;
create policy staff_photo_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-photos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active_user());
drop policy if exists staff_photo_update on storage.objects;
create policy staff_photo_update on storage.objects for update to authenticated
  using (bucket_id = 'staff-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'staff-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists staff_photo_delete on storage.objects;
create policy staff_photo_delete on storage.objects for delete to authenticated
  using (bucket_id = 'staff-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Remember when the photo was last changed (also busts image caches).
alter table public.profiles add column if not exists photo_updated_at timestamptz;
create or replace function public.set_my_photo(p_clear boolean default false)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare t timestamptz := case when p_clear then null else now() end;
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.profiles set photo_updated_at = t where id = auth.uid();
  return t;
end $$;
revoke all on function public.set_my_photo(boolean) from public, anon;
grant execute on function public.set_my_photo(boolean) to authenticated;
