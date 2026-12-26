-- Year calendar support. Operations plans a full year before trainers are named,
-- so a session can sit on the calendar with no trainer until one is assigned.

alter table academy_v2.sessions
  alter column trainer_id drop not null,
  -- Row reference in the source calendar, so a calendar load can run twice safely.
  add column source_reference text unique
    check (source_reference is null or char_length(source_reference) between 3 and 60);
alter table academy_v2.session_schedule_blocks alter column trainer_id drop not null;

-- Webshop seminar numbers are the course codes. Some run past 30 characters or use & and :.
alter table academy_v2.courses drop constraint courses_code_check;
alter table academy_v2.courses add constraint courses_code_check
  check (code = upper(code) and code ~ '^[A-Z0-9][A-Z0-9._&:-]{1,59}$');

create function academy_v2_private.validate_block_trainer(
  p_session_id uuid,
  p_block_id uuid,
  p_course_id uuid,
  p_trainer_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from academy_v2.trainers t
    join academy_v2.trainer_courses tc on tc.trainer_id = t.id
    where t.id = p_trainer_id
      and t.is_active
      and tc.course_id = p_course_id
      and tc.is_active
      and (tc.qualified_until is null or tc.qualified_until >= (p_starts_at at time zone 'Asia/Manila')::date)
  ) then
    raise exception 'Choose an active trainer who is qualified for this course on the schedule date' using errcode = '23514';
  end if;

  if exists (
    select 1 from academy_v2.trainer_unavailability u
    where u.trainer_id = p_trainer_id and u.is_active
      and u.starts_at < p_ends_at and u.ends_at > p_starts_at
  ) then
    raise exception 'Trainer is marked unavailable during this schedule block' using errcode = '23P01';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academy_v2.schedule_blocks', 0));

  if exists (
    select 1
    from academy_v2.session_schedule_blocks b
    join academy_v2.sessions s on s.id = b.session_id
    where b.trainer_id = p_trainer_id
      and b.id is distinct from p_block_id
      and b.session_id is distinct from p_session_id
      and s.status in ('scheduled', 'open', 'in_progress')
      and b.starts_at < p_ends_at and b.ends_at > p_starts_at
  ) then
    raise exception 'Trainer has another schedule block during this time' using errcode = '23P01';
  end if;
end;
$$;

revoke all on function academy_v2_private.validate_block_trainer(uuid, uuid, uuid, uuid, timestamptz, timestamptz)
from public, anon, authenticated;

create or replace function academy_v2_private.validate_schedule_block(
  p_session_id uuid,
  p_block_id uuid,
  p_course_id uuid,
  p_learning_type text,
  p_trainer_id uuid,
  p_venue_id uuid,
  p_room_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_capacity integer
)
returns void
language plpgsql
security definer
set search_path = ''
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

  -- Many online sessions share one virtual venue, so only physical venues can clash.
  if venue_row.venue_type = 'physical' and exists (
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

create or replace function academy_v2_private.decide_session_go_no_go(
  p_session_id uuid,
  p_decision text,
  p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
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
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'session.' || p_decision, 'session', p_session_id::text,
    case when p_decision = 'no_go' then btrim(p_reason) else null end,
    jsonb_build_object('confirmed_seats', confirmed_count, 'minimum_participants', session_row.minimum_participants));
  return p_decision;
end;
$$;

-- Names one trainer for every day of a session and keeps its dates as they are.
create function academy_v2_private.assign_session_trainer(p_session_id uuid, p_trainer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  block_row academy_v2.session_schedule_blocks%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null or session_row.status not in ('scheduled', 'open') then
    raise exception 'Only a scheduled or open session can change trainer' using errcode = '23514';
  end if;
  for block_row in select * from academy_v2.session_schedule_blocks where session_id = p_session_id loop
    perform academy_v2_private.validate_block_trainer(
      p_session_id, block_row.id, session_row.course_id, p_trainer_id, block_row.starts_at, block_row.ends_at
    );
  end loop;
  -- The block trigger copies the trainer to the session.
  update academy_v2.session_schedule_blocks set trainer_id = p_trainer_id where session_id = p_session_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.trainer_assigned', 'session', p_session_id::text,
    jsonb_build_object('trainer_id', p_trainer_id, 'trainer_before', session_row.trainer_id));
end;
$$;

create function academy_v2.assign_session_trainer(p_session_id uuid, p_trainer_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.assign_session_trainer(p_session_id, p_trainer_id); $$;

revoke all on function academy_v2_private.assign_session_trainer(uuid, uuid) from public, anon;
revoke all on function academy_v2.assign_session_trainer(uuid, uuid) from public, anon;
grant execute on function academy_v2_private.assign_session_trainer(uuid, uuid) to authenticated;
grant execute on function academy_v2.assign_session_trainer(uuid, uuid) to authenticated;
