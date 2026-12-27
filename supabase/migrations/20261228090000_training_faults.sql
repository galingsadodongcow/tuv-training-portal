-- Wave 13J: training faults found with the user manuals (T1, T2, T3, D1, D3, D14, D17).
-- Widening and replaced function bodies only. No row is changed or deleted.
-- Rollback: see docs/wave-13/13J-training-faults.md.

-- T1. A cancelled session no longer holds its order line, so Operations schedules the line again.
-- Every session that is not cancelled still has its line for itself.
create unique index if not exists sessions_order_line_active_key
  on academy_v2.sessions(order_line_id) where status <> 'cancelled';
create index if not exists sessions_order_line_id_idx on academy_v2.sessions(order_line_id);
alter table academy_v2.sessions drop constraint if exists sessions_order_line_id_key;

-- T3, D1. One start and one end over several dates is one training day per date, each from the
-- start time to the end time. The nights in between are no training time.
create or replace function academy_v2_private.session_days(p_starts_at timestamptz, p_ends_at timestamptz)
returns table(day_number integer, starts_at timestamptz, ends_at timestamptz)
language plpgsql immutable set search_path to ''
as $function$
declare
  zone constant text := 'Asia/Manila';
  first_day date := (p_starts_at at time zone zone)::date;
  last_day date := (p_ends_at at time zone zone)::date;
  day_start time := (p_starts_at at time zone zone)::time;
  day_end time := (p_ends_at at time zone zone)::time;
begin
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'Schedule block end must be after its start' using errcode = '23514';
  end if;
  -- One day, or one evening that runs past midnight.
  if first_day = last_day or p_ends_at - p_starts_at <= interval '16 hours' then
    return query select 1, p_starts_at, p_ends_at;
    return;
  end if;
  if day_end <= day_start then
    raise exception 'Over several days the end time must be later than the start time, because every day runs from the start time to the end time' using errcode = '23514';
  end if;
  if last_day - first_day > 59 then
    raise exception 'A session has at most 60 days in a row. Check the end date' using errcode = '23514';
  end if;
  return query
    select n + 1, ((first_day + n) + day_start) at time zone zone, ((first_day + n) + day_end) at time zone zone
    from generate_series(0, last_day - first_day) n;
end;
$function$;
revoke all on function academy_v2_private.session_days(timestamptz, timestamptz) from public, anon;

