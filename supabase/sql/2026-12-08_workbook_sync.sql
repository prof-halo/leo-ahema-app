-- Workbook sync (Phase 5): lets the Excel workbook pull app entries into tblEntries.
-- Security: the workbook uses a long random sync key that the owner creates in the app.
-- Only a SHA-256 hash of the key is stored. The key can only READ entries and mark them as copied.

create or replace function public.create_workbook_sync_key()
returns text language plpgsql security definer set search_path = public, extensions as $$
declare k text;
begin
  if not public.is_owner() then raise exception 'Only the owner can create a workbook sync key' using errcode = '42501'; end if;
  k := 'wbk_' || encode(gen_random_bytes(24), 'hex');
  insert into public.app_settings(key, value) values ('workbook_sync_key_hash', to_jsonb(encode(digest(k, 'sha256'), 'hex')))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return k;  -- shown once to the owner, never stored in plain text
end $$;

create or replace function public._wb_key_ok(p_key text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  select value #>> '{}' into h from public.app_settings where key = 'workbook_sync_key_hash';
  return h is not null and p_key is not null and length(p_key) > 20 and encode(digest(p_key, 'sha256'), 'hex') = h;
end $$;

-- Returns up to p_limit entries waiting to be copied, one per line, tab-separated:
-- id, version, status, reference, date, time, business, type, category, description, payment method, amount, employee code
create or replace function public.workbook_sync_pull(p_key text, p_limit int default 200)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare res text;
begin
  if not public._wb_key_ok(p_key) then perform pg_sleep(1); raise exception 'Invalid workbook sync key' using errcode = '42501'; end if;
  select string_agg(line, E'\n' order by ord) into res from (
    select row_number() over (order by t.server_received_at, t.id) as ord,
      concat_ws(E'\t', t.id::text, t.version::text, t.status, coalesce(t.reference, ''),
        to_char(t.txn_date, 'YYYY-MM-DD'),
        to_char(coalesce(t.device_recorded_at, t.server_received_at) at time zone 'Africa/Accra', 'HH24:MI:SS'),
        regexp_replace(coalesce(t.business_name, ''), '[\t\r\n]+', ' ', 'g'),
        t.type::text,
        regexp_replace(coalesce(t.category_name, ''), '[\t\r\n]+', ' ', 'g'),
        regexp_replace(coalesce(t.description, ''), '[\t\r\n]+', ' ', 'g'),
        regexp_replace(coalesce(t.payment_method_name, ''), '[\t\r\n]+', ' ', 'g'),
        t.amount::text, coalesce(t.employee_code, '')) as line
    from public.transactions t
    where t.sync_status in ('pending', 'failed') and t.source = 'app'
    order by t.server_received_at, t.id
    limit greatest(1, least(coalesce(p_limit, 200), 500))
  ) s;
  return coalesce(res, '');
end $$;

-- Marks entries as copied. p_items = 'id:version,id:version,...'. A row edited again since the pull stays pending.
create or replace function public.workbook_sync_ack(p_key text, p_items text)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if not public._wb_key_ok(p_key) then perform pg_sleep(1); raise exception 'Invalid workbook sync key' using errcode = '42501'; end if;
  update public.transactions t set sync_status = 'synced', last_sync_at = now(), last_sync_error = null, sync_attempts = t.sync_attempts + 1
  from (select split_part(x, ':', 1)::uuid as id, split_part(x, ':', 2)::int as v
        from unnest(string_to_array(coalesce(p_items, ''), ',')) x where x like '%:%') a
  where t.id = a.id and t.version = a.v and t.sync_status in ('pending', 'failed') and t.source = 'app';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.create_workbook_sync_key() from public, anon;
grant execute on function public.create_workbook_sync_key() to authenticated;
revoke all on function public._wb_key_ok(text) from public, anon, authenticated;
revoke all on function public.workbook_sync_pull(text, int) from public;
revoke all on function public.workbook_sync_ack(text, text) from public;
grant execute on function public.workbook_sync_pull(text, int) to anon, authenticated;
grant execute on function public.workbook_sync_ack(text, text) to anon, authenticated;
