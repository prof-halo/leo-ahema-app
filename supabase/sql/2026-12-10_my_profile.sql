-- My profile: every user (staff, CEO, shareholder) can update their own personal details.
-- Pay, role, position, department and active status stay CEO-only (not touched here).
alter table public.profiles
  add column if not exists email text,
  add column if not exists index_number text,
  add column if not exists ghana_card text,
  add column if not exists date_of_birth date,
  add column if not exists address text,
  add column if not exists emergency_name text,
  add column if not exists emergency_phone text,
  add column if not exists profile_updated_at timestamptz;

alter table public.business_owners
  add column if not exists email text,
  add column if not exists index_number text,
  add column if not exists ghana_card text,
  add column if not exists date_of_birth date,
  add column if not exists address text,
  add column if not exists emergency_name text,
  add column if not exists emergency_phone text,
  add column if not exists photo_updated_at timestamptz,
  add column if not exists profile_updated_at timestamptz;

create or replace function public.update_my_profile(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(btrim(p->>'full_name'), '');
  v_phone text := nullif(btrim(p->>'phone'), '');
  v_email text := nullif(lower(btrim(p->>'email')), '');
  v_index text := nullif(btrim(p->>'index_number'), '');
  v_card text := nullif(upper(btrim(p->>'ghana_card')), '');
  v_dob date := nullif(p->>'date_of_birth', '')::date;
  v_addr text := nullif(btrim(p->>'address'), '');
  v_en text := nullif(btrim(p->>'emergency_name'), '');
  v_ep text := nullif(btrim(p->>'emergency_phone'), '');
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if v_name is null or length(v_name) > 120 then raise exception 'Please enter your full name (up to 120 letters).'; end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9 ]{9,16}$' then raise exception 'Phone number should be digits only, e.g. 0241234567.'; end if;
  if v_ep is not null and v_ep !~ '^\+?[0-9 ]{9,16}$' then raise exception 'Emergency phone should be digits only, e.g. 0241234567.'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right.'; end if;
  if v_dob is not null and (v_dob > current_date - 365 * 14 or v_dob < date '1920-01-01') then raise exception 'Please check the date of birth.'; end if;
  if length(coalesce(v_index, '')) > 40 or length(coalesce(v_card, '')) > 30 or length(coalesce(v_addr, '')) > 300 or length(coalesce(v_en, '')) > 120 then
    raise exception 'One of the entries is too long.'; end if;

  if exists (select 1 from profiles where id = auth.uid() and active) then
    update profiles set full_name = v_name, phone = v_phone, email = v_email, index_number = v_index, ghana_card = v_card,
      date_of_birth = v_dob, address = v_addr, emergency_name = v_en, emergency_phone = v_ep, profile_updated_at = now(), updated_at = now()
    where id = auth.uid();
    -- keep the CEO's owner row (LeoPrints shareholders list) in step
    update business_owners set full_name = v_name, phone = v_phone, email = v_email where user_id = auth.uid() and is_ceo;
  elsif exists (select 1 from business_owners where user_id = auth.uid() and active) then
    update business_owners set full_name = v_name, phone = v_phone, email = v_email, index_number = v_index, ghana_card = v_card,
      date_of_birth = v_dob, address = v_addr, emergency_name = v_en, emergency_phone = v_ep, profile_updated_at = now()
    where user_id = auth.uid();
  else
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end $$;
revoke all on function public.update_my_profile(jsonb) from public, anon;
grant execute on function public.update_my_profile(jsonb) to authenticated;

-- Photo: shareholders can now upload one too.
create or replace function public.set_my_photo(p_clear boolean default false)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare t timestamptz := case when p_clear then null else now() end;
begin
  if auth.uid() is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if public.is_active_user() then
    update public.profiles set photo_updated_at = t where id = auth.uid();
  elsif exists (select 1 from business_owners where user_id = auth.uid() and active) then
    update public.business_owners set photo_updated_at = t where user_id = auth.uid();
  else
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return t;
end $$;

drop policy if exists staff_photo_insert on storage.objects;
create policy staff_photo_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-photos' and (storage.foldername(name))[1] = auth.uid()::text and (public.is_active_user() or public.is_shareholder()));