-- No path stores a training day that contains a night.
create or replace function academy_v2_private.validate_schedule_block(p_session_id uuid, p_block_id uuid, p_course_id uuid, p_learning_type text, p_trainer_id uuid, p_venue_id uuid, p_room_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_capacity integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  venue_row academy_v2.venues%rowtype;
  room_row academy_v2.venue_rooms%rowtype;
begin
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'Schedule block end must be after its start' using errcode = '23514';
  end if;
  if p_ends_at - p_starts_at > interval '16 hours' then
    raise exception 'One training day is longer than 16 hours. Give each day its own start and end' using errcode = '23514';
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
  -- Seats above the room are a warning in a draft. session_room_capacity refuses them
  -- once the session is published or confirmed.

  if p_room_id is not null then
    select * into room_row from academy_v2.venue_rooms where id = p_room_id and is_active;
    if room_row.id is null or room_row.venue_id <> p_venue_id then
      raise exception 'Choose an active room in the selected venue' using errcode = '23514';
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
$function$;

create or replace function academy_v2_private.create_catalogue_session(p_offering_type text, p_course_id uuid, p_learning_type text, p_trainer_id uuid, p_venue_id uuid, p_room_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_capacity integer, p_minimum_participants integer, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  course_row academy_v2.courses%rowtype;
  new_session_id uuid;
  day_row record;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if p_offering_type not in ('public', 'internal') then
    raise exception 'Catalogue sessions must be public or internal' using errcode = '23514';
  end if;
  select * into course_row from academy_v2.courses where id = p_course_id and is_active;
  if course_row.id is null then raise exception 'Choose an active course' using errcode = '23503'; end if;
  if p_minimum_participants is null or p_minimum_participants <= 0 or p_minimum_participants > p_capacity then
    raise exception 'Minimum participants must be between one and capacity' using errcode = '23514';
  end if;
  for day_row in select * from academy_v2_private.session_days(p_starts_at, p_ends_at) loop
    perform academy_v2_private.validate_schedule_block(
      null, null, p_course_id, p_learning_type, p_trainer_id, p_venue_id, p_room_id,
      day_row.starts_at, day_row.ends_at, p_capacity
    );
  end loop;

  insert into academy_v2.sessions(
    order_id, order_line_id, course_id, learning_type, trainer_id, venue_id, room_id,
    operations_owner_id, status, starts_at, ends_at, capacity, minimum_participants,
    offering_type, publication_status, go_status, notes, created_by
  ) values (
    null, null, p_course_id, p_learning_type, p_trainer_id, p_venue_id, p_room_id,
    actor, 'scheduled', p_starts_at, p_ends_at, p_capacity, p_minimum_participants,
    p_offering_type, 'draft', 'pending', nullif(btrim(coalesce(p_notes, '')), ''), actor
  ) returning id into new_session_id;

  insert into academy_v2.session_schedule_blocks(
    session_id, block_number, trainer_id, venue_id, room_id, starts_at, ends_at
  ) select new_session_id, d.day_number, p_trainer_id, p_venue_id, p_room_id, d.starts_at, d.ends_at
  from academy_v2_private.session_days(p_starts_at, p_ends_at) d;

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.catalogue_created', 'session', new_session_id::text,
    jsonb_build_object('offering_type', p_offering_type, 'capacity', p_capacity, 'minimum_participants', p_minimum_participants));
  return new_session_id;
end;
$function$;

create or replace function academy_v2_private.create_session(p_order_line_id uuid, p_trainer_id uuid, p_venue_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_capacity integer, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  line_row academy_v2.order_lines%rowtype;
  order_row academy_v2.orders%rowtype;
  course_min integer;
  created_session_id uuid;
  day_row record;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into line_row from academy_v2.order_lines where id = p_order_line_id for update;
  if line_row.id is null then raise exception 'Order line not found' using errcode = 'P0002'; end if;
  select * into order_row from academy_v2.orders where id = line_row.order_id for update;
  if exists (select 1 from academy_v2.sessions where order_line_id = p_order_line_id and status <> 'cancelled') then
    raise exception 'This order line already has a private session' using errcode = '23505';
  end if;
  for day_row in select * from academy_v2_private.session_days(p_starts_at, p_ends_at) loop
    perform academy_v2_private.validate_session_plan(
      null, order_row.id, line_row.id, line_row.course_id, line_row.learning_type,
      p_trainer_id, p_venue_id, day_row.starts_at, day_row.ends_at, p_capacity
    );
  end loop;
  select default_min_participants into course_min from academy_v2.courses where id = line_row.course_id;

  insert into academy_v2.sessions(
    order_id, order_line_id, course_id, learning_type, trainer_id, venue_id,
    operations_owner_id, starts_at, ends_at, capacity, minimum_participants,
    offering_type, publication_status, go_status, notes, created_by
  ) values (
    order_row.id, line_row.id, line_row.course_id, line_row.learning_type, p_trainer_id, p_venue_id,
    coalesce(order_row.operations_owner_id, actor), p_starts_at, p_ends_at, p_capacity,
    least(p_capacity, course_min), 'private', 'draft', 'pending',
    nullif(btrim(coalesce(p_notes, '')), ''), actor
  ) returning id into created_session_id;

  insert into academy_v2.session_schedule_blocks(
    session_id, block_number, trainer_id, venue_id, starts_at, ends_at
  ) select created_session_id, d.day_number, p_trainer_id, p_venue_id, d.starts_at, d.ends_at
  from academy_v2_private.session_days(p_starts_at, p_ends_at) d;

  update academy_v2.order_lines
  set delivery_intent = 'private_session', session_id = created_session_id
  where id = line_row.id;
  perform academy_v2_private.allocate_session_reservation(created_session_id, line_row.id, line_row.participant_count);

  if order_row.status = 'with_operations' then
    update academy_v2.orders set status = 'fulfillment' where id = order_row.id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'order.fulfillment_started', 'order', order_row.id::text,
      jsonb_build_object('source', 'private_session_schedule'));
  end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.scheduled', 'session', created_session_id::text,
    jsonb_build_object('order_id', order_row.id, 'order_line_id', line_row.id, 'capacity', p_capacity));
  return created_session_id;
end;
$function$;

