-- Marketing workspace. Administrators run marketing: they record what is live in PIMCore
-- (products) and Docebo (sessions), and answer requests from Sales and Operations.
-- These are manual records. The portal does not connect to either system.

create table academy_v2.course_webshop (
  course_id uuid primary key references academy_v2.courses(id) on delete restrict,
  pimcore_id text check (pimcore_id is null or char_length(btrim(pimcore_id)) between 1 and 80),
  is_live boolean not null default false,
  updated_by uuid not null references academy_v2.profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  check (not is_live or pimcore_id is not null)
);

create table academy_v2.session_webshop (
  session_id uuid primary key references academy_v2.sessions(id) on delete restrict,
  docebo_id text check (docebo_id is null or char_length(btrim(docebo_id)) between 1 and 80),
  is_live boolean not null default false,
  -- Start time when marked live, so a later reschedule shows as out of date.
  listed_starts_at timestamptz,
  updated_by uuid not null references academy_v2.profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  check (not is_live or (docebo_id is not null and listed_starts_at is not null))
);

create table academy_v2.marketing_requests (
  id uuid primary key default gen_random_uuid(),
  request_number bigint generated always as identity unique,
  kind text not null check (kind in ('campaign', 'social_post', 'email', 'design', 'webshop', 'other')),
  title text not null check (char_length(btrim(title)) between 5 and 160),
  details text check (details is null or char_length(btrim(details)) between 1 and 2000),
  needed_by date not null,
  status text not null default 'new' check (status in ('new', 'in_progress', 'done', 'declined', 'cancelled')),
  response_note text check (response_note is null or char_length(btrim(response_note)) between 1 and 1000),
  version integer not null default 1,
  requested_by uuid not null references academy_v2.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'declined' or response_note is not null)
);

create index course_webshop_updated_by_idx on academy_v2.course_webshop(updated_by);
create index session_webshop_updated_by_idx on academy_v2.session_webshop(updated_by);
create index marketing_requests_requested_by_idx on academy_v2.marketing_requests(requested_by);
create index marketing_requests_status_needed_idx on academy_v2.marketing_requests(status, needed_by);
create trigger marketing_requests_set_updated_at before update on academy_v2.marketing_requests
for each row execute function academy_v2_private.set_updated_at();

alter table academy_v2.course_webshop enable row level security;
alter table academy_v2.course_webshop force row level security;
alter table academy_v2.session_webshop enable row level security;
alter table academy_v2.session_webshop force row level security;
alter table academy_v2.marketing_requests enable row level security;
alter table academy_v2.marketing_requests force row level security;
revoke all on table academy_v2.course_webshop, academy_v2.session_webshop, academy_v2.marketing_requests from public, anon, authenticated;
grant select on table academy_v2.course_webshop, academy_v2.session_webshop, academy_v2.marketing_requests to authenticated;

create policy course_webshop_read on academy_v2.course_webshop for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
create policy session_webshop_read on academy_v2.session_webshop for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
create policy marketing_requests_read on academy_v2.marketing_requests for select to authenticated
using (
  (select academy_v2_private.has_role(array['administrator', 'manager', 'auditor']::text[]))
  or (requested_by = (select auth.uid())
    and (select academy_v2_private.has_role(array['operations', 'sales']::text[])))
);

create function academy_v2_private.set_course_webshop(p_course_id uuid, p_pimcore_id text, p_is_live boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  clean_id text := nullif(btrim(p_pimcore_id), '');
begin
  if actor is null or not academy_v2_private.has_role(array['administrator']::text[]) then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  if not exists (select 1 from academy_v2.courses c where c.id = p_course_id) then
    raise exception 'Course not found' using errcode = 'P0002';
  end if;
  if coalesce(p_is_live, false) and clean_id is null then
    raise exception 'Enter the PIMCore product ID first' using errcode = '23514';
  end if;
  insert into academy_v2.course_webshop(course_id, pimcore_id, is_live, updated_by)
  values (p_course_id, clean_id, coalesce(p_is_live, false), actor)
  on conflict (course_id) do update
  set pimcore_id = excluded.pimcore_id, is_live = excluded.is_live, updated_by = actor, updated_at = now();
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'webshop.product_updated', 'course', p_course_id::text,
    jsonb_build_object('pimcore_id', clean_id, 'is_live', coalesce(p_is_live, false)));
end;
$$;

create function academy_v2_private.set_session_webshop(p_session_id uuid, p_docebo_id text, p_is_live boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  clean_id text := nullif(btrim(p_docebo_id), '');
  session_row academy_v2.sessions%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator']::text[]) then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for share;
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;
  if coalesce(p_is_live, false) then
    if clean_id is null then
      raise exception 'Enter the Docebo session ID first' using errcode = '23514';
    end if;
    if session_row.offering_type <> 'public' or session_row.publication_status <> 'published'
      or session_row.status not in ('scheduled', 'open') then
      raise exception 'Operations must publish this public session first' using errcode = '23514';
    end if;
  end if;
  insert into academy_v2.session_webshop(session_id, docebo_id, is_live, listed_starts_at, updated_by)
  values (p_session_id, clean_id, coalesce(p_is_live, false), case when p_is_live then session_row.starts_at end, actor)
  on conflict (session_id) do update
  set docebo_id = excluded.docebo_id, is_live = excluded.is_live, listed_starts_at = excluded.listed_starts_at,
      updated_by = actor, updated_at = now();
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'webshop.session_updated', 'session', p_session_id::text,
    jsonb_build_object('docebo_id', clean_id, 'is_live', coalesce(p_is_live, false)));
