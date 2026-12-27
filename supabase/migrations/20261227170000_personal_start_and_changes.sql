-- Wave 13C (W13-028, W13-049): a start page per person, and what changed for Marketing since the last visit.
-- Additive: one table and four functions. No existing row or function changes.

create table academy_v2.user_preferences (
  profile_id uuid primary key references academy_v2.profiles(id) on delete cascade,
  start_page text check (start_page is null or start_page ~ '^/[a-z][a-z-]{1,40}$'),
  -- Last time the person opened Marketing, and the end of the visit before this one.
  marketing_seen_at timestamptz,
  marketing_since timestamptz,
  updated_at timestamptz not null default now()
);
alter table academy_v2.user_preferences enable row level security;
alter table academy_v2.user_preferences force row level security;
revoke all on academy_v2.user_preferences from public, anon, authenticated;
grant select on academy_v2.user_preferences to authenticated;
create policy user_preferences_own_read on academy_v2.user_preferences
  for select to authenticated using (profile_id = (select auth.uid()));

-- A start page is a convenience. It opens no page: the page itself still checks the role.
create or replace function academy_v2_private.set_start_page(p_path text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
begin
  if not exists (select 1 from academy_v2.profiles where id = actor and is_active) then
    raise exception using errcode = '42501', message = 'An active account is required.';
  end if;
  insert into academy_v2.user_preferences(profile_id, start_page) values (actor, nullif(btrim(p_path), ''))
  on conflict (profile_id) do update set start_page = excluded.start_page, updated_at = now();
end;
$$;

-- Marks this visit and returns the end of the visit before it. A break of four hours starts a new visit,
-- so a reload or a return after lunch keeps the same list on screen.
create or replace function academy_v2_private.marketing_visit()
returns timestamptz language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  answer timestamptz;
begin
  if not exists (select 1 from academy_v2.profiles where id = actor and is_active) then
    return null;
  end if;
  insert into academy_v2.user_preferences as mine (profile_id, marketing_seen_at) values (actor, now())
  on conflict (profile_id) do update set
    marketing_since = case when mine.marketing_seen_at < now() - interval '4 hours' then mine.marketing_seen_at else mine.marketing_since end,
    marketing_seen_at = now()
  returning marketing_since into answer;
  return answer;
end;
$$;

-- Session events and requests that matter to Marketing. Public sessions only, no participant names.
-- One line per session and kind of change. Marketing, management and audit read it.
create or replace function academy_v2_private.marketing_changes(p_since timestamptz)
returns table(occurred_at timestamptz, change text, session_id uuid, request_id uuid, record_number bigint, title text, starts_at timestamptz, was_at timestamptz, amount integer, note text, actor_name text)
language sql stable security definer set search_path to '' as $$
  with allowed as (
    select (select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])) as yes
  ), start as (
    select greatest(p_since, now() - interval '90 days') as at
  ), events as (
    select e.id, e.occurred_at, e.actor_id, e.details, e.reason, e.entity_id::uuid as session_id,
      case e.action when 'session.rescheduled' then 'moved' when 'session.moved' then 'moved' when 'session.published' then 'published'
        when 'session.draft' then 'unpublished' when 'session.closed' then 'closed' when 'session.cancelled' then 'cancelled'
        when 'session.no_go' then 'no_go' when 'session.go' then 'go' else 'venue_seats' end as change
    from academy_v2.audit_events e, start
    where (select yes from allowed) and e.entity_type = 'session' and e.occurred_at > start.at
      and e.action in ('session.rescheduled', 'session.moved', 'session.published', 'session.draft', 'session.closed', 'session.cancelled', 'session.no_go', 'session.go', 'session.venue_seats_changed')
  ), latest as (
    select distinct on (events.session_id, events.change) events.*,
      (select (f.details->>'from')::timestamptz from events f where f.session_id = events.session_id and f.change = 'moved' and f.details ? 'from' order by f.id limit 1) as was_at
    from events order by events.session_id, events.change, events.id desc
  ), seats as (
    select p.session_id, max(e.occurred_at) as occurred_at,
      count(*) filter (where e.action = 'participant.registered')::integer as added,
      count(*) filter (where e.action = 'participant.cancelled')::integer as removed
    from academy_v2.audit_events e
    join start on true
    join academy_v2.participants p on p.id = e.entity_id::uuid
    where (select yes from allowed) and e.entity_type = 'participant' and e.occurred_at > start.at and e.action in ('participant.registered', 'participant.cancelled')
    group by p.session_id
  )
  select l.occurred_at, l.change, s.id, null::uuid, s.session_number, c.title, s.starts_at, case when l.change = 'moved' then l.was_at end, null::integer,
    case when l.change = 'cancelled' then s.cancellation_reason else l.reason end, a.full_name
  from latest l join academy_v2.sessions s on s.id = l.session_id join academy_v2.courses c on c.id = s.course_id left join academy_v2.profiles a on a.id = l.actor_id
  where s.offering_type = 'public' and (s.publication_status <> 'draft' or l.change = 'unpublished')
  union all
  select q.occurred_at, 'enrollment', s.id, null, s.session_number, c.title, s.starts_at, null, q.added - q.removed, format('%s registered, %s cancelled', q.added, q.removed), null
  from seats q join academy_v2.sessions s on s.id = q.session_id join academy_v2.courses c on c.id = s.course_id
  where s.offering_type = 'public' and s.publication_status <> 'draft' and s.status <> 'cancelled'
  union all
  -- A session change already has its own line, so only requests of a person are added.
  select r.created_at, 'request', null, r.id, r.request_number, r.title, null, null, null, null, a.full_name
  from academy_v2.marketing_requests r join start on true left join academy_v2.profiles a on a.id = r.requested_by
  where (select yes from allowed) and r.created_at > start.at and r.origin = 'person'
  order by 1 desc
  limit 500;
$$;

create or replace function academy_v2.set_start_page(p_path text) returns void language sql security invoker set search_path to '' as $$ select academy_v2_private.set_start_page(p_path) $$;
create or replace function academy_v2.marketing_visit() returns timestamptz language sql security invoker set search_path to '' as $$ select academy_v2_private.marketing_visit() $$;
create or replace function academy_v2.marketing_changes(p_since timestamptz)
returns table(occurred_at timestamptz, change text, session_id uuid, request_id uuid, record_number bigint, title text, starts_at timestamptz, was_at timestamptz, amount integer, note text, actor_name text)
language sql stable security invoker set search_path to '' as $$ select * from academy_v2_private.marketing_changes(p_since) $$;

revoke all on function academy_v2_private.set_start_page(text), academy_v2_private.marketing_visit(), academy_v2_private.marketing_changes(timestamptz),
  academy_v2.set_start_page(text), academy_v2.marketing_visit(), academy_v2.marketing_changes(timestamptz) from public, anon;
grant execute on function academy_v2_private.set_start_page(text), academy_v2_private.marketing_visit(), academy_v2_private.marketing_changes(timestamptz),
  academy_v2.set_start_page(text), academy_v2.marketing_visit(), academy_v2.marketing_changes(timestamptz) to authenticated;