create or replace function academy_v2_private.add_session_schedule_block(p_session_id uuid, p_trainer_id uuid, p_venue_id uuid, p_room_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  next_number integer;
  block_id uuid;
  day_row record;
  day_count integer := 0;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null or session_row.status not in ('scheduled', 'open') then
    raise exception 'Only a scheduled or open session can receive schedule blocks' using errcode = '23514';
  end if;
  for day_row in select * from academy_v2_private.session_days(p_starts_at, p_ends_at) loop
    if exists (select 1 from academy_v2.session_schedule_blocks b
      where b.session_id = p_session_id and b.starts_at < day_row.ends_at and b.ends_at > day_row.starts_at) then
      raise exception 'This session already has a schedule block at this time. Choose another day or time' using errcode = '23P01';
    end if;
    perform academy_v2_private.validate_schedule_block(
      null, null, session_row.course_id, session_row.learning_type,
      p_trainer_id, p_venue_id, p_room_id, day_row.starts_at, day_row.ends_at, session_row.capacity
    );
  end loop;
  select coalesce(max(block_number), 0) + 1 into next_number
  from academy_v2.session_schedule_blocks where session_id = p_session_id;
  for day_row in select * from academy_v2_private.session_days(p_starts_at, p_ends_at) loop
    insert into academy_v2.session_schedule_blocks(
      session_id, block_number, trainer_id, venue_id, room_id, starts_at, ends_at
    ) values (p_session_id, next_number + day_count, p_trainer_id, p_venue_id, p_room_id, day_row.starts_at, day_row.ends_at)
    returning id into block_id;
    day_count := day_count + 1;
  end loop;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.schedule_block_added', 'session', p_session_id::text,
    jsonb_build_object('block_id', block_id, 'starts_at', p_starts_at, 'ends_at', p_ends_at, 'days', day_count));
  return block_id;
end;
$function$;

-- T2. The days of a session stay when start and end stay. A trainer, venue or room that was not
-- changed in the form stays as it is on each day. A new start or end makes one day per date.
create or replace function academy_v2_private.reschedule_session_v2(p_session_id uuid, p_trainer_id uuid, p_venue_id uuid, p_room_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_capacity integer, p_minimum_participants integer, p_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  occupied integer;
  days_stay boolean;
  day_row record;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if session_row.status not in ('scheduled', 'open') then
    raise exception 'Only a scheduled or open session can be changed' using errcode = '23514';
  end if;
  occupied := academy_v2_private.session_confirmed_seats(p_session_id);
  if p_capacity < occupied then raise exception 'Capacity cannot be lower than confirmed reservations and registrations' using errcode = '23514'; end if;
  if p_minimum_participants is null or p_minimum_participants <= 0 or p_minimum_participants > p_capacity then
    raise exception 'Minimum participants must be between one and capacity' using errcode = '23514';
  end if;
  days_stay := date_trunc('minute', session_row.starts_at) = date_trunc('minute', p_starts_at)
    and date_trunc('minute', session_row.ends_at) = date_trunc('minute', p_ends_at)
    and exists (select 1 from academy_v2.session_schedule_blocks b where b.session_id = p_session_id);

  for day_row in
    select b.id, b.starts_at, b.ends_at,
      case when p_trainer_id is distinct from session_row.trainer_id then p_trainer_id else b.trainer_id end as trainer_id,
      case when p_venue_id is distinct from session_row.venue_id then p_venue_id else b.venue_id end as venue_id,
      case when p_venue_id is distinct from session_row.venue_id or p_room_id is distinct from session_row.room_id
        then p_room_id else b.room_id end as room_id
    from academy_v2.session_schedule_blocks b
    where days_stay and b.session_id = p_session_id
    union all
    select null, d.starts_at, d.ends_at, p_trainer_id, p_venue_id, p_room_id
    from academy_v2_private.session_days(p_starts_at, case when days_stay then p_starts_at + interval '1 minute' else p_ends_at end) d
    where not days_stay
    order by 2
  loop
    if session_row.offering_type = 'private' then
      perform academy_v2_private.validate_session_plan(
        session_row.id, session_row.order_id, session_row.order_line_id, session_row.course_id,
        session_row.learning_type, day_row.trainer_id, day_row.venue_id, day_row.starts_at, day_row.ends_at, p_capacity
      );
    else
      perform academy_v2_private.validate_schedule_block(
        session_row.id, day_row.id, session_row.course_id, session_row.learning_type,
        day_row.trainer_id, day_row.venue_id, day_row.room_id, day_row.starts_at, day_row.ends_at, p_capacity
      );
    end if;
  end loop;

  if days_stay then
    update academy_v2.session_schedule_blocks b
    set trainer_id = case when p_trainer_id is distinct from session_row.trainer_id then p_trainer_id else b.trainer_id end,
        venue_id = case when p_venue_id is distinct from session_row.venue_id then p_venue_id else b.venue_id end,
        room_id = case when p_venue_id is distinct from session_row.venue_id or p_room_id is distinct from session_row.room_id
          then p_room_id else b.room_id end
    where b.session_id = p_session_id
      and (p_trainer_id is distinct from session_row.trainer_id or p_venue_id is distinct from session_row.venue_id
        or p_room_id is distinct from session_row.room_id);
  else
    delete from academy_v2.session_schedule_blocks where session_id = p_session_id;
  end if;
  update academy_v2.sessions
  set trainer_id = p_trainer_id,
      venue_id = p_venue_id,
      room_id = p_room_id,
      starts_at = p_starts_at,
      ends_at = p_ends_at,
      capacity = p_capacity,
      minimum_participants = p_minimum_participants,
      go_status = 'pending',
      go_decided_by = null,
      go_decided_at = null,
      go_reason = null,
      notes = nullif(btrim(coalesce(p_notes, '')), '')
  where id = p_session_id;
  if not days_stay then
    insert into academy_v2.session_schedule_blocks(
      session_id, block_number, trainer_id, venue_id, room_id, starts_at, ends_at
    ) select p_session_id, d.day_number, p_trainer_id, p_venue_id, p_room_id, d.starts_at, d.ends_at
    from academy_v2_private.session_days(p_starts_at, p_ends_at) d;
  end if;
  perform academy_v2_private.rebalance_session_reservations(p_session_id);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.rescheduled', 'session', p_session_id::text,
    jsonb_build_object('starts_at', p_starts_at, 'ends_at', p_ends_at, 'capacity', p_capacity,
      'minimum_participants', p_minimum_participants, 'go_reset', true, 'days_kept', days_stay));
