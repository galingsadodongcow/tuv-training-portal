-- One step for the two changes Operations makes after dates and trainer: venue or room, and seats.
-- Until now both needed "Replace schedule", which rebuilds the session as one block and resets Go/No-Go.
-- This function keeps every schedule block, its times and its trainer. It changes no rule:
-- the same role, status, capacity, venue type and venue clash checks apply as in reschedule_session_v2.

create function academy_v2_private.set_session_venue_and_seats(
  p_session_id uuid,
  p_venue_id uuid,
  p_room_id uuid,
  p_capacity integer,
  p_minimum_participants integer
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  block_row academy_v2.session_schedule_blocks%rowtype;
  venue_row academy_v2.venues%rowtype;
  room_row academy_v2.venue_rooms%rowtype;
  ordered_headcount integer;
  occupied integer;
  place_changes boolean;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if session_row.status not in ('scheduled', 'open') then
    raise exception 'Only a scheduled or open session can be changed' using errcode = '23514';
  end if;

  if p_capacity is null or p_capacity <= 0 then
    raise exception 'Session capacity must be greater than zero' using errcode = '23514';
  end if;
  occupied := academy_v2_private.session_confirmed_seats(p_session_id);
  if p_capacity < occupied then
    raise exception 'Capacity cannot be lower than confirmed reservations and registrations' using errcode = '23514';
  end if;
  if p_minimum_participants is null or p_minimum_participants <= 0 or p_minimum_participants > p_capacity then
    raise exception 'Minimum participants must be between one and capacity' using errcode = '23514';
  end if;
  if session_row.offering_type = 'private' then
    select participant_count into ordered_headcount from academy_v2.order_lines where id = session_row.order_line_id;
    if ordered_headcount is null or p_capacity > ordered_headcount then
      raise exception 'Private-session capacity must be positive and cannot exceed ordered headcount' using errcode = '23514';
    end if;
  end if;

  select exists (
    select 1 from academy_v2.session_schedule_blocks b
    where b.session_id = p_session_id
      and (b.venue_id is distinct from p_venue_id or b.room_id is distinct from p_room_id)
  ) into place_changes;

  if not place_changes
    and p_capacity = session_row.capacity
    and p_minimum_participants = session_row.minimum_participants then
    raise exception 'Change the venue, the room or the seats before you save' using errcode = '23514';
  end if;

  if place_changes then
    if session_row.starts_at <= now() then
      raise exception 'A session that has started keeps its venue and room' using errcode = '23514';
    end if;
    -- Every block is checked at its own time: venue type, venue and room capacity, clashes, trainer.
    for block_row in
      select * from academy_v2.session_schedule_blocks where session_id = p_session_id order by starts_at
    loop
      perform academy_v2_private.validate_schedule_block(
        session_row.id, block_row.id, session_row.course_id, session_row.learning_type, block_row.trainer_id,
        p_venue_id, p_room_id, block_row.starts_at, block_row.ends_at, p_capacity
      );
    end loop;
    -- The block trigger copies venue and room to the session.
    update academy_v2.session_schedule_blocks
    set venue_id = p_venue_id, room_id = p_room_id
    where session_id = p_session_id;
  else
    select * into venue_row from academy_v2.venues where id = session_row.venue_id;
    if venue_row.capacity is not null and p_capacity > venue_row.capacity then
      raise exception 'Session capacity exceeds the selected venue capacity' using errcode = '23514';
    end if;
    if session_row.room_id is not null then
      select * into room_row from academy_v2.venue_rooms where id = session_row.room_id;
      if p_capacity > room_row.capacity then
        raise exception 'Session capacity exceeds the selected room capacity' using errcode = '23514';
      end if;
    end if;
  end if;

  update academy_v2.sessions
  set capacity = p_capacity, minimum_participants = p_minimum_participants
  where id = p_session_id
    and (capacity is distinct from p_capacity or minimum_participants is distinct from p_minimum_participants);
  -- More seats move waiting reservations up, in the order they arrived.
  perform academy_v2_private.rebalance_session_reservations(p_session_id);

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.venue_seats_changed', 'session', p_session_id::text,
    jsonb_build_object(
      'venue_before', session_row.venue_id, 'venue_id', p_venue_id,
      'room_before', session_row.room_id, 'room_id', p_room_id,
      'capacity_before', session_row.capacity, 'capacity', p_capacity,
      'minimum_before', session_row.minimum_participants, 'minimum_participants', p_minimum_participants));
end;
$$;

revoke all on function academy_v2_private.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer) from public, anon;
grant execute on function academy_v2_private.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer) to authenticated;
create function academy_v2.set_session_venue_and_seats(
  p_session_id uuid, p_venue_id uuid, p_room_id uuid, p_capacity integer, p_minimum_participants integer
) returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_session_venue_and_seats(p_session_id, p_venue_id, p_room_id, p_capacity, p_minimum_participants); $$;
revoke all on function academy_v2.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer) from public, anon;
grant execute on function academy_v2.set_session_venue_and_seats(uuid, uuid, uuid, integer, integer) to authenticated;
