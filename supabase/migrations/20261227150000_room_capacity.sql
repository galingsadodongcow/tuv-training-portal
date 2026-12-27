-- Wave 13C (W13-027). Seats above the room: a warning in a draft, a refusal once the session counts.
--
-- Before: every save refused seats above the venue or room, also while a coordinator still planned.
-- Now: a draft saves and the pages warn. A session is confirmed when it is published, has a Go
-- decision or is open for registration. A confirmed session never holds more seats than its
-- smallest physical room on any day. Virtual venues have no room limit.
-- Additive: two new functions, two new triggers, four replaced function bodies. No row changes.

create or replace function academy_v2_private.session_room_limit(p_session_id uuid)
returns integer
language sql
stable
security definer
set search_path to ''
as $$
  -- least() skips an empty value, so a venue without rooms uses its own capacity.
  select min(least(v.capacity, r.capacity))
  from academy_v2.session_schedule_blocks b
  join academy_v2.venues v on v.id = b.venue_id and v.venue_type = 'physical'
  left join academy_v2.venue_rooms r on r.id = b.room_id
  where b.session_id = p_session_id;
$$;

create or replace function academy_v2_private.require_room_capacity(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  session_row academy_v2.sessions%rowtype;
  room_limit integer;
begin
  select * into session_row from academy_v2.sessions where id = p_session_id;
  if session_row.id is null or session_row.status not in ('scheduled', 'open') then return; end if;
  if session_row.publication_status <> 'published' and session_row.go_status <> 'go' and session_row.status <> 'open' then return; end if;
  room_limit := academy_v2_private.session_room_limit(p_session_id);
  if session_row.capacity > room_limit then
    raise exception 'This session plans % seats and the room holds %. Choose a larger room, lower the seats, split the session or deliver it online. A published or confirmed session must fit its room.',
      session_row.capacity, room_limit using errcode = '23514';
  end if;
end;
$$;

create or replace function academy_v2_private.session_room_capacity()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if tg_table_name = 'sessions' then
    perform academy_v2_private.require_room_capacity(new.id);
  else
    perform academy_v2_private.require_room_capacity(new.session_id);
  end if;
  return null;
end;
$$;

revoke all on function academy_v2_private.session_room_limit(uuid) from public, anon, authenticated;
revoke all on function academy_v2_private.require_room_capacity(uuid) from public, anon, authenticated;
revoke all on function academy_v2_private.session_room_capacity() from public, anon, authenticated;

-- Checked when the whole save is done, because one save changes the room and the seats in two steps.
-- The net below every path, also one that is added later.
create constraint trigger sessions_room_capacity
after insert or update of capacity, publication_status, go_status, status on academy_v2.sessions
deferrable initially deferred
for each row execute function academy_v2_private.session_room_capacity();

create constraint trigger session_schedule_blocks_room_capacity
after insert or update of venue_id, room_id on academy_v2.session_schedule_blocks
deferrable initially deferred
for each row execute function academy_v2_private.session_room_capacity();

CREATE OR REPLACE FUNCTION academy_v2_private.validate_schedule_block(p_session_id uuid, p_block_id uuid, p_course_id uuid, p_learning_type text, p_trainer_id uuid, p_venue_id uuid, p_room_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_capacity integer)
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

CREATE OR REPLACE FUNCTION academy_v2_private.set_session_venue_and_seats(p_session_id uuid, p_venue_id uuid, p_room_id uuid, p_capacity integer, p_minimum_participants integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  block_row academy_v2.session_schedule_blocks%rowtype;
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
    -- Every block is checked at its own time: venue type, clashes, trainer.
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
  end if;

  update academy_v2.sessions
  set capacity = p_capacity, minimum_participants = p_minimum_participants
  where id = p_session_id
    and (capacity is distinct from p_capacity or minimum_participants is distinct from p_minimum_participants);
  perform academy_v2_private.require_room_capacity(p_session_id);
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
$function$;

CREATE OR REPLACE FUNCTION academy_v2_private.publish_session(p_session_id uuid, p_publish boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  next_status text;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null or session_row.offering_type <> 'public' or session_row.status not in ('scheduled', 'open') then
    raise exception 'Only an active public session can be published or withdrawn' using errcode = '23514';
  end if;
  if p_publish and not exists (select 1 from academy_v2.session_schedule_blocks where session_id = p_session_id) then
    raise exception 'Add at least one schedule block before publishing' using errcode = '23514';
  end if;
  next_status := case when p_publish then 'published' else 'draft' end;
  update academy_v2.sessions set publication_status = next_status where id = p_session_id;
  perform academy_v2_private.require_room_capacity(p_session_id);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.' || next_status, 'session', p_session_id::text, '{}'::jsonb);
  return next_status;
end;
$function$;

CREATE OR REPLACE FUNCTION academy_v2_private.decide_session_go_no_go(p_session_id uuid, p_decision text, p_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  confirmed_count integer;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if p_decision not in ('go', 'no_go') then raise exception 'Choose Go or No-Go' using errcode = '23514'; end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null or session_row.status not in ('scheduled', 'open') then
    raise exception 'Only a scheduled or open session can receive a Go/No-Go decision' using errcode = '23514';
  end if;
  if not exists (select 1 from academy_v2.session_schedule_blocks where session_id = p_session_id) then
    raise exception 'A complete schedule is required before Go/No-Go' using errcode = '23514';
  end if;
  if p_decision = 'go' and exists (
    select 1 from academy_v2.session_schedule_blocks where session_id = p_session_id and trainer_id is null
  ) then
    raise exception 'Assign a trainer before recording Go' using errcode = '23514';
  end if;
  confirmed_count := academy_v2_private.session_confirmed_seats(p_session_id);
  if p_decision = 'go' and confirmed_count < session_row.minimum_participants then
    raise exception 'Confirmed seats have not reached the configurable minimum participant threshold' using errcode = '23514';
  end if;
  if p_decision = 'no_go' and char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'A No-Go reason is required' using errcode = '23514';
  end if;
  update academy_v2.sessions
  set go_status = p_decision,
      go_decided_by = actor,
      go_decided_at = now(),
      go_reason = case when p_decision = 'no_go' then btrim(p_reason) else null end,
      status = case when p_decision = 'no_go' then 'cancelled' else status end,
      publication_status = case when p_decision = 'no_go' then 'closed' else publication_status end,
      cancellation_reason = case when p_decision = 'no_go' then btrim(p_reason) else cancellation_reason end
  where id = p_session_id;
  perform academy_v2_private.require_room_capacity(p_session_id);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'session.' || p_decision, 'session', p_session_id::text,
    case when p_decision = 'no_go' then btrim(p_reason) else null end,
    jsonb_build_object('confirmed_seats', confirmed_count, 'minimum_participants', session_row.minimum_participants));
  return p_decision;
end;
$function$;
