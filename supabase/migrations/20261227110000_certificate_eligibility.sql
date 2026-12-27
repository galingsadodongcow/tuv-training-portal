-- Wave 13B (W13-011). Attendance minutes decide certificate eligibility, per course.
--
-- Before: eligibility read the attendance flag only. 959 of 960 minutes marked "present" earned a
-- certificate with no management decision. The minutes limit was the wall-clock span of the session.
-- Now: the training time of the session is the sum of its schedule blocks. The minutes decide whether
-- attendance is full or partial. Each course carries its own attendance requirement. A course without
-- an approved requirement needs full attendance, and anything less waits for a Manager.
-- A course under an accreditation or regulatory requirement takes no override.
--
-- Additive: new columns, new functions, replaced function bodies. Recorded outcomes and issued
-- certificates stay as they are.

alter table academy_v2.courses
  add column minimum_attendance_percent integer check (minimum_attendance_percent between 1 and 100),
  add column attendance_override_allowed boolean not null default true,
  add column attendance_rule_note text check (attendance_rule_note is null or char_length(attendance_rule_note) <= 500);
comment on column academy_v2.courses.minimum_attendance_percent is 'Approved share of the training time a participant must attend. Null: no approved course rule, so full attendance is needed and less waits for a Manager.';
comment on column academy_v2.courses.attendance_override_allowed is 'False for a course under an accreditation or regulatory attendance requirement. A Manager then grants no certificate below the requirement.';

alter table academy_v2.participants
  add column attendance_detail text check (attendance_detail is null or attendance_detail in ('late_arrival', 'early_departure', 'late_and_early', 'excused_absence')),
  add column required_minutes integer check (required_minutes is null or required_minutes >= 0);
comment on column academy_v2.participants.required_minutes is 'Training time of the session in minutes when the outcome was recorded.';

-- Training time of a session: its schedule blocks, or its start to end when it has none.
create function academy_v2_private.session_required_minutes(p_session_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select round(sum(extract(epoch from (b.ends_at - b.starts_at)) / 60))::integer
     from academy_v2.session_schedule_blocks b where b.session_id = p_session_id),
    (select round(extract(epoch from (s.ends_at - s.starts_at)) / 60)::integer
     from academy_v2.sessions s where s.id = p_session_id));
$$;
revoke all on function academy_v2_private.session_required_minutes(uuid) from public, anon, authenticated;

