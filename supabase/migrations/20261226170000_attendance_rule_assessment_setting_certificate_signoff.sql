-- Three rules confirmed by the business on 2026-12-26.
--
-- 1. A participant needs to attend all training days. Partial attendance no longer
--    makes a participant ready for a certificate.
-- 2. A course says if it has an assessment. For such a course a present participant
--    needs a passed or failed result, and "not required" is refused.
-- 3. Operations prepares the certificates of a completed session and asks for sign-off.
--    A manager (Business Owner or Operations Manager) signs. Only then are certificates issued.
--    A changed outcome after the request withdraws the sign-off, so the manager signs what is issued.
--
-- Nothing here changes who records attendance or who issues a certificate.

-- 2. Assessment setting. Every course starts without one. Setup turns it on per course.
alter table academy_v2.courses
  add column if not exists assessment_required boolean not null default false;
comment on column academy_v2.courses.assessment_required is
  'True when the course ends with an assessment. Attendance then needs a passed or failed result.';

-- 3. Sign-off record, one per session.
create table academy_v2.session_certificate_signoffs (
  session_id uuid primary key references academy_v2.sessions(id) on delete cascade,
  requested_at timestamptz not null default now(),
  requested_by uuid not null references academy_v2.profiles(id),
  signed_at timestamptz,
  signed_by uuid references academy_v2.profiles(id),
  constraint session_certificate_signoffs_signed_check check ((signed_at is null) = (signed_by is null))
);
comment on table academy_v2.session_certificate_signoffs is
  'Sign-off of a session''s certificates by a manager. Written only through the functions below.';

alter table academy_v2.session_certificate_signoffs enable row level security;
revoke all on academy_v2.session_certificate_signoffs from public, anon, authenticated;
grant select on academy_v2.session_certificate_signoffs to authenticated;
-- Visible with the session: the sessions read rules decide.
create policy session_certificate_signoffs_scoped_read on academy_v2.session_certificate_signoffs
  for select to authenticated
  using (session_id in (select s.id from academy_v2.sessions s));

-- 1 and 2. Outcome rule. Same checks as before, with the two rule changes marked.
create or replace function academy_v2_private.record_participant_outcome(
  p_participant_id uuid,
  p_attendance_status text,
  p_attended_minutes integer,
  p_assessment_status text,
  p_assessment_score numeric default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
  session_row academy_v2.sessions%rowtype;
  course_has_assessment boolean;
  next_participant_status text;
  next_certificate_status text;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into participant_row from academy_v2.participants where id = p_participant_id for update;
  if participant_row.id is null or participant_row.status not in ('registered', 'confirmed', 'completed', 'no_show') then
    raise exception 'Participant outcome cannot be recorded in the current status' using errcode = '23514';
  end if;
  select * into session_row from academy_v2.sessions where id = participant_row.session_id;
  if session_row.status not in ('in_progress', 'completed') then
    raise exception 'Start the session before recording participant outcomes' using errcode = '23514';
  end if;
  if p_attendance_status not in ('present', 'partial', 'absent') then raise exception 'Choose a final attendance status' using errcode = '23514'; end if;
  if p_attended_minutes is null or p_attended_minutes < 0 or p_attended_minutes > extract(epoch from (session_row.ends_at - session_row.starts_at)) / 60 then
    raise exception 'Attended minutes must fit within the session duration' using errcode = '23514';
  end if;
  if p_attendance_status = 'absent' and p_attended_minutes <> 0 then raise exception 'Absent participants must have zero attended minutes' using errcode = '23514'; end if;
  if p_assessment_status not in ('not_required', 'passed', 'failed') then raise exception 'Choose a final assessment status' using errcode = '23514'; end if;
  if p_assessment_score is not null and (p_assessment_score < 0 or p_assessment_score > 100) then raise exception 'Assessment score must be between 0 and 100' using errcode = '23514'; end if;
  if p_attendance_status = 'absent' and p_assessment_status = 'passed' then raise exception 'An absent participant cannot pass the assessment' using errcode = '23514'; end if;

  -- Rule 2: a course with an assessment needs a result for everyone who attended.
  select c.assessment_required into course_has_assessment from academy_v2.courses c where c.id = session_row.course_id;
  if coalesce(course_has_assessment, false) and p_attendance_status <> 'absent' and p_assessment_status = 'not_required' then
    raise exception 'This course has an assessment. Choose passed or failed' using errcode = '23514';
  end if;

  next_participant_status := case when p_attendance_status = 'absent' then 'no_show' else 'completed' end;
  -- Rule 1: only full attendance leads to a certificate. Before, partial attendance did too.
  next_certificate_status := case
    when p_attendance_status = 'present' and p_assessment_status in ('not_required', 'passed') then 'eligible'
    else 'not_eligible'
  end;
  update academy_v2.participants set status = next_participant_status,
    attendance_status = p_attendance_status, attended_minutes = p_attended_minutes,
    assessment_status = p_assessment_status, assessment_score = p_assessment_score,
    certificate_status = case when certificate_status in ('issued', 'revoked') then certificate_status else next_certificate_status end
  where id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.outcome_recorded', 'participant', p_participant_id::text,
    jsonb_build_object('attendance_status', p_attendance_status, 'assessment_status', p_assessment_status,
      'certificate_status', next_certificate_status));

  -- A management decision covered the outcome as it was. A change clears it.
  delete from academy_v2.participant_certificate_decisions where participant_id = p_participant_id;
  if found then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'participant.partial_certificate_withdrawn', 'participant', p_participant_id::text, jsonb_build_object('by', 'outcome changed'));
  end if;

  -- Rule 3: the sign-off covered the outcomes as they were. A change withdraws it.
  delete from academy_v2.session_certificate_signoffs where session_id = participant_row.session_id;
  if found then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'session.certificate_signoff_withdrawn', 'session', participant_row.session_id::text,
      jsonb_build_object('reason', 'outcome changed', 'participant_id', p_participant_id));
  end if;
  return next_certificate_status;
