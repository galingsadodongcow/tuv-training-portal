\set ON_ERROR_STOP on

-- Run as the local/staging postgres role after all migrations and the sample data.
-- Checks the rules of 20261226170000: all days for a certificate, the management decision
-- after missed time, the course assessment setting, and the manager sign-off before issue.
-- Everything runs in one transaction that is rolled back, so no data changes.

begin;

do $$
declare
  ops uuid; mgr uuid; rep uuid;
  target uuid; target_course uuid;
  p1 uuid; p2 uuid; p3 uuid;
  answer text;
  seen integer;
  -- Wave 13B (W13-011): the minutes decide. "Present" means the full training time of the session.
  full_time integer;

  -- Runs one call as a signed-in person and returns the error code, or 'ok'.
begin
  select id into ops from academy_v2.profiles where role = 'operations' and is_active limit 1;
  select id into mgr from academy_v2.profiles where role = 'manager' and is_active limit 1;
  select id into rep from academy_v2.profiles where role = 'sales' and is_active limit 1;
  select p.session_id into target from academy_v2.participants p group by p.session_id having count(*) >= 3 limit 1;
  if ops is null or mgr is null or rep is null or target is null then
    raise exception 'Sample data is missing: needs operations, manager and sales profiles and a session with three participants';
  end if;
  select course_id into target_course from academy_v2.sessions where id = target;
  full_time := academy_v2_private.session_required_minutes(target);
  select id into p1 from academy_v2.participants where session_id = target order by participant_number limit 1;
  select id into p2 from academy_v2.participants where session_id = target order by participant_number offset 1 limit 1;
  select id into p3 from academy_v2.participants where session_id = target order by participant_number offset 2 limit 1;

  -- A clean start, as postgres.
  update academy_v2.sessions set status = 'in_progress', go_status = 'go', go_decided_by = ops, go_decided_at = now() where id = target;
  update academy_v2.participants set status = 'confirmed', attendance_status = 'pending', attended_minutes = null,
    assessment_status = 'pending', assessment_score = null, certificate_status = 'not_eligible',
    certificate_number = null, certificate_issued_at = null, certificate_issued_by = null
  where session_id = target;
  delete from academy_v2.session_certificate_signoffs where session_id = target;
  update academy_v2.courses set assessment_required = false where id = target_course;

  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- Rule 1: partial attendance earns no certificate, full attendance does.
  if academy_v2.record_participant_outcome(p1, 'partial', 60, 'not_required') <> 'not_eligible' then
    raise exception 'Partial attendance must not be eligible';
  end if;
  if academy_v2.record_participant_outcome(p2, 'present', full_time, 'not_required') <> 'eligible' then
    raise exception 'Full attendance without an assessment must be eligible';
  end if;

  -- Rule 2: a course with an assessment refuses "not required" for someone who attended.
  set local role none;
  update academy_v2.courses set assessment_required = true where id = target_course;
  set local role authenticated;
  begin
    perform academy_v2.record_participant_outcome(p2, 'present', full_time, 'not_required');
    raise exception 'A course with an assessment accepted "not required"';
  exception when check_violation then null;
  end;
  if academy_v2.record_participant_outcome(p2, 'present', full_time, 'passed', 88) <> 'eligible' then
    raise exception 'Present and passed must be eligible';
  end if;
  if academy_v2.record_participant_outcome(p1, 'present', full_time, 'failed') <> 'not_eligible' then
    raise exception 'A failed assessment must not be eligible';
  end if;
  -- An absent participant took no assessment.
  if academy_v2.record_participant_outcome(p3, 'absent', 0, 'not_required') <> 'not_eligible' then
    raise exception 'An absent participant must not be eligible';
  end if;

  -- Management decision: p1 passed with missed time. Operations cannot grant, a manager can, with a reason.
  if academy_v2.record_participant_outcome(p1, 'partial', 30, 'passed') <> 'not_eligible' then
    raise exception 'Partial attendance with a passed assessment must wait for management';
  end if;
  begin
    perform academy_v2.grant_partial_certificate(p1, 'Missed one hour, medical reason');
    raise exception 'Operations granted a certificate after missed time';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  begin
    perform academy_v2.grant_partial_certificate(p1, 'ok');
    raise exception 'A decision without a real reason was accepted';
  exception when check_violation then null;
  end;
  begin
    perform academy_v2.grant_partial_certificate(p2, 'Full attendance needs no decision');
    raise exception 'A decision was accepted for full attendance';
  exception when check_violation then null;
  end;
  perform academy_v2.grant_partial_certificate(p1, 'Missed one hour, medical reason');
  select count(*) into seen from academy_v2.participant_certificate_decisions where participant_id = p1;
  if seen <> 1 then raise exception 'The manager cannot read the decision'; end if;
  set local role none;
  if (select certificate_status from academy_v2.participants where id = p1) <> 'eligible' then raise exception 'The decision did not make the participant eligible'; end if;
  set local role authenticated;
  perform academy_v2.withdraw_partial_certificate(p1);
  perform academy_v2.grant_partial_certificate(p1, 'Granted again after review');
  -- A changed outcome clears the decision.
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  begin
    insert into academy_v2.participant_certificate_decisions(participant_id, session_id, reason, decided_by) values (p3, target, 'direct write', ops);
    raise exception 'The decision table accepted a direct write';
  exception when insufficient_privilege then null;
  end;
  if academy_v2.record_participant_outcome(p1, 'partial', 20, 'passed') <> 'not_eligible' then
    raise exception 'A changed outcome must clear the management decision';
  end if;
  set local role none;
  if exists (select 1 from academy_v2.participant_certificate_decisions where participant_id = p1) then raise exception 'The decision row stayed after the outcome changed'; end if;
  set local role authenticated;
  perform academy_v2.record_participant_outcome(p1, 'present', full_time, 'failed');

  -- Rule 3: sign-off needs a completed session.
  begin
    perform academy_v2.request_certificate_signoff(target);
    raise exception 'Sign-off was requested before the session was completed';
  exception when check_violation then null;
  end;
  set local role none;
  update academy_v2.sessions set status = 'completed' where id = target;
  set local role authenticated;

  -- No certificate without a sign-off.
  begin
    perform academy_v2.issue_certificate(p2);
    raise exception 'A certificate was issued without a sign-off';
  exception when check_violation then null;
  end;

  -- A manager cannot sign what nobody asked for.
  perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  begin
    perform academy_v2.sign_certificates(target);
    raise exception 'A manager signed without a request';
  exception when check_violation then null;
  end;

  -- Sales cannot ask, Operations can.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  begin
    perform academy_v2.request_certificate_signoff(target);
    raise exception 'Sales requested a sign-off';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  perform academy_v2.request_certificate_signoff(target);

  -- Operations cannot sign its own request. Still no certificate.
  begin
    perform academy_v2.sign_certificates(target);
    raise exception 'Operations signed off certificates';
  exception when insufficient_privilege then null;
  end;
  begin
    perform academy_v2.issue_certificate(p2);
    raise exception 'A certificate was issued on a request without a signature';
  exception when check_violation then null;
  end;

  -- Nobody writes the sign-off table directly.
  begin
    update academy_v2.session_certificate_signoffs set signed_at = now(), signed_by = ops where session_id = target;
    raise exception 'The sign-off table accepted a direct write';
  exception when insufficient_privilege then null;
  end;

  -- The manager signs once.
  perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  select count(*) into seen from academy_v2.session_certificate_signoffs where session_id = target;
  if seen <> 1 then raise exception 'The manager cannot read the sign-off request'; end if;
  perform academy_v2.sign_certificates(target);
  begin
    perform academy_v2.sign_certificates(target);
    raise exception 'The same request was signed twice';
  exception when check_violation then null;
  end;
  -- A manager signs and does not issue.
  begin
    perform academy_v2.issue_certificate(p2);
    raise exception 'A manager issued a certificate';
  exception when insufficient_privilege then null;
  end;

  -- A changed outcome withdraws the sign-off.
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  perform academy_v2.record_participant_outcome(p1, 'present', full_time, 'passed');
  begin
    perform academy_v2.issue_certificate(p2);
    raise exception 'A certificate was issued after the outcomes changed and the sign-off was withdrawn';
  exception when check_violation then null;
  end;

  -- Ask again, sign again, issue.
  perform academy_v2.request_certificate_signoff(target);
  perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  perform academy_v2.sign_certificates(target);
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  answer := academy_v2.issue_certificate(p2);
  if answer !~ '^CERT-[0-9]+$' then raise exception 'No certificate number came back: %', answer; end if;
  begin
    perform academy_v2.issue_certificate(p3);
    raise exception 'An absent participant got a certificate';
  exception when check_violation then null;
  end;

  set local role none;
  select count(*) into seen from academy_v2.audit_events
  where entity_id = target::text and action in ('session.certificate_signoff_requested', 'session.certificates_signed', 'session.certificate_signoff_withdrawn');
  if seen <> 5 then raise exception 'Expected 5 sign-off audit entries (2 requests, 2 signatures, 1 withdrawal), found %', seen; end if;
  raise notice 'Attendance and certificate sign-off rules hold';
end;
$$;

rollback;
