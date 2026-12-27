-- Wave 13B (W13-012). One single-use survey link per eligible participant, answers stored without any person.
-- Additive: one new table, new functions, replaced function bodies, one narrower read rule. No row changes.
--
-- How a link and an answer stay apart:
--   * survey_invitations knows the person and whether the link was used. It never holds an answer.
--   * survey_responses knows the session and the answer. It holds no person, no link and only a date.
--   * The link itself is stored as a SHA-256 value. Staff see it once, when it is made.
--   * No audit entry is written when somebody answers.
--   * Results open when the survey is closed and at least three people answered. After that it stays closed,
--     so nobody compares results before and after one more answer.
-- Limit: a database administrator with direct access to the server files or the web server log is not covered.

create table if not exists academy_v2.survey_invitations (
  participant_id uuid primary key references academy_v2.participants(id),
  session_id uuid not null references academy_v2.sessions(id),
  token_hash text not null unique,
  is_used boolean not null default false,
  issued_by uuid not null references academy_v2.profiles(id),
  issued_on date not null default (now() at time zone 'Asia/Manila')::date
);
create index if not exists survey_invitations_session_idx on academy_v2.survey_invitations(session_id);
create index if not exists survey_invitations_issued_by_idx on academy_v2.survey_invitations(issued_by);
alter table academy_v2.survey_invitations enable row level security;
alter table academy_v2.survey_invitations force row level security;
revoke all on academy_v2.survey_invitations from public, anon, authenticated;
comment on table academy_v2.survey_invitations is 'Who holds a survey link and whether it was used. No read access for any role: functions return counts and holders.';

create or replace function academy_v2_private.survey_token_hash(p_token uuid)
returns text language sql immutable strict set search_path to '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8')), 'hex');
$$;

create or replace function academy_v2_private.survey_eligible(p_participant academy_v2.participants)
returns boolean language sql immutable set search_path to '' as $$
  select p_participant.status not in ('waitlisted', 'cancelled', 'transferred', 'no_show') and p_participant.attendance_status <> 'absent';
$$;

-- Results open once the survey is closed (or past its date) with at least three answers.
create or replace function academy_v2_private.survey_results_open(p_session_id uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from academy_v2.session_evaluations e
      where e.session_id = p_session_id
        and (e.survey_status <> 'open' or e.closes_on < (now() at time zone 'Asia/Manila')::date))
    and (select count(*) from academy_v2.survey_responses r where r.session_id = p_session_id) >= 3;
$$;

alter policy survey_responses_scoped_read on academy_v2.survey_responses
  using ((select academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[]))
    and academy_v2_private.survey_results_open(session_id));

-- Makes a link for every eligible person who has none. The links are returned once and never again.
create or replace function academy_v2_private.issue_survey_links(p_session_id uuid)
returns table (participant_id uuid, token uuid) language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  evaluation academy_v2.session_evaluations%rowtype;
  person academy_v2.participants%rowtype;
  made integer := 0;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into evaluation from academy_v2.session_evaluations e where e.session_id = p_session_id for update;
  if evaluation.session_id is null or evaluation.survey_status <> 'open' or evaluation.closes_on < (now() at time zone 'Asia/Manila')::date then
    raise exception 'Open the survey before you make links' using errcode = '23514';
  end if;
  for person in
    select p.* from academy_v2.participants p
    where p.session_id = p_session_id and academy_v2_private.survey_eligible(p)
      and not exists (select 1 from academy_v2.survey_invitations i where i.participant_id = p.id)
    order by p.participant_number
  loop
    participant_id := person.id;
    token := gen_random_uuid();
    insert into academy_v2.survey_invitations(participant_id, session_id, token_hash, issued_by)
    values (person.id, p_session_id, academy_v2_private.survey_token_hash(token), actor);
    made := made + 1;
    return next;
  end loop;
  if made = 0 then
    raise exception 'Every eligible participant already has a link. Replace a lost link instead' using errcode = '23514';
  end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'survey.links_issued', 'session_evaluation', p_session_id::text, jsonb_build_object('links', made));
end;
$$;

