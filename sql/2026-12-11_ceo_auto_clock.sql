-- CEO automatic clock-in/out (Dec 11 2026)
-- The CEO (role 'owner') can now use the same clock-in, Wi-Fi auto clock-in, geofence auto clock-out
-- and the 11 pm nightly clock-out as staff. Payroll is unaffected: payroll_month_core only counts role = 'employee',
-- so the CEO's attendance never creates salary, absence or lateness deductions.
-- Alerts: the CEO's clock-ins/outs are NOT broadcast to staff, the CEO gets no "attendance exception" or "left early"
-- alerts about themself, and is not listed in the nightly summary (they get their own personal notice instead).
-- Each patch edits the live function text and fails loudly if the expected text is not found.

do $patch$
declare src text; out text;
  procedure_list text[][] := array[
    -- 1. Wi-Fi auto clock-in: allow the CEO to register a phone
    array['public.issue_wifi_clockin_token(text)',
          $a$me.role <> 'employee' then raise exception 'Only active staff can use automatic clock-in'$a$,
          $a$me.role not in ('employee', 'owner') then raise exception 'Only active staff and the CEO can use automatic clock-in'$a$],
    -- 2. Staff are not told when the CEO clocks in or out
    array['public.attendance_broadcast()',
          $a$begin
  if tg_op = 'INSERT' then$a$,
          $a$begin
  if exists (select 1 from public.profiles where id = new.employee_id and role = 'owner') then return new; end if;  -- CEO: no staff alerts
  if tg_op = 'INSERT' then$a$],
    -- 3. No "attendance exception" alert to the CEO about their own clock-in
    array['public.clock_in(uuid,uuid,timestamptz,double precision,double precision,double precision,jsonb)',
          $a$if 'outside_workplace' = any(v_flags) or 'no_location' = any(v_flags) or b.id is null then$a$,
          $a$if me.role <> 'owner' and ('outside_workplace' = any(v_flags) or 'no_location' = any(v_flags) or b.id is null) then$a$],
    -- 4. Geofence auto clock-out: CEO is never marked "left early" and gets one personal notice only
    array['public.process_auto_clockouts()',
          $a$    v_early := public.is_before_closing(v_exit);$a$,
          $a$    v_early := public.is_before_closing(v_exit) and not exists (select 1 from public.profiles where id = r.employee_id and role = 'owner');$a$],
    array['public.process_auto_clockouts()',
          $a$      perform public.notify_owners('auto_clock_out', 'Automatic clock-out',
        format('%s was automatically clocked out at %s (left the premises at %s).', r.employee_name,
               to_char(r.auto_clockout_due_at at time zone 'Africa/Accra', 'HH24:MI'), to_char(r.pending_exit_at at time zone 'Africa/Accra', 'HH24:MI')), '/owner/attendance');
    end if;$a$,
          $a$      if not exists (select 1 from public.profiles where id = r.employee_id and role = 'owner') then
        perform public.notify_owners('auto_clock_out', 'Automatic clock-out',
          format('%s was automatically clocked out at %s (left the premises at %s).', r.employee_name,
                 to_char(r.auto_clockout_due_at at time zone 'Africa/Accra', 'HH24:MI'), to_char(r.pending_exit_at at time zone 'Africa/Accra', 'HH24:MI')), '/owner/attendance');
      end if;
    end if;$a$],
    -- 5. Nightly 11 pm clock-out: CEO gets their own notice, not listed in the staff summary
    array['public.process_nightly_clockouts()',
          $a$    names := names || r.employee_name;
    n := n + 1;$a$,
          $a$    if not exists (select 1 from public.profiles where id = r.employee_id and role = 'owner') then
      names := names || r.employee_name;
      n := n + 1;
    end if;$a$]
  ];
  i int;
begin
  for i in 1 .. array_length(procedure_list, 1) loop
    src := replace(pg_get_functiondef(procedure_list[i][1]::regprocedure), E'\r', '');
    if position(procedure_list[i][3] in src) > 0 then continue; end if;          -- already applied
    if position(procedure_list[i][2] in src) = 0 then
      raise exception 'Patch % (%): expected text not found', i, procedure_list[i][1];
    end if;
    out := replace(src, procedure_list[i][2], procedure_list[i][3]);
    execute out;
  end loop;
end $patch$;