end;
$function$;

-- D3. A freed seat goes to a waiting order first, as documented, then to a person without an order.
create or replace function academy_v2_private.transition_participant(p_participant_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
  next_status text;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into participant_row from academy_v2.participants where id = p_participant_id for update;
  if participant_row.id is null then raise exception 'Participant not found' using errcode = 'P0002'; end if;
  if p_action = 'confirm' and participant_row.status = 'registered' then next_status := 'confirmed';
  elsif p_action = 'cancel' and participant_row.status in ('registered', 'waitlisted', 'confirmed') then
    if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'A cancellation reason is required' using errcode = '23514'; end if;
    next_status := 'cancelled';
  else raise exception 'The requested participant transition is invalid' using errcode = '23514';
  end if;
  update academy_v2.participants set status = next_status where id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'participant.' || next_status, 'participant', p_participant_id::text,
    case when next_status = 'cancelled' then btrim(p_reason) else null end,
    jsonb_build_object('session_id', participant_row.session_id, 'status_before', participant_row.status));
  if next_status = 'cancelled' and participant_row.status in ('registered', 'confirmed') then
    perform academy_v2_private.review_waitlist(participant_row.session_id, actor);
  end if;
  return next_status;
end;
$function$;

-- D14. A private session takes people of its own customer only.
create or replace function academy_v2_private.transfer_participant(p_participant_id uuid, p_target_session_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  source_row academy_v2.participants%rowtype;
  source_session academy_v2.sessions%rowtype;
  target_session academy_v2.sessions%rowtype;
  source_reservation academy_v2.session_reservations%rowtype;
  target_reservation academy_v2.session_reservations%rowtype;
  occupied integer;
  target_status text;
  new_id uuid;
  new_requested integer;
  new_confirmed integer;
  new_waitlisted integer;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into source_row from academy_v2.participants where id = p_participant_id for update;
  if source_row.id is null or source_row.status not in ('registered', 'waitlisted', 'confirmed') then
    raise exception 'Only an active registration can be transferred' using errcode = '23514';
  end if;
  select * into source_session from academy_v2.sessions where id = source_row.session_id;
  select * into target_session from academy_v2.sessions where id = p_target_session_id for update;
  if target_session.id is null or target_session.id = source_session.id or target_session.status not in ('scheduled', 'open') then
    raise exception 'Choose another open or scheduled session' using errcode = '23514';
  end if;
  if target_session.course_id <> source_session.course_id then
    raise exception 'Transfers must remain within the same course' using errcode = '23514';
  end if;

  if target_session.offering_type = 'private' and not exists (
    select 1 from academy_v2.orders o where o.id = target_session.order_id and o.customer_id = source_row.customer_id) then
    raise exception 'This private session belongs to another customer. Choose a session of the same customer or a public one' using errcode = '23514';
  end if;

  if source_row.order_line_id is not null then
    select * into source_reservation
    from academy_v2.session_reservations
    where session_id = source_row.session_id and order_line_id = source_row.order_line_id and status <> 'released'
    for update;
    if source_reservation.id is null then raise exception 'Source reservation was not found' using errcode = '23514'; end if;

    new_requested := source_reservation.requested_seats - 1;
    new_confirmed := source_reservation.confirmed_seats - case when source_row.status in ('registered', 'confirmed') then 1 else 0 end;
    new_waitlisted := source_reservation.waitlisted_seats - case when source_row.status = 'waitlisted' then 1 else 0 end;
    if new_requested <= 0 then
      update academy_v2.session_reservations
      set requested_seats = 1, confirmed_seats = 0, waitlisted_seats = 0, status = 'released', released_at = now()
      where id = source_reservation.id;
    else
      update academy_v2.session_reservations
      set requested_seats = new_requested,
          confirmed_seats = new_confirmed,
          waitlisted_seats = new_waitlisted,
          status = case when new_waitlisted = 0 then 'confirmed' when new_confirmed = 0 then 'waitlisted' else 'partial' end
      where id = source_reservation.id;
    end if;

    perform academy_v2_private.allocate_session_reservation(p_target_session_id, source_row.order_line_id, 1);
    select * into target_reservation
    from academy_v2.session_reservations
    where session_id = p_target_session_id and order_line_id = source_row.order_line_id;
    select count(*)::integer into occupied
    from academy_v2.participants
    where session_id = p_target_session_id and order_line_id = source_row.order_line_id
      and status in ('registered', 'confirmed');
    target_status := case when occupied < target_reservation.confirmed_seats then 'registered' else 'waitlisted' end;
  else
    occupied := academy_v2_private.session_confirmed_seats(p_target_session_id);
    target_status := case when occupied < target_session.capacity then 'registered' else 'waitlisted' end;
  end if;

  update academy_v2.participants set status = 'transferred' where id = source_row.id;
  insert into academy_v2.participants(
    session_id, customer_id, order_line_id, full_name, email, phone, employee_reference,
    status, transferred_from_id, created_by
  ) values (
    target_session.id, source_row.customer_id, source_row.order_line_id, source_row.full_name,
    source_row.email, source_row.phone, source_row.employee_reference, target_status, source_row.id, actor
  ) returning id into new_id;
  perform academy_v2_private.rebalance_session_reservations(source_row.session_id);
  perform academy_v2_private.promote_waitlist(source_row.session_id, actor);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.transferred', 'participant', source_row.id::text,
    jsonb_build_object('from_session_id', source_row.session_id, 'to_session_id', target_session.id,
      'new_participant_id', new_id, 'target_status', target_status, 'order_line_id', source_row.order_line_id));
  return new_id;