end;
$$;

-- Rule 1 for outcomes recorded under the old rule and not yet issued.
update academy_v2.participants
set certificate_status = 'not_eligible'
where attendance_status = 'partial' and certificate_status = 'eligible';

-- 3. Operations asks for sign-off.
create function academy_v2_private.request_certificate_signoff(p_session_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  session_status text;
  ready integer;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select status into session_status from academy_v2.sessions where id = p_session_id for update;
  if session_status is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if session_status <> 'completed' then
    raise exception 'Complete the session before asking for certificate sign-off' using errcode = '23514';
  end if;
  select count(*) into ready from academy_v2.participants
  where session_id = p_session_id and certificate_status = 'eligible';
  if ready = 0 then raise exception 'No participant is ready for a certificate' using errcode = '23514'; end if;
  insert into academy_v2.session_certificate_signoffs(session_id, requested_at, requested_by)
  values (p_session_id, now(), actor)
  on conflict (session_id) do update
    set requested_at = now(), requested_by = actor, signed_at = null, signed_by = null;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.certificate_signoff_requested', 'session', p_session_id::text,
    jsonb_build_object('certificates', ready));
end;
$$;

-- 3. A manager signs.
create function academy_v2_private.sign_certificates(p_session_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  signoff academy_v2.session_certificate_signoffs%rowtype;
  ready integer;
begin
  if actor is null or not academy_v2_private.has_role(array['manager']::text[]) then
    raise exception 'Manager access required' using errcode = '42501';
  end if;
  select * into signoff from academy_v2.session_certificate_signoffs where session_id = p_session_id for update;
  if signoff.session_id is null then
    raise exception 'Operations has not asked for sign-off on this session' using errcode = '23514';
  end if;
  if signoff.signed_at is not null then
    raise exception 'The certificates of this session are already signed off' using errcode = '23514';
  end if;
  select count(*) into ready from academy_v2.participants
  where session_id = p_session_id and certificate_status = 'eligible';
  update academy_v2.session_certificate_signoffs set signed_at = now(), signed_by = actor where session_id = p_session_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'session.certificates_signed', 'session', p_session_id::text,
    jsonb_build_object('certificates', ready));
end;
$$;

-- 3. Issue needs the sign-off. Everything else is as before.
create or replace function academy_v2_private.issue_certificate(p_participant_id uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
  session_status text;
  issued_number text;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into participant_row from academy_v2.participants where id = p_participant_id for update;
  select status into session_status from academy_v2.sessions where id = participant_row.session_id;
  if participant_row.id is null or participant_row.certificate_status <> 'eligible' or session_status <> 'completed' then
    raise exception 'Complete the session and eligible participant outcome before issuing a certificate' using errcode = '23514';
  end if;
  if not exists (select 1 from academy_v2.session_certificate_signoffs s
    where s.session_id = participant_row.session_id and s.signed_at is not null) then
    raise exception 'A manager signs off the certificates of this session before they are issued' using errcode = '23514';
  end if;
  issued_number := 'CERT-' || to_char(nextval('academy_v2.certificate_number_seq'::regclass), 'FM000000');
  update academy_v2.participants set certificate_status = 'issued', certificate_number = issued_number,
    certificate_issued_at = now(), certificate_issued_by = actor,
    certificate_revoked_at = null, certificate_revoked_by = null, certificate_note = null
  where id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.certificate_issued', 'participant', p_participant_id::text,
    jsonb_build_object('certificate_number', issued_number));
  return issued_number;
end;
$$;

revoke all on function academy_v2_private.request_certificate_signoff(uuid) from public, anon;
grant execute on function academy_v2_private.request_certificate_signoff(uuid) to authenticated;
revoke all on function academy_v2_private.sign_certificates(uuid) from public, anon;
grant execute on function academy_v2_private.sign_certificates(uuid) to authenticated;

