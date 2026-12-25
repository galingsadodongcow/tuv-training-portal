-- Post-training survey and evaluation. Participants answer without an account, through
-- an unguessable link. Answers carry no name. Operations then records the evaluation.

create table academy_v2.session_evaluations (
  session_id uuid primary key references academy_v2.sessions(id) on delete restrict,
  survey_token uuid not null unique default gen_random_uuid(),
  survey_status text not null default 'closed' check (survey_status in ('open', 'closed')),
  closes_on date,
  opened_by uuid references academy_v2.profiles(id) on delete restrict,
  opened_at timestamptz,
  summary text check (summary is null or char_length(btrim(summary)) between 5 and 2000),
  follow_up text check (follow_up is null or char_length(btrim(follow_up)) between 3 and 2000),
  completed_by uuid references academy_v2.profiles(id) on delete restrict,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (survey_status = 'closed' or (closes_on is not null and opened_at is not null)),
  check ((completed_by is null) = (completed_at is null)),
  check (completed_at is null or (summary is not null and survey_status = 'closed'))
);

-- The date, not the time, keeps an answer from being matched to a person.
create table academy_v2.survey_responses (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references academy_v2.session_evaluations(session_id) on delete restrict,
  course_rating smallint not null check (course_rating between 1 and 5),
  trainer_rating smallint not null check (trainer_rating between 1 and 5),
  materials_rating smallint not null check (materials_rating between 1 and 5),
  logistics_rating smallint not null check (logistics_rating between 1 and 5),
  recommend_score smallint not null check (recommend_score between 0 and 10),
  liked text check (liked is null or char_length(liked) <= 1000),
  improve text check (improve is null or char_length(improve) <= 1000),
  submitted_on date not null default ((now() at time zone 'Asia/Manila')::date)
);

create index session_evaluations_opened_by_idx on academy_v2.session_evaluations(opened_by);
create index session_evaluations_completed_by_idx on academy_v2.session_evaluations(completed_by);
create index survey_responses_session_idx on academy_v2.survey_responses(session_id);
create trigger session_evaluations_set_updated_at before update on academy_v2.session_evaluations
for each row execute function academy_v2_private.set_updated_at();

alter table academy_v2.session_evaluations enable row level security;
alter table academy_v2.session_evaluations force row level security;
alter table academy_v2.survey_responses enable row level security;
alter table academy_v2.survey_responses force row level security;
revoke all on table academy_v2.session_evaluations, academy_v2.survey_responses from public, anon, authenticated;
grant select on table academy_v2.session_evaluations, academy_v2.survey_responses to authenticated;

create policy session_evaluations_scoped_read on academy_v2.session_evaluations
for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[])));
create policy survey_responses_scoped_read on academy_v2.survey_responses
for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[])));

create function academy_v2_private.set_session_survey(p_session_id uuid, p_action text, p_closes_on date default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  session_status text;
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select s.status into session_status from academy_v2.sessions s where s.id = p_session_id;
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;

  if p_action = 'open' then
    if session_status not in ('in_progress', 'completed') then
      raise exception 'Open the survey once the session has started' using errcode = '23514';
    end if;
    if p_closes_on is null or p_closes_on < today or p_closes_on > today + 90 then
      raise exception 'Choose a closing date within the next 90 days' using errcode = '23514';
    end if;
    insert into academy_v2.session_evaluations(session_id) values (p_session_id) on conflict (session_id) do nothing;
    update academy_v2.session_evaluations
    set survey_status = 'open', closes_on = p_closes_on, opened_by = actor, opened_at = now()
    where session_id = p_session_id and completed_at is null;
    if not found then
      raise exception 'This evaluation is complete, so its survey stays closed' using errcode = '23514';
    end if;
  elsif p_action = 'close' then
    update academy_v2.session_evaluations set survey_status = 'closed'
    where session_id = p_session_id and survey_status = 'open';
    if not found then
      raise exception 'This survey is not open' using errcode = '23514';
    end if;
  else
    raise exception 'Unsupported survey action' using errcode = '23514';
  end if;

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'survey.' || p_action, 'session_evaluation', p_session_id::text,
    jsonb_build_object('closes_on', p_closes_on));
end;
$$;

create function academy_v2_private.complete_session_evaluation(p_session_id uuid, p_summary text, p_follow_up text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if not exists (select 1 from academy_v2.sessions s where s.id = p_session_id and s.status = 'completed') then
    raise exception 'Complete the session before its evaluation' using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_summary, ''))) not between 5 and 2000 then
    raise exception 'Enter a summary of 5 to 2000 characters' using errcode = '23514';
  end if;
  insert into academy_v2.session_evaluations(session_id) values (p_session_id) on conflict (session_id) do nothing;
  update academy_v2.session_evaluations
  set survey_status = 'closed', summary = btrim(p_summary), follow_up = nullif(btrim(p_follow_up), ''),
      completed_by = actor, completed_at = now()
  where session_id = p_session_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'evaluation.completed', 'session_evaluation', p_session_id::text, '{}'::jsonb);