-- A lost link gets a new one. The old link stops working at once.
create or replace function academy_v2_private.replace_survey_link(p_participant_id uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  invitation academy_v2.survey_invitations%rowtype;
  new_token uuid := gen_random_uuid();
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into invitation from academy_v2.survey_invitations where participant_id = p_participant_id for update;
  if invitation.participant_id is null then raise exception 'This person has no survey link yet' using errcode = 'P0002'; end if;
  if not exists (select 1 from academy_v2.session_evaluations e where e.session_id = invitation.session_id
    and e.survey_status = 'open' and e.closes_on >= (now() at time zone 'Asia/Manila')::date) then
    raise exception 'This survey is closed' using errcode = '23514';
  end if;
  if invitation.is_used then raise exception 'This link was used already, so it is not replaced' using errcode = '23514'; end if;
  update academy_v2.survey_invitations
  set token_hash = academy_v2_private.survey_token_hash(new_token), issued_by = actor, issued_on = (now() at time zone 'Asia/Manila')::date
  where participant_id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'survey.link_replaced', 'session_evaluation', invitation.session_id::text, jsonb_build_object('participant_id', p_participant_id));
  return new_token;
end;
$$;

-- Counts per session. No names, so the page never says who answered.
create or replace function academy_v2_private.survey_progress()
returns table (session_id uuid, eligible integer, links integer, answered integer, results_open boolean)
language sql stable security definer set search_path to '' as $$
  select e.session_id,
    (select count(*)::integer from academy_v2.participants p where p.session_id = e.session_id and academy_v2_private.survey_eligible(p)),
    (select count(*)::integer from academy_v2.survey_invitations i where i.session_id = e.session_id),
    (select count(*)::integer from academy_v2.survey_responses r where r.session_id = e.session_id),
    academy_v2_private.survey_results_open(e.session_id)
  from academy_v2.session_evaluations e
  where academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[]);
$$;

create or replace function academy_v2_private.survey_link_holders(p_session_id uuid)
returns table (participant_id uuid) language sql stable security definer set search_path to '' as $$
  select i.participant_id from academy_v2.survey_invitations i
  where i.session_id = p_session_id and academy_v2_private.has_role(array['administrator', 'operations']::text[]);
$$;

create or replace function academy_v2.issue_survey_links(p_session_id uuid)
returns table (participant_id uuid, token uuid) language sql security invoker set search_path to '' as $$ select * from academy_v2_private.issue_survey_links(p_session_id); $$;
create or replace function academy_v2.replace_survey_link(p_participant_id uuid)
returns uuid language sql security invoker set search_path to '' as $$ select academy_v2_private.replace_survey_link(p_participant_id); $$;
create or replace function academy_v2.survey_progress()
returns table (session_id uuid, eligible integer, links integer, answered integer, results_open boolean)
language sql stable security invoker set search_path to '' as $$ select * from academy_v2_private.survey_progress(); $$;
create or replace function academy_v2.survey_link_holders(p_session_id uuid)
returns table (participant_id uuid) language sql stable security invoker set search_path to '' as $$ select * from academy_v2_private.survey_link_holders(p_session_id); $$;

-- What the holder of a link sees. An unknown, replaced or no longer eligible link returns no row.
create or replace function academy_v2.get_survey_access(p_token uuid)
returns table (course_title text, trainer_name text, starts_at timestamptz, state text)
language sql stable security definer set search_path to '' as $$
  select c.title, t.name, s.starts_at,
    case when i.is_used then 'used'
      when e.survey_status = 'open' and e.closes_on >= (now() at time zone 'Asia/Manila')::date then 'open'
      else 'closed' end
  from academy_v2.survey_invitations i
  join academy_v2.participants p on p.id = i.participant_id and academy_v2_private.survey_eligible(p)
  join academy_v2.session_evaluations e on e.session_id = i.session_id
  join academy_v2.sessions s on s.id = i.session_id
  join academy_v2.courses c on c.id = s.course_id
  left join academy_v2.trainers t on t.id = s.trainer_id
  where i.token_hash = academy_v2_private.survey_token_hash(p_token);
$$;