create function academy_v2.request_certificate_signoff(p_session_id uuid) returns void
language sql set search_path = ''
as $$ select academy_v2_private.request_certificate_signoff(p_session_id); $$;
create function academy_v2.sign_certificates(p_session_id uuid) returns void
language sql set search_path = ''
as $$ select academy_v2_private.sign_certificates(p_session_id); $$;

revoke all on function academy_v2.request_certificate_signoff(uuid) from public, anon;
grant execute on function academy_v2.request_certificate_signoff(uuid) to authenticated;
revoke all on function academy_v2.sign_certificates(uuid) from public, anon;
grant execute on function academy_v2.sign_certificates(uuid) to authenticated;

-- 1b. Management decides when a participant missed time (business answer of 2026-12-26:
-- "decided upon by management"). The rule stays: partial attendance earns no certificate.
-- A manager grants one for a named participant, with a reason. Operations cannot.
-- A changed outcome clears the decision, like the sign-off.
create table academy_v2.participant_certificate_decisions (
  participant_id uuid primary key references academy_v2.participants(id) on delete cascade,
  session_id uuid not null references academy_v2.sessions(id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  decided_by uuid not null references academy_v2.profiles(id),
  decided_at timestamptz not null default now()
);
create index participant_certificate_decisions_session_idx on academy_v2.participant_certificate_decisions(session_id);
alter table academy_v2.participant_certificate_decisions enable row level security;
revoke all on academy_v2.participant_certificate_decisions from public, anon, authenticated;
grant select on academy_v2.participant_certificate_decisions to authenticated;
-- Visible with the session: the sessions read rules decide.
create policy participant_certificate_decisions_read on academy_v2.participant_certificate_decisions
  for select to authenticated using (session_id in (select s.id from academy_v2.sessions s));

create function academy_v2_private.grant_partial_certificate(p_participant_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['manager']::text[]) then
    raise exception 'Manager access required' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(btrim(p_reason)) > 500 then
    raise exception 'Give a reason of 5 to 500 characters' using errcode = '23514';
  end if;
  select * into participant_row from academy_v2.participants where id = p_participant_id for update;
  if participant_row.id is null or participant_row.status <> 'completed' or participant_row.attendance_status <> 'partial' then
    raise exception 'This decision is for a participant with partial attendance' using errcode = '23514';
  end if;
  if participant_row.assessment_status not in ('not_required', 'passed') then
    raise exception 'A participant who did not pass the assessment gets no certificate' using errcode = '23514';
  end if;
  if participant_row.certificate_status <> 'not_eligible' then
    raise exception 'This participant already has a certificate decision' using errcode = '23514';
  end if;
  update academy_v2.participants set certificate_status = 'eligible' where id = p_participant_id;
  insert into academy_v2.participant_certificate_decisions(participant_id, session_id, reason, decided_by)
  values (p_participant_id, participant_row.session_id, btrim(p_reason), actor);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.partial_certificate_granted', 'participant', p_participant_id::text,
    jsonb_build_object('reason', btrim(p_reason), 'attended_minutes', participant_row.attended_minutes));
end;
$$;

create function academy_v2_private.withdraw_partial_certificate(p_participant_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['manager']::text[]) then
    raise exception 'Manager access required' using errcode = '42501';
  end if;
  select * into participant_row from academy_v2.participants where id = p_participant_id for update;
  if participant_row.id is null or participant_row.certificate_status <> 'eligible'
    or not exists (select 1 from academy_v2.participant_certificate_decisions d where d.participant_id = p_participant_id) then
    raise exception 'There is no management decision to withdraw, or the certificate is already issued' using errcode = '23514';
  end if;
  update academy_v2.participants set certificate_status = 'not_eligible' where id = p_participant_id;
  delete from academy_v2.participant_certificate_decisions where participant_id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.partial_certificate_withdrawn', 'participant', p_participant_id::text, jsonb_build_object('by', 'manager'));
end;
$$;

revoke all on function academy_v2_private.grant_partial_certificate(uuid, text) from public, anon;
grant execute on function academy_v2_private.grant_partial_certificate(uuid, text) to authenticated;
revoke all on function academy_v2_private.withdraw_partial_certificate(uuid) from public, anon;
grant execute on function academy_v2_private.withdraw_partial_certificate(uuid) to authenticated;

create function academy_v2.grant_partial_certificate(p_participant_id uuid, p_reason text) returns void
language sql set search_path = ''
as $$ select academy_v2_private.grant_partial_certificate(p_participant_id, p_reason); $$;
create function academy_v2.withdraw_partial_certificate(p_participant_id uuid) returns void
language sql set search_path = ''
as $$ select academy_v2_private.withdraw_partial_certificate(p_participant_id); $$;
revoke all on function academy_v2.grant_partial_certificate(uuid, text) from public, anon;
grant execute on function academy_v2.grant_partial_certificate(uuid, text) to authenticated;
revoke all on function academy_v2.withdraw_partial_certificate(uuid) from public, anon;
grant execute on function academy_v2.withdraw_partial_certificate(uuid) to authenticated;
