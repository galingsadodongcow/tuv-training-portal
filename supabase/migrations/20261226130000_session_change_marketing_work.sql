-- A change to a public session on the calendar creates work for Marketing, so the Docebo
-- listing and the PIMCore product follow the calendar. One open item per session collects
-- every change until Marketing starts it. A change back to the first values removes the item.

alter table academy_v2.marketing_requests
  add column session_id uuid references academy_v2.sessions(id) on delete restrict,
  -- Session values before the first change this item reports.
  add column session_before jsonb,
  add constraint marketing_requests_session_before_check check ((session_id is null) = (session_before is null));

create unique index marketing_requests_open_session_key on academy_v2.marketing_requests(session_id)
  where session_id is not null and status = 'new';
create index marketing_requests_session_id_idx on academy_v2.marketing_requests(session_id);

create function academy_v2_private.session_change_marketing_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.marketing_requests%rowtype;
  before jsonb;
  changes text[] := '{}';
  stamp constant text := 'Dy DD Mon YYYY FMHH12:MI AM';
  type_labels constant jsonb := '{"classroom": "Classroom", "virtual": "Online", "onsite": "On-site", "e_learning": "E-learning"}';
  course_title text;
  summary text;
begin
  -- Bulk loads and database maintenance run without a signed-in user and create no work.
  if actor is null or new.offering_type <> 'public'
    or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    return null;
  end if;

  select * into request_row from academy_v2.marketing_requests
  where session_id = new.id and status = 'new' for update;
  if found then
    before := request_row.session_before;
  else
    -- Draft sessions and sessions that already ran are not on the webshop.
    if (old.publication_status <> 'published' and new.publication_status <> 'published')
      or old.starts_at <= now() then
      return null;
    end if;
    before := jsonb_build_object('starts_at', old.starts_at, 'ends_at', old.ends_at, 'venue_id', old.venue_id,
      'learning_type', old.learning_type, 'capacity', old.capacity, 'status', old.status,
      'publication_status', old.publication_status);
  end if;

  if (before->>'starts_at')::timestamptz <> new.starts_at or (before->>'ends_at')::timestamptz <> new.ends_at then
    changes := changes || format('Dates: %s to %s. Now %s to %s.',
      to_char((before->>'starts_at')::timestamptz at time zone new.timezone, stamp),
      to_char((before->>'ends_at')::timestamptz at time zone new.timezone, stamp),
      to_char(new.starts_at at time zone new.timezone, stamp),
      to_char(new.ends_at at time zone new.timezone, stamp));
  end if;
  if (before->>'venue_id')::uuid <> new.venue_id then
    changes := changes || format('Venue: %s. Now %s.',
      (select v.name from academy_v2.venues v where v.id = (before->>'venue_id')::uuid),
      (select v.name from academy_v2.venues v where v.id = new.venue_id));
  end if;
  if before->>'learning_type' <> new.learning_type then
    changes := changes || format('Type: %s. Now %s.',
      coalesce(type_labels->>(before->>'learning_type'), before->>'learning_type'),
      coalesce(type_labels->>new.learning_type, new.learning_type));
  end if;
  if (before->>'capacity')::integer <> new.capacity then
    changes := changes || format('Seats: %s. Now %s.', before->>'capacity', new.capacity);
  end if;
  if new.status = 'cancelled' and before->>'status' <> 'cancelled' then
    -- A cancelled session needs one action, so the other changes no longer matter.
    changes := array[]::text[] || format('Cancelled%s Take the session off the webshop.',
      coalesce(': ' || rtrim(new.cancellation_reason, '. ') || '.', '.'));
  elsif before->>'publication_status' = 'published' and new.publication_status = 'draft' then
    changes := changes || 'Unpublished. Take the session off the webshop.'::text;
  elsif before->>'publication_status' = 'draft' and new.publication_status = 'published' then
    changes := changes || 'Published on the calendar. List the session on the webshop.'::text;
  end if;

  if cardinality(changes) = 0 then
    if request_row.id is not null then
      delete from academy_v2.marketing_requests where id = request_row.id;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'marketing_request.withdrawn', 'marketing_request', request_row.id::text,
        jsonb_build_object('session_id', new.id, 'reason', 'Session changed back'));
    end if;
    return null;
  end if;

  summary := left(array_to_string(changes, ' '), 2000);
  if request_row.id is not null then
    update academy_v2.marketing_requests
    set details = summary, requested_by = actor, version = version + 1
    where id = request_row.id;
  else
    select c.title into course_title from academy_v2.courses c where c.id = new.course_id;
    insert into academy_v2.marketing_requests(kind, title, details, needed_by, requested_by, session_id, session_before)
    values ('webshop',
      format('Session changed: %s (SES-%s)', left(course_title, 110), lpad(new.session_number::text, 5, '0')),
      summary, (now() at time zone 'Asia/Manila')::date + 1, actor, new.id, before)
    returning * into request_row;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'marketing_request.created', 'marketing_request', request_row.id::text,
      jsonb_build_object('kind', 'webshop', 'session_id', new.id, 'source', 'session_change'));
  end if;
  return null;