create or replace function academy_v2.get_survey(p_token uuid)
returns table (course_title text, trainer_name text, starts_at timestamptz, is_open boolean)
language sql stable security definer set search_path to '' as $$
  select a.course_title, a.trainer_name, a.starts_at, a.state = 'open' from academy_v2.get_survey_access(p_token) a;
$$;

create or replace function academy_v2.submit_survey_response(p_token uuid, p_course integer, p_trainer integer, p_materials integer,
  p_logistics integer, p_recommend integer, p_liked text default null, p_improve text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare
  invitation academy_v2.survey_invitations%rowtype;
begin
  if num_nonnulls(p_course, p_trainer, p_materials, p_logistics, p_recommend) < 5
    or least(p_course, p_trainer, p_materials, p_logistics) < 1
    or greatest(p_course, p_trainer, p_materials, p_logistics) > 5
    or p_recommend not between 0 and 10
    or char_length(coalesce(p_liked, '')) > 1000 or char_length(coalesce(p_improve, '')) > 1000 then
    raise exception 'Answer every rating question' using errcode = '23514';
  end if;
  -- The lock makes a second, simultaneous answer wait, and then find the link used.
  select i.* into invitation from academy_v2.survey_invitations i
  join academy_v2.participants p on p.id = i.participant_id and academy_v2_private.survey_eligible(p)
  where i.token_hash = academy_v2_private.survey_token_hash(p_token) for update of i;
  if invitation.participant_id is null then raise exception 'This survey link does not work' using errcode = '23514'; end if;
  if invitation.is_used then raise exception 'This link was used already' using errcode = '23514'; end if;
  perform 1 from academy_v2.session_evaluations e
  where e.session_id = invitation.session_id and e.survey_status = 'open'
    and e.closes_on >= (now() at time zone 'Asia/Manila')::date for share;
  if not found then raise exception 'This survey is closed' using errcode = '23514'; end if;

  update academy_v2.survey_invitations set is_used = true where participant_id = invitation.participant_id;
  insert into academy_v2.survey_responses(session_id, course_rating, trainer_rating, materials_rating,
    logistics_rating, recommend_score, liked, improve)
  values (invitation.session_id, p_course, p_trainer, p_materials, p_logistics, p_recommend,
    nullif(btrim(p_liked), ''), nullif(btrim(p_improve), ''));
end;
$$;

-- Same rules as before, plus: a survey whose results are open is not reopened.
create or replace function academy_v2_private.keep_released_survey_closed()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if academy_v2_private.survey_results_open(old.session_id) then
    raise exception 'The results of this survey are open, so it stays closed' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists session_evaluations_keep_closed on academy_v2.session_evaluations;
create trigger session_evaluations_keep_closed before update of survey_status, closes_on on academy_v2.session_evaluations
  for each row when (new.survey_status = 'open') execute function academy_v2_private.keep_released_survey_closed();

revoke all on function academy_v2_private.survey_token_hash(uuid) from public, anon, authenticated;
revoke all on function academy_v2_private.survey_eligible(academy_v2.participants) from public, anon, authenticated;
revoke all on function academy_v2_private.keep_released_survey_closed() from public, anon, authenticated;
revoke all on function academy_v2_private.survey_results_open(uuid) from public, anon;
grant execute on function academy_v2_private.survey_results_open(uuid) to authenticated;
revoke all on function academy_v2_private.issue_survey_links(uuid), academy_v2.issue_survey_links(uuid),
  academy_v2_private.replace_survey_link(uuid), academy_v2.replace_survey_link(uuid),
  academy_v2_private.survey_progress(), academy_v2.survey_progress(),
  academy_v2_private.survey_link_holders(uuid), academy_v2.survey_link_holders(uuid) from public, anon;
grant execute on function academy_v2_private.issue_survey_links(uuid), academy_v2.issue_survey_links(uuid),
  academy_v2_private.replace_survey_link(uuid), academy_v2.replace_survey_link(uuid),
  academy_v2_private.survey_progress(), academy_v2.survey_progress(),
  academy_v2_private.survey_link_holders(uuid), academy_v2.survey_link_holders(uuid) to authenticated;
revoke all on function academy_v2.get_survey_access(uuid) from public;
grant execute on function academy_v2.get_survey_access(uuid) to anon, authenticated;
