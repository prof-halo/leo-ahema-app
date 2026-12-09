-- Automatic clock-in when a staff phone (Android app) joins the shop Wi-Fi "LeoNet Connect".
-- Owner choice (9 Dec 2026): Wi-Fi name AND a GPS check at the shop, because a Wi-Fi name alone is easy to fake.
-- The phone holds a long random device token (only its sha256 is stored here), issued while the employee is signed in.

insert into public.app_settings(key, value) values ('work_wifi_ssid', '"LeoNet Connect"') on conflict (key) do nothing;

create table if not exists public.wifi_clockin_devices (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique,
  device_label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
alter table public.wifi_clockin_devices enable row level security;
drop policy if exists wcd_read on public.wifi_clockin_devices;
create policy wcd_read on public.wifi_clockin_devices for select to authenticated using (public.is_owner() or employee_id = auth.uid());
revoke all on public.wifi_clockin_devices from anon;
grant select (id, employee_id, device_label, created_at, last_used_at, revoked_at) on public.wifi_clockin_devices to authenticated;

-- Signed-in employee turns on automatic clock-in for this phone. One phone per employee: older tokens are revoked.
create or replace function public.issue_wifi_clockin_token(p_device_label text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare me public.profiles; tok text;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or not me.active or me.role <> 'employee' then raise exception 'Only active staff can use automatic clock-in' using errcode = '42501'; end if;
  update public.wifi_clockin_devices set revoked_at = now() where employee_id = me.id and revoked_at is null;
  tok := encode(gen_random_bytes(32), 'hex');
  insert into public.wifi_clockin_devices(employee_id, token_hash, device_label) values (me.id, encode(digest(tok, 'sha256'), 'hex'), left(p_device_label, 80));
  return jsonb_build_object('token', tok, 'ssid', coalesce((select value #>> '{}' from public.app_settings where key = 'work_wifi_ssid'), 'LeoNet Connect'));
end $$;
revoke all on function public.issue_wifi_clockin_token(text) from public, anon;
grant execute on function public.issue_wifi_clockin_token(text) to authenticated;

-- Turn it off (from the app while signed in, or from the phone with its token, e.g. at sign-out).
create or replace function public.revoke_wifi_clockin(p_token text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_token is not null then
    update public.wifi_clockin_devices set revoked_at = now() where token_hash = encode(digest(p_token, 'sha256'), 'hex') and revoked_at is null;
  elsif auth.uid() is not null then
    update public.wifi_clockin_devices set revoked_at = now() where employee_id = auth.uid() and revoked_at is null;
  end if;
end $$;
revoke all on function public.revoke_wifi_clockin(text) from public;
grant execute on function public.revoke_wifi_clockin(text) to anon, authenticated;

-- Called by the phone (app may be closed) when it joins the work Wi-Fi. Never raises for business reasons:
-- returns {status: ...} so the phone does not retry pointlessly.
create or replace function public.wifi_clock_in(p_token text, p_client_key uuid, p_ssid text, p_device_at timestamptz,
  p_lat double precision, p_lng double precision, p_accuracy_m double precision)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare dev public.wifi_clockin_devices; me public.profiles; b public.businesses; s public.attendance_sessions;
  want text; got text; d double precision; v_dev timestamptz; t time; wend time; v_flags text[] := array['auto_wifi']; tok text;
begin
  select * into dev from public.wifi_clockin_devices where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex') and revoked_at is null;
  if dev.id is null then return jsonb_build_object('status', 'invalid_token'); end if;
  select * into me from public.profiles where id = dev.employee_id;
  if me.id is null or not me.active then return jsonb_build_object('status', 'inactive'); end if;
  update public.wifi_clockin_devices set last_used_at = now() where id = dev.id;

  select * into s from public.attendance_sessions where client_key = p_client_key;
  if s.id is not null then return jsonb_build_object('status', 'duplicate', 'session_id', s.id); end if;

  want := lower(trim(coalesce((select value #>> '{}' from public.app_settings where key = 'work_wifi_ssid'), 'LeoNet Connect')));
  got := lower(trim(both '"' from trim(coalesce(p_ssid, ''))));
  if got <> want then return jsonb_build_object('status', 'wrong_network'); end if;

  if exists (select 1 from public.attendance_sessions where employee_id = me.id and status = 'open') then
    return jsonb_build_object('status', 'already_clocked_in');
  end if;

  v_dev := least(coalesce(p_device_at, now()), now());
  if now() - v_dev > interval '15 minutes' then return jsonb_build_object('status', 'too_old'); end if;
  t := (v_dev at time zone 'Africa/Accra')::time;
  wend := coalesce((select value #>> '{}' from public.app_settings where key = 'work_end'), '18:00')::time;
  if t < time '05:00' or t >= wend then return jsonb_build_object('status', 'outside_hours'); end if;

  if p_lat is null or p_lng is null then return jsonb_build_object('status', 'no_location'); end if;
  if coalesce(p_accuracy_m, 9999) > 150 then return jsonb_build_object('status', 'low_accuracy', 'accuracy_m', p_accuracy_m); end if;
  select * into b from public.businesses where active and latitude is not null order by public.distance_m(p_lat, p_lng, latitude, longitude) limit 1;
  if b.id is null then return jsonb_build_object('status', 'workplace_location_not_set'); end if;
  d := public.distance_m(p_lat, p_lng, b.latitude, b.longitude);
  if d > b.geofence_radius_m + least(coalesce(p_accuracy_m, 0), 100) then
    return jsonb_build_object('status', 'not_at_shop', 'distance_m', round(d::numeric));
  end if;
  if b.opening_time is not null and t > b.opening_time + make_interval(mins => b.late_after_minutes) then v_flags := array_append(v_flags, 'late_arrival'); end if;

  insert into public.attendance_sessions(client_key, employee_id, employee_code, employee_name, business_id, business_name,
    clock_in_device_at, clock_in_lat, clock_in_lng, clock_in_accuracy_m, clock_in_distance_m, clock_in_verified, flags, device_info)
  values (p_client_key, me.id, me.employee_code, me.full_name, b.id, 'All businesses', v_dev, p_lat, p_lng, p_accuracy_m, d, true, v_flags,
    jsonb_build_object('method', 'auto_wifi', 'ssid', p_ssid))
  returning * into s;

  -- Start the geofence for automatic clock-out (same as a manual clock-in in the app).
  tok := encode(gen_random_bytes(32), 'hex');
  update public.attendance_sessions set geofence_token_hash = encode(digest(tok, 'sha256'), 'hex'), geofence_active = true where id = s.id;

  perform public.notify(me.id, 'clock_in', 'Clocked in automatically',
    format('You joined %s at %s and were clocked in at %s.', p_ssid, b.name, to_char(v_dev at time zone 'Africa/Accra', 'HH24:MI')));
  return jsonb_build_object('status', 'clocked_in', 'session_id', s.id, 'clock_in_at', v_dev, 'business_name', b.name,
    'geofence_token', tok, 'lat', b.latitude, 'lng', b.longitude, 'radius', b.geofence_radius_m, 'grace_minutes', b.grace_minutes);
end $$;
revoke all on function public.wifi_clock_in(text, uuid, text, timestamptz, double precision, double precision, double precision) from public;
grant execute on function public.wifi_clock_in(text, uuid, text, timestamptz, double precision, double precision, double precision) to anon, authenticated;