-- The outcome function gains one optional argument, so the earlier call still works.
drop function academy_v2.record_participant_outcome(uuid, text, integer, text, numeric);
drop function academy_v2_private.record_participant_outcome(uuid, text, integer, text, numeric);
create function academy_v2_private.record_participant_outcome(
  p_participant_id uuid,
  p_attendance_status text,
  p_attended_minutes integer,
  p_assessment_status text,
  p_assessment_score numeric default null,
  p_attendance_detail text default null
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
  session_row academy_v2.sessions%rowtype;
  course_row academy_v2.courses%rowtype;
  required integer;
  attendance text;
  detail text := nullif(btrim(coalesce(p_attendance_detail, '')), '');
  meets_course_rule boolean;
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
  select * into course_row from academy_v2.courses c where c.id = session_row.course_id;
  required := academy_v2_private.session_required_minutes(session_row.id);

  if p_attendance_status not in ('present', 'partial', 'absent') then raise exception 'Choose a final attendance status' using errcode = '23514'; end if;
  if p_attended_minutes is null or p_attended_minutes < 0 or p_attended_minutes > required then
    raise exception 'Attended minutes must fit within the training time of % minutes', required using errcode = '23514';
  end if;
  if p_attendance_status = 'absent' and p_attended_minutes <> 0 then raise exception 'Absent participants must have zero attended minutes' using errcode = '23514'; end if;
  if p_attendance_status <> 'absent' and p_attended_minutes = 0 then raise exception 'A participant with zero minutes is absent' using errcode = '23514'; end if;
  if p_assessment_status not in ('not_required', 'passed', 'failed') then raise exception 'Choose a final assessment status' using errcode = '23514'; end if;
  if p_assessment_score is not null and (p_assessment_score < 0 or p_assessment_score > 100) then raise exception 'Assessment score must be between 0 and 100' using errcode = '23514'; end if;
  if p_attendance_status = 'absent' and p_assessment_status = 'passed' then raise exception 'An absent participant cannot pass the assessment' using errcode = '23514'; end if;
  if detail is not null and detail not in ('late_arrival', 'early_departure', 'late_and_early', 'excused_absence') then
    raise exception 'Unknown attendance note' using errcode = '23514';
  end if;
  if (detail = 'excused_absence') <> (p_attendance_status = 'absent') and detail is not null then
    raise exception 'An excused absence is for an absent participant. Late arrival and early departure are for a participant who attended' using errcode = '23514';
  end if;

  if coalesce(course_row.assessment_required, false) and p_attendance_status <> 'absent' and p_assessment_status = 'not_required' then
    raise exception 'This course has an assessment. Choose passed or failed' using errcode = '23514';
  end if;

  -- The minutes decide between full and partial attendance. The flag alone no longer does.
  attendance := case when p_attendance_status = 'absent' then 'absent'
                     when p_attended_minutes >= required then 'present' else 'partial' end;
  -- A course without an approved requirement needs the full training time.
  meets_course_rule := attendance <> 'absent'
    and p_attended_minutes * 100 >= required * coalesce(course_row.minimum_attendance_percent, 100);

  next_participant_status := case when attendance = 'absent' then 'no_show' else 'completed' end;
  next_certificate_status := case
    when meets_course_rule and p_assessment_status in ('not_required', 'passed') then 'eligible'
    else 'not_eligible'
  end;
  update academy_v2.participants set status = next_participant_status,
    attendance_status = attendance, attended_minutes = p_attended_minutes,
    attendance_detail = detail, required_minutes = required,
    assessment_status = p_assessment_status, assessment_score = p_assessment_score,
    certificate_status = case when certificate_status in ('issued', 'revoked') then certificate_status else next_certificate_status end
  where id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.outcome_recorded', 'participant', p_participant_id::text,
    jsonb_strip_nulls(jsonb_build_object('attendance_status', attendance, 'attendance_as_entered', p_attendance_status,
      'attended_minutes', p_attended_minutes, 'required_minutes', required,
      'course_requirement_percent', course_row.minimum_attendance_percent, 'attendance_detail', detail,
      'assessment_status', p_assessment_status, 'certificate_status', next_certificate_status)));

  -- A management decision covered the outcome as it was. A change clears it.
  delete from academy_v2.participant_certificate_decisions where participant_id = p_participant_id;
  if found then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'participant.partial_certificate_withdrawn', 'participant', p_participant_id::text, jsonb_build_object('by', 'outcome changed'));
  end if;

  -- The sign-off covered the outcomes as they were. A change withdraws it.
  delete from academy_v2.session_certificate_signoffs where session_id = participant_row.session_id;
  if found then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'session.certificate_signoff_withdrawn', 'session', participant_row.session_id::text,
      jsonb_build_object('reason', 'outcome changed', 'participant_id', p_participant_id));
  end if;
  return next_certificate_status;
end;
$$;
revoke all on function academy_v2_private.record_participant_outcome(uuid, text, integer, text, numeric, text) from public, anon;
grant execute on function academy_v2_private.record_participant_outcome(uuid, text, integer, text, numeric, text) to authenticated;
create function academy_v2.record_participant_outcome(
  p_participant_id uuid, p_attendance_status text, p_attended_minutes integer, p_assessment_status text,
  p_assessment_score numeric default null, p_attendance_detail text default null
) returns text language sql set search_path = ''
as $$ select academy_v2_private.record_participant_outcome(p_participant_id, p_attendance_status, p_attended_minutes, p_assessment_status, p_assessment_score, p_attendance_detail); $$;
revoke all on function academy_v2.record_participant_outcome(uuid, text, integer, text, numeric, text) from public, anon;
grant execute on function academy_v2.record_participant_outcome(uuid, text, integer, text, numeric, text) to authenticated;