end;
$function$;

-- D17. Nobody signs or issues certificates of a cancelled session, so none stays ready. Attendance stays on record.
create or replace function academy_v2_private.release_cancelled_session(p_session_id uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  released integer;
  reservations jsonb;
begin
  with moved as (
    update academy_v2.participants p
    set status_before_release = p.status,
        status = 'cancelled',
        release_reason = 'session_cancelled',
        followup_status = 'open'
    where p.session_id = p_session_id and p.status in ('registered', 'confirmed', 'waitlisted')
    returning p.id
  )
  select count(*)::integer into released from moved;

  update academy_v2.participants set certificate_status = 'not_eligible'
  where session_id = p_session_id and certificate_status = 'eligible';

  select coalesce(jsonb_agg(jsonb_build_object('order_line_id', r.order_line_id, 'requested', r.requested_seats,
    'confirmed', r.confirmed_seats, 'waitlisted', r.waitlisted_seats)), '[]'::jsonb) into reservations
  from academy_v2.session_reservations r
  where r.session_id = p_session_id and r.status <> 'released';
  update academy_v2.session_reservations
  set status = 'released', confirmed_seats = 0, waitlisted_seats = 0, released_at = now()
  where session_id = p_session_id and status <> 'released';

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (p_actor, 'session.participants_released', 'session', p_session_id::text,
    jsonb_build_object('participants_released', released, 'reservations_before', reservations));
  return released;
end;
$function$;
