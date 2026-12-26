\set ON_ERROR_STOP on

-- Run as the local/staging postgres role after all migrations.
-- The read rules on sessions, schedule blocks and reservations must show each
-- user exactly the rows that can_view_session() allows.

do $$
declare
  person record;
  expected_sessions uuid[];
  expected_blocks uuid[];
  expected_reservations uuid[];
  seen uuid[];
begin
  for person in select id, full_name from academy_v2.profiles loop
    perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);

    -- As postgres the row rules do not apply, so this is the full answer of the function.
    select coalesce(array_agg(s.id order by s.id), '{}') into expected_sessions
    from academy_v2.sessions s where academy_v2_private.can_view_session(s.id);
    select coalesce(array_agg(b.id order by b.id), '{}') into expected_blocks
    from academy_v2.session_schedule_blocks b where b.session_id = any(expected_sessions);
    select coalesce(array_agg(r.id order by r.id), '{}') into expected_reservations
    from academy_v2.session_reservations r where r.session_id = any(expected_sessions);

    set local role authenticated;
    select coalesce(array_agg(id order by id), '{}') into seen from academy_v2.sessions;
    if seen <> expected_sessions then
      raise exception 'Session read rule differs from can_view_session for %', person.full_name;
    end if;
    select coalesce(array_agg(id order by id), '{}') into seen from academy_v2.session_schedule_blocks;
    if seen <> expected_blocks then
      raise exception 'Schedule block read rule differs from can_view_session for %', person.full_name;
    end if;
    select coalesce(array_agg(id order by id), '{}') into seen from academy_v2.session_reservations;
    if seen <> expected_reservations then
      raise exception 'Reservation read rule differs from can_view_session for %', person.full_name;
    end if;
    set local role none;
  end loop;
end;
$$;