end;
$$;

create function academy_v2_private.create_marketing_request(p_kind text, p_title text, p_needed_by date, p_details text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_id uuid;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations', 'sales']::text[]) then
    raise exception 'Sales or Operations access required' using errcode = '42501';
  end if;
  if p_needed_by is null or p_needed_by < (now() at time zone 'Asia/Manila')::date then
    raise exception 'Choose a date from today onward' using errcode = '23514';
  end if;
  insert into academy_v2.marketing_requests(kind, title, details, needed_by, requested_by)
  values (p_kind, btrim(p_title), nullif(btrim(p_details), ''), p_needed_by, actor)
  returning id into request_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'marketing_request.created', 'marketing_request', request_id::text, jsonb_build_object('kind', p_kind));
  return request_id;
end;
$$;

create function academy_v2_private.transition_marketing_request(p_request_id uuid, p_status text, p_version integer, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.marketing_requests%rowtype;
  clean_note text := nullif(btrim(p_note), '');
  is_marketing boolean := academy_v2_private.has_role(array['administrator']::text[]);
begin
  select * into request_row from academy_v2.marketing_requests where id = p_request_id for update;
  if actor is null or not (is_marketing or (request_row.requested_by is not distinct from actor
    and academy_v2_private.has_role(array['operations', 'sales']::text[]))) then
    raise exception 'Request not found or access denied' using errcode = '42501';
  end if;
  if request_row.id is null then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if p_status = 'cancelled' then
    if request_row.requested_by <> actor then
      raise exception 'Only the requester cancels a request' using errcode = '42501';
    end if;
  elsif not is_marketing then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  if request_row.version is distinct from p_version then
    raise exception 'This request changed after you opened the page. Review it again' using errcode = '23514';
  end if;
  if not ((request_row.status = 'new' and p_status in ('in_progress', 'done', 'declined', 'cancelled'))
    or (request_row.status = 'in_progress' and p_status in ('done', 'declined'))) then
    raise exception 'This request is not ready for that step' using errcode = '23514';
  end if;
  if p_status = 'declined' and clean_note is null then
    raise exception 'Explain why you decline this request' using errcode = '23514';
  end if;
  update academy_v2.marketing_requests
  set status = p_status, response_note = coalesce(clean_note, response_note), version = version + 1
  where id = p_request_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'marketing_request.' || p_status, 'marketing_request', p_request_id::text, clean_note,
    jsonb_build_object('from_status', request_row.status));
end;
$$;

revoke all on function academy_v2_private.set_course_webshop(uuid, text, boolean) from public, anon;
revoke all on function academy_v2_private.set_session_webshop(uuid, text, boolean) from public, anon;
revoke all on function academy_v2_private.create_marketing_request(text, text, date, text) from public, anon;
revoke all on function academy_v2_private.transition_marketing_request(uuid, text, integer, text) from public, anon;
grant execute on function academy_v2_private.set_course_webshop(uuid, text, boolean) to authenticated;
grant execute on function academy_v2_private.set_session_webshop(uuid, text, boolean) to authenticated;
grant execute on function academy_v2_private.create_marketing_request(text, text, date, text) to authenticated;
grant execute on function academy_v2_private.transition_marketing_request(uuid, text, integer, text) to authenticated;

create function academy_v2.set_course_webshop(p_course_id uuid, p_pimcore_id text, p_is_live boolean)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_course_webshop(p_course_id, p_pimcore_id, p_is_live); $$;
create function academy_v2.set_session_webshop(p_session_id uuid, p_docebo_id text, p_is_live boolean)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_session_webshop(p_session_id, p_docebo_id, p_is_live); $$;
create function academy_v2.create_marketing_request(p_kind text, p_title text, p_needed_by date, p_details text default null)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.create_marketing_request(p_kind, p_title, p_needed_by, p_details); $$;
create function academy_v2.transition_marketing_request(p_request_id uuid, p_status text, p_version integer, p_note text default null)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.transition_marketing_request(p_request_id, p_status, p_version, p_note); $$;
revoke all on function academy_v2.set_course_webshop(uuid, text, boolean) from public, anon;
revoke all on function academy_v2.set_session_webshop(uuid, text, boolean) from public, anon;
revoke all on function academy_v2.create_marketing_request(text, text, date, text) from public, anon;
revoke all on function academy_v2.transition_marketing_request(uuid, text, integer, text) from public, anon;
grant execute on function academy_v2.set_course_webshop(uuid, text, boolean) to authenticated;
grant execute on function academy_v2.set_session_webshop(uuid, text, boolean) to authenticated;
grant execute on function academy_v2.create_marketing_request(text, text, date, text) to authenticated;
grant execute on function academy_v2.transition_marketing_request(uuid, text, integer, text) to authenticated;

comment on table academy_v2.course_webshop is 'Manual record of the PIMCore product for a course';
comment on table academy_v2.session_webshop is 'Manual record of the Docebo listing for a public session';
comment on table academy_v2.marketing_requests is 'Requests from Sales and Operations to Marketing';