-- A Manager decides on missed time, with a reason. A course under an accreditation or regulatory
-- requirement takes no override.
create or replace function academy_v2_private.grant_partial_certificate(p_participant_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
  override_allowed boolean;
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
  select c.attendance_override_allowed into override_allowed
  from academy_v2.sessions s join academy_v2.courses c on c.id = s.course_id where s.id = participant_row.session_id;
  if not coalesce(override_allowed, true) then
    raise exception 'This course has an accreditation or regulatory attendance requirement. No certificate is granted below it' using errcode = '23514';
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
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'participant.partial_certificate_granted', 'participant', p_participant_id::text, btrim(p_reason),
    jsonb_build_object('reason', btrim(p_reason), 'attended_minutes', participant_row.attended_minutes,
      'required_minutes', participant_row.required_minutes));
end;
$$;

-- Attendance note and training time per participant of one session, for the people who see the session.
create function academy_v2_private.session_attendance_details(p_session_id uuid)
returns table (participant_id uuid, attendance_detail text, required_minutes integer)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.attendance_detail, p.required_minutes
  from academy_v2.participants p
  where p.session_id = p_session_id and academy_v2_private.can_view_session(p_session_id);
$$;
create function academy_v2.session_attendance_details(p_session_id uuid)
returns table (participant_id uuid, attendance_detail text, required_minutes integer)
language sql stable security invoker set search_path = ''
as $$ select * from academy_v2_private.session_attendance_details(p_session_id); $$;
revoke all on function academy_v2_private.session_attendance_details(uuid) from public, anon;
revoke all on function academy_v2.session_attendance_details(uuid) from public, anon;
grant execute on function academy_v2_private.session_attendance_details(uuid) to authenticated;
grant execute on function academy_v2.session_attendance_details(uuid) to authenticated;

-- The course attendance rule is set by an Administrator, with its history in the audit trail.
create function academy_v2_private.set_course_attendance_rule(
  p_course_id uuid, p_minimum_percent integer, p_override_allowed boolean, p_note text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  before academy_v2.courses%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator']::text[]) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_minimum_percent is not null and p_minimum_percent not between 1 and 100 then
    raise exception 'The attendance requirement is a percentage from 1 to 100' using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'State who approved this attendance rule' using errcode = '23514';
  end if;
  select * into before from academy_v2.courses where id = p_course_id for update;
  if before.id is null then raise exception 'Course not found' using errcode = 'P0002'; end if;
  update academy_v2.courses
  set minimum_attendance_percent = p_minimum_percent,
      attendance_override_allowed = coalesce(p_override_allowed, true),
      attendance_rule_note = btrim(p_note)
  where id = p_course_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'course.attendance_rule_changed', 'course', p_course_id::text, btrim(p_note),
    jsonb_build_object('percent_before', before.minimum_attendance_percent, 'percent_after', p_minimum_percent,
      'override_before', before.attendance_override_allowed, 'override_after', coalesce(p_override_allowed, true)));
end;
$$;
create function academy_v2.set_course_attendance_rule(p_course_id uuid, p_minimum_percent integer, p_override_allowed boolean, p_note text)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_course_attendance_rule(p_course_id, p_minimum_percent, p_override_allowed, p_note); $$;
revoke all on function academy_v2_private.set_course_attendance_rule(uuid, integer, boolean, text) from public, anon;
revoke all on function academy_v2.set_course_attendance_rule(uuid, integer, boolean, text) from public, anon;
grant execute on function academy_v2_private.set_course_attendance_rule(uuid, integer, boolean, text) to authenticated;
grant execute on function academy_v2.set_course_attendance_rule(uuid, integer, boolean, text) to authenticated;