end;
$$;

revoke all on function academy_v2_private.session_change_marketing_work() from public, anon, authenticated;

create trigger sessions_marketing_work
after update of starts_at, ends_at, venue_id, learning_type, capacity, status, publication_status on academy_v2.sessions
for each row
when (old.starts_at is distinct from new.starts_at or old.ends_at is distinct from new.ends_at
  or old.venue_id is distinct from new.venue_id or old.learning_type is distinct from new.learning_type
  or old.capacity is distinct from new.capacity or old.status is distinct from new.status
  or old.publication_status is distinct from new.publication_status)
execute function academy_v2_private.session_change_marketing_work();

comment on column academy_v2.marketing_requests.session_id is 'Set when a session change created this request';

-- Marketing closes a session change. The person who changed the session does not cancel it.
create function academy_v2_private.keep_session_change_request()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.session_id is not null then
    raise exception 'Marketing closes a session change' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.keep_session_change_request() from public, anon, authenticated;
create trigger marketing_requests_keep_session_change before update of status on academy_v2.marketing_requests
for each row execute function academy_v2_private.keep_session_change_request();

-- Operations plans a year ahead, so dates and venues change before a trainer is named.
create or replace function academy_v2_private.validate_block_trainer(p_session_id uuid, p_block_id uuid, p_course_id uuid, p_trainer_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A session can wait for its trainer. Operations assigns one later.
  if p_trainer_id is null then
    return;
  end if;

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

-- Moves every day of a session by the same number of days. Times, venue and trainer stay.
create function academy_v2_private.move_session(p_session_id uuid, p_start_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  block_row academy_v2.session_schedule_blocks%rowtype;
  shift interval;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if session_row.status not in ('scheduled', 'open') then
    raise exception 'Only a scheduled or open session can be changed' using errcode = '23514';
  end if;
  if p_start_date is null or p_start_date = (session_row.starts_at at time zone session_row.timezone)::date then
    raise exception 'Choose a different first day' using errcode = '23514';
  end if;
  shift := make_interval(days => p_start_date - (session_row.starts_at at time zone session_row.timezone)::date);
  for block_row in
    select * from academy_v2.session_schedule_blocks where session_id = p_session_id order by starts_at
  loop
    perform academy_v2_private.validate_schedule_block(
      session_row.id, block_row.id, session_row.course_id, session_row.learning_type, block_row.trainer_id,
      block_row.venue_id, block_row.room_id, block_row.starts_at + shift, block_row.ends_at + shift, session_row.capacity
    );
  end loop;
  update academy_v2.session_schedule_blocks
  set starts_at = starts_at + shift, ends_at = ends_at + shift
  where session_id = p_session_id;
  update academy_v2.sessions
  set go_status = 'pending', go_decided_by = null, go_decided_at = null, go_reason = null
  where id = p_session_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.moved', 'session', p_session_id::text,
    jsonb_build_object('from', session_row.starts_at, 'first_day', p_start_date, 'go_reset', true));
end;
$$;

revoke all on function academy_v2_private.move_session(uuid, date) from public, anon;
grant execute on function academy_v2_private.move_session(uuid, date) to authenticated;
create function academy_v2.move_session(p_session_id uuid, p_start_date date)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.move_session(p_session_id, p_start_date); $$;
revoke all on function academy_v2.move_session(uuid, date) from public, anon;
grant execute on function academy_v2.move_session(uuid, date) to authenticated;

-- "Makati Office" and "Cebu" on the 2027 calendar are locations with several training rooms.
-- Up to three classes run there at the same time, so a clash check on the venue alone
-- would block every date correction.
alter table academy_v2.venues add column shared_location boolean not null default false;
comment on column academy_v2.venues.shared_location is 'Several sessions can run here at the same time';
update academy_v2.venues set shared_location = true where name in ('Makati Office', 'Cebu');

create or replace function academy_v2_private.validate_schedule_block(p_session_id uuid, p_block_id uuid, p_course_id uuid, p_learning_type text, p_trainer_id uuid, p_venue_id uuid, p_room_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_capacity integer)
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
