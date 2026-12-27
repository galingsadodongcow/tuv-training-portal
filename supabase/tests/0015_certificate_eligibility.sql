-- Checks for 20261227110000 (W13-011). Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  mgr_id uuid := (select id from academy_v2.profiles where role = 'manager' and is_active order by created_at limit 1);
  target uuid; course uuid;
  p1 uuid; p2 uuid; p3 uuid;
  full_time integer;
  a_trainer uuid := (select id from academy_v2.trainers limit 1);
  a_venue uuid := (select id from academy_v2.venues limit 1);
  refused boolean;
  message text;
  row_now academy_v2.participants%rowtype;
begin
  select p.session_id into target from academy_v2.participants p group by p.session_id having count(*) >= 3 limit 1;
  assert target is not null, 'no session with three participants';
  select course_id into course from academy_v2.sessions where id = target;
  select id into p1 from academy_v2.participants where session_id = target order by participant_number limit 1;
  select id into p2 from academy_v2.participants where session_id = target order by participant_number offset 1 limit 1;
  select id into p3 from academy_v2.participants where session_id = target order by participant_number offset 2 limit 1;

  -- A two-day session of 960 minutes, as two schedule blocks. The wall-clock span is longer.
  delete from academy_v2.session_schedule_blocks where session_id = target;
  update academy_v2.sessions set status = 'in_progress', go_status = 'go', go_decided_by = ops_id, go_decided_at = now(),
    starts_at = '2135-03-05 00:30+00', ends_at = '2135-03-06 08:30+00' where id = target;
  insert into academy_v2.session_schedule_blocks(session_id, block_number, trainer_id, venue_id, starts_at, ends_at)
  values (target, 1, a_trainer, a_venue, '2135-03-05 00:30+00', '2135-03-05 08:30+00'), (target, 2, a_trainer, a_venue, '2135-03-06 00:30+00', '2135-03-06 08:30+00');
  update academy_v2.participants set status = 'confirmed', attendance_status = 'pending', attended_minutes = null,
    assessment_status = 'pending', assessment_score = null, certificate_status = 'not_eligible',
    certificate_number = null, certificate_issued_at = null, certificate_issued_by = null
  where session_id = target;
  delete from academy_v2.session_certificate_signoffs where session_id = target;
  delete from academy_v2.participant_certificate_decisions where session_id = target;
  update academy_v2.courses set assessment_required = false, minimum_attendance_percent = null, attendance_override_allowed = true where id = course;

  full_time := academy_v2_private.session_required_minutes(target);
  assert full_time = 960, 'training time is not the sum of the schedule blocks: ' || full_time;

  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- ---------------------------------------------------------------- no approved course rule: full time or review
  -- Boundary: 960 is full, 959 is partial and waits for a Manager, 961 does not fit.
  assert academy_v2.record_participant_outcome(p1, 'present', 960, 'not_required') = 'eligible', '960 of 960 minutes is not eligible';
  assert academy_v2.record_participant_outcome(p2, 'present', 959, 'not_required', null, 'early_departure') = 'not_eligible', '959 of 960 minutes marked present is eligible';
  refused := false;
  begin perform academy_v2.record_participant_outcome(p3, 'present', 961, 'not_required');
  exception when check_violation then refused := true; get stacked diagnostics message = message_text; end;
  assert refused and message like '%960%', 'more minutes than the training time were accepted';
  -- The old limit was the wall-clock span of 1,920 minutes.
  refused := false;
  begin perform academy_v2.record_participant_outcome(p3, 'present', 1900, 'not_required'); exception when check_violation then refused := true; end;
  assert refused, 'minutes above the training time but inside the wall-clock span were accepted';
  -- Absence, with and without excuse. Notes fit the attendance.
  assert academy_v2.record_participant_outcome(p3, 'absent', 0, 'not_required', null, 'excused_absence') = 'not_eligible', 'an excused absence is eligible';
  refused := false;
  begin perform academy_v2.record_participant_outcome(p3, 'absent', 0, 'not_required', null, 'late_arrival'); exception when check_violation then refused := true; end;
  assert refused, 'a late arrival was accepted for an absent participant';
  refused := false;
  begin perform academy_v2.record_participant_outcome(p1, 'present', 0, 'not_required'); exception when check_violation then refused := true; end;
  assert refused, 'a present participant with zero minutes was accepted';
  reset role;

  select * into row_now from academy_v2.participants where id = p2;
  assert row_now.attendance_status = 'partial' and row_now.attendance_detail = 'early_departure' and row_now.required_minutes = 960,
    'the minutes did not turn "present" into partial attendance';
  assert exists (select 1 from academy_v2.audit_events e where e.entity_id = p2::text and e.action = 'participant.outcome_recorded'
    and e.details->>'attendance_as_entered' = 'present' and e.details->>'attendance_status' = 'partial'
    and (e.details->>'required_minutes')::int = 960), 'the audit trail does not show the entered and the decided attendance';
  select * into row_now from academy_v2.participants where id = p3;
  assert row_now.status = 'no_show' and row_now.attendance_detail = 'excused_absence', 'the excused absence is not stored';

  -- The Manager decides on 959 minutes, with a reason. Operations does not.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.grant_partial_certificate(p2, 'Left 1 minute early'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Operations granted a certificate after missed time';
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.grant_partial_certificate(p2, ''); exception when check_violation then refused := true; end;
  assert refused, 'a Manager override without a reason was accepted';
  perform academy_v2.grant_partial_certificate(p2, 'Left one minute early, content complete');
  reset role;
  assert (select certificate_status from academy_v2.participants where id = p2) = 'eligible', 'the Manager decision did not make the participant eligible';
  assert exists (select 1 from academy_v2.audit_events e where e.entity_id = p2::text and e.action = 'participant.partial_certificate_granted'
    and e.reason = 'Left one minute early, content complete'), 'the override reason is not in the audit trail';

  -- ---------------------------------------------------------------- approved course rule: 80 percent
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.set_course_attendance_rule(course, 80, true, 'Approved by the Business Owner'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Operations changed a course attendance rule';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.set_course_attendance_rule(course, 80, true, ''); exception when check_violation then refused := true; end;
  assert refused, 'a course rule without its approval note was accepted';
  perform academy_v2.set_course_attendance_rule(course, 80, true, 'Approved by the Business Owner');
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  -- 80 percent of 960 is 768. Below, at and above.
  assert academy_v2.record_participant_outcome(p1, 'partial', 767, 'not_required', null, 'late_arrival') = 'not_eligible', '767 of 960 passes an 80 percent rule';
  assert academy_v2.record_participant_outcome(p1, 'partial', 768, 'not_required', null, 'late_arrival') = 'eligible', '768 of 960 fails an 80 percent rule';
  assert academy_v2.record_participant_outcome(p1, 'partial', 769, 'not_required') = 'eligible', '769 of 960 fails an 80 percent rule';
  reset role;
  assert (select attendance_status from academy_v2.participants where id = p1) = 'partial', 'attendance under the course rule is not shown as partial';

  -- ---------------------------------------------------------------- accreditation rule: no override
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform academy_v2.set_course_attendance_rule(course, 100, false, 'Accreditation requirement of the scheme owner');
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  assert academy_v2.record_participant_outcome(p1, 'present', 959, 'not_required') = 'not_eligible', '959 of 960 is eligible under a 100 percent rule';
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.grant_partial_certificate(p1, 'One minute short');
  exception when check_violation then refused := true; get stacked diagnostics message = message_text; end;
  assert refused and message like '%accreditation%', 'a Manager overrode an accreditation attendance requirement';
  reset role;
  assert (select count(*) from academy_v2.audit_events e where e.entity_id = course::text and e.action = 'course.attendance_rule_changed') = 2,
    'course rule changes are not in the audit trail';

  -- ---------------------------------------------------------------- assessment still counts
  update academy_v2.courses set assessment_required = true, minimum_attendance_percent = null, attendance_override_allowed = true where id = course;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert academy_v2.record_participant_outcome(p1, 'present', 960, 'failed', 40) = 'not_eligible', 'full attendance with a failed assessment is eligible';
  assert academy_v2.record_participant_outcome(p1, 'present', 960, 'passed', 90) = 'eligible', 'full attendance with a passed assessment is not eligible';
  -- The earlier five-argument call still works.
  assert academy_v2.record_participant_outcome(p1, 'present', 960, 'passed') = 'eligible', 'the earlier call without a note fails';
  reset role;

  raise notice '0015 certificate eligibility: all checks passed';
end;
$$;

rollback;
