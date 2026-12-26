-- Two gaps found in the independent review of the Training Delivery pilot.
--
-- 1. Two saves at the same instant could book one room twice. The schedule lock was
--    taken only inside the trainer check, and only when a trainer was set. The lock
--    now comes first in validate_schedule_block, so every venue check runs alone.
--    The lock is re-entrant, so the trainer check keeps working as before.
--
-- 2. A save from a screen that was opened before a colleague's change overwrote that
--    change without notice. The three panel saves now take an optional
--    p_expected_updated_at. When it is given and the session changed since, the save
--    is refused with SQLSTATE TD409. When it is left out, nothing changes, so callers
--    that do not send it (the full session page, older deployed code) work as before.
--
-- No table, column, policy or business rule changes.
--
-- Rollback: recreate validate_schedule_block without the first "perform ... lock" line,
-- drop the three public functions below and recreate their two-, two- and five-argument
-- versions from 20261226130000 and 20261226150000, then drop expect_session_version.

create or replace function academy_v2_private.validate_schedule_block(
  p_session_id uuid, p_block_id uuid, p_course_id uuid, p_learning_type text, p_trainer_id uuid,
  p_venue_id uuid, p_room_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_capacity integer
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  venue_row academy_v2.venues%rowtype;
  room_row academy_v2.venue_rooms%rowtype;
begin
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'Schedule block end must be after its start' using errcode = '23514';
  end if;
  if p_starts_at < now() - interval '1 hour' then
    raise exception 'A schedule block cannot be created in the past' using errcode = '23514';
  end if;
  if p_capacity is null or p_capacity <= 0 then
    raise exception 'Session capacity must be greater than zero' using errcode = '23514';
  end if;

  -- One schedule change at a time, with or without a trainer, so that the clash checks
  -- below see every booking that was saved before this one.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academy_v2.schedule_blocks', 0));

  perform academy_v2_private.validate_block_trainer(p_session_id, p_block_id, p_course_id, p_trainer_id, p_starts_at, p_ends_at);

  select * into venue_row from academy_v2.venues where id = p_venue_id and is_active;
  if venue_row.id is null then raise exception 'Choose an active venue' using errcode = '23503'; end if;
  if (p_learning_type = 'virtual' and venue_row.venue_type <> 'virtual')
    or (p_learning_type <> 'virtual' and venue_row.venue_type <> 'physical') then
    raise exception 'Venue type does not match the delivery type' using errcode = '23514';
  end if;
  if venue_row.capacity is not null and p_capacity > venue_row.capacity then
    raise exception 'Session capacity exceeds the selected venue capacity' using errcode = '23514';
  end if;

  if p_room_id is not null then
    select * into room_row from academy_v2.venue_rooms where id = p_room_id and is_active;
    if room_row.id is null or room_row.venue_id <> p_venue_id then
      raise exception 'Choose an active room in the selected venue' using errcode = '23514';
    end if;
    if p_capacity > room_row.capacity then
      raise exception 'Session capacity exceeds the selected room capacity' using errcode = '23514';
    end if;
  end if;

  -- Many online sessions share one virtual venue, and a shared location holds several
  -- classes at once, so only a single-room physical venue can clash.
  if venue_row.venue_type = 'physical' and not venue_row.shared_location and exists (
    select 1
    from academy_v2.session_schedule_blocks b
    join academy_v2.sessions s on s.id = b.session_id
    where b.venue_id = p_venue_id
      and b.id is distinct from p_block_id
      and b.session_id is distinct from p_session_id
      and s.status in ('scheduled', 'open', 'in_progress')
      and b.starts_at < p_ends_at and b.ends_at > p_starts_at
      and (
        (p_room_id is not null and b.room_id = p_room_id)
        or p_room_id is null
        or b.room_id is null
      )
  ) then
    raise exception 'Venue or room has another schedule block during this time' using errcode = '23P01';
  end if;
end;
$$;

-- Holds the session row until the save in the same call ends, and refuses a stale screen.
create function academy_v2_private.expect_session_version(p_session_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  current_version timestamptz;
begin
  if p_expected_updated_at is null then return; end if;
  if (select auth.uid()) is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select updated_at into current_version from academy_v2.sessions where id = p_session_id for update;
  -- A missing session is reported by the save itself.
  if current_version is not null and current_version <> p_expected_updated_at then
    raise exception 'This session was changed after you opened it' using errcode = 'TD409';
  end if;
end;
$$;
revoke all on function academy_v2_private.expect_session_version(uuid, timestamptz) from public, anon;
grant execute on function academy_v2_private.expect_session_version(uuid, timestamptz) to authenticated;

drop function academy_v2.move_session(uuid, date);
create function academy_v2.move_session(p_session_id uuid, p_start_date date, p_expected_updated_at timestamptz default null)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  perform academy_v2_private.expect_session_version(p_session_id, p_expected_updated_at);
  perform academy_v2_private.move_session(p_session_id, p_start_date);
end;
$$;
revoke all on function academy_v2.move_session(uuid, date, timestamptz) from public, anon;
grant execute on function academy_v2.move_session(uuid, date, timestamptz) to authenticated;

drop function academy_v2.assign_session_trainer(uuid, uuid);
create function academy_v2.assign_session_trainer(p_session_id uuid, p_trainer_id uuid, p_expected_updated_at timestamptz default null)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  perform academy_v2_private.expect_session_version(p_session_id, p_expected_updated_at);
  perform academy_v2_private.assign_session_trainer(p_session_id, p_trainer_id);
end;
$$;
revoke all on function academy_v2.assign_session_trainer(uuid, uuid, timestamptz) from public, anon;
grant execute on function academy_v2.assign_session_trainer(uuid, uuid, timestamptz) to authenticated;

drop function academy_v2.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer);
create function academy_v2.set_session_venue_and_seats(
  p_session_id uuid, p_venue_id uuid, p_room_id uuid, p_capacity integer, p_minimum_participants integer,
  p_expected_updated_at timestamptz default null
) returns void language plpgsql security invoker set search_path = ''
as $$
begin
  perform academy_v2_private.expect_session_version(p_session_id, p_expected_updated_at);
  perform academy_v2_private.set_session_venue_and_seats(p_session_id, p_venue_id, p_room_id, p_capacity, p_minimum_participants);
end;
$$;
revoke all on function academy_v2.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer, timestamptz) from public, anon;
grant execute on function academy_v2.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer, timestamptz) to authenticated;