end;
$$;

revoke all on function academy_v2_private.set_session_survey(uuid, text, date) from public, anon;
revoke all on function academy_v2_private.complete_session_evaluation(uuid, text, text) from public, anon;
grant execute on function academy_v2_private.set_session_survey(uuid, text, date) to authenticated;
grant execute on function academy_v2_private.complete_session_evaluation(uuid, text, text) to authenticated;

create function academy_v2.set_session_survey(p_session_id uuid, p_action text, p_closes_on date default null)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_session_survey(p_session_id, p_action, p_closes_on); $$;
create function academy_v2.complete_session_evaluation(p_session_id uuid, p_summary text, p_follow_up text default null)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.complete_session_evaluation(p_session_id, p_summary, p_follow_up); $$;
revoke all on function academy_v2.set_session_survey(uuid, text, date) from public, anon;
revoke all on function academy_v2.complete_session_evaluation(uuid, text, text) from public, anon;
grant execute on function academy_v2.set_session_survey(uuid, text, date) to authenticated;
grant execute on function academy_v2.complete_session_evaluation(uuid, text, text) to authenticated;

-- The only two functions open to visitors without an account. Both need the survey token
-- and run as definer here, so visitors get no access to tables or the private schema.
create function academy_v2.get_survey(p_token uuid)
returns table (course_title text, trainer_name text, starts_at timestamptz, is_open boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.title, t.name, s.starts_at,
    e.survey_status = 'open' and e.closes_on >= (now() at time zone 'Asia/Manila')::date
  from academy_v2.session_evaluations e
  join academy_v2.sessions s on s.id = e.session_id
  join academy_v2.courses c on c.id = s.course_id
  join academy_v2.trainers t on t.id = s.trainer_id
  where e.survey_token = p_token;
$$;

create function academy_v2.submit_survey_response(
  p_token uuid, p_course integer, p_trainer integer, p_materials integer, p_logistics integer,
  p_recommend integer, p_liked text default null, p_improve text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  evaluation academy_v2.session_evaluations%rowtype;
  seats integer;
begin
  -- The lock keeps simultaneous answers from passing the seat limit.
  select * into evaluation from academy_v2.session_evaluations where survey_token = p_token for update;
  if not found or evaluation.survey_status <> 'open'
    or evaluation.closes_on < (now() at time zone 'Asia/Manila')::date then
    raise exception 'This survey is closed' using errcode = '23514';
  end if;
  if num_nonnulls(p_course, p_trainer, p_materials, p_logistics, p_recommend) < 5
    or least(p_course, p_trainer, p_materials, p_logistics) < 1
    or greatest(p_course, p_trainer, p_materials, p_logistics) > 5
    or p_recommend not between 0 and 10
    or char_length(coalesce(p_liked, '')) > 1000 or char_length(coalesce(p_improve, '')) > 1000 then
    raise exception 'Answer every rating question' using errcode = '23514';
  end if;
  select count(*) into seats from academy_v2.participants p
  where p.session_id = evaluation.session_id
    and p.status not in ('waitlisted', 'cancelled', 'transferred', 'no_show');
  if (select count(*) from academy_v2.survey_responses r where r.session_id = evaluation.session_id) >= seats then
    raise exception 'This survey already has an answer for every participant' using errcode = '23514';
  end if;
  insert into academy_v2.survey_responses(session_id, course_rating, trainer_rating, materials_rating,
    logistics_rating, recommend_score, liked, improve)
  values (evaluation.session_id, p_course, p_trainer, p_materials, p_logistics, p_recommend,
    nullif(btrim(p_liked), ''), nullif(btrim(p_improve), ''));
end;
$$;

revoke all on function academy_v2.get_survey(uuid) from public;
revoke all on function academy_v2.submit_survey_response(uuid, integer, integer, integer, integer, integer, text, text) from public;
grant usage on schema academy_v2 to anon;
grant execute on function academy_v2.get_survey(uuid) to anon, authenticated;
grant execute on function academy_v2.submit_survey_response(uuid, integer, integer, integer, integer, integer, text, text) to anon, authenticated;

comment on table academy_v2.session_evaluations is 'Survey link and Operations evaluation, one per session';
comment on table academy_v2.survey_responses is 'Anonymous participant answers; never linked to a participant record';
