-- Checks for 20261227140000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  course uuid := (select course_id from academy_v2.order_lines order by id limit 1);
  room_venue uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  customer uuid;
  session uuid;
  people uuid[] := '{}';
  i integer;
begin
  assert course is not null, 'the sample data holds no order line';
  insert into academy_v2.customers(name, created_by) values ('W13B Completed Customer', rep_id) returning id into customer;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  session := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (current_date + 40 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 40 + time '09:00') at time zone 'UTC',
    p_capacity => 1, p_minimum_participants => 1, p_notes => 'W13B completed waitlist');
  for i in 1..3 loop
    people := people || academy_v2.register_participant_v2(p_session_id => session, p_customer_id => customer, p_order_line_id => null,
      p_full_name => 'W13B Waiting ' || i, p_email => null, p_phone => null, p_employee_reference => null);
  end loop;
  assert (select count(*) from academy_v2.participants where session_id = session and status = 'waitlisted') = 2, 'two people do not wait';

  update academy_v2.sessions set status = 'in_progress' where id = session;
  assert (select count(*) from academy_v2.participants where session_id = session and status = 'waitlisted') = 2, 'the start already closed the waitlist';
  update academy_v2.sessions set status = 'completed' where id = session;
  set constraints all immediate; set constraints all deferred;

  assert (select count(*) from academy_v2.participants where id = any(people[2:3]) and status = 'cancelled' and status_before_release = 'waitlisted'
    and release_reason = 'session_completed' and followup_status = 'open') = 2, 'the waiting people were not released with their history';
  assert (select status from academy_v2.participants where id = people[1]) = 'registered', 'the person with a seat changed';
  assert exists (select 1 from academy_v2.audit_events where action = 'session.waitlist_closed' and entity_id = session::text and (details ->> 'participants_released')::integer = 2), 'the closing is not audited';
  assert (select count(*) from academy_v2.cancellation_followups() f where f.session_id = session and f.cancellation_reason is null) = 2, 'Operations does not see the follow-ups';
  assert academy_v2.resolve_participant_followup(people[2], 'rebooked', 'Seat on the next run agreed') = 'rebooked', 'the follow-up does not close';

  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  assert not exists (select 1 from academy_v2.cancellation_followups() f where f.session_id = session), 'a rep sees follow-ups of people without an own order';
end;
$$;

rollback;
