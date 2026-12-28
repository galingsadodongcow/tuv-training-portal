-- Checks for 20261228090000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  room_venue uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  course uuid;
  line uuid;
  line_order uuid;
  line_customer uuid;
  other_customer uuid;
  teacher uuid;
  day date := (now() at time zone 'Asia/Manila')::date + 900;
  session uuid;
  other uuid;
  private_one uuid;
  private_two uuid;
  waiting uuid;
  walk_in uuid;
  alone uuid;
  refused boolean;
  said text;
begin
  select l.id, l.course_id, l.order_id into line, course, line_order from academy_v2.order_lines l order by l.id limit 1;
  assert line is not null, 'the sample data holds no order line';
  select customer_id into line_customer from academy_v2.orders where id = line_order;
  -- One accepted line without a session yet. Its earlier session is set aside for this check.
  update academy_v2.sessions set status = 'cancelled', cancellation_reason = 'set aside for the check' where order_line_id = line;
  delete from academy_v2.session_reservations where order_line_id = line;
  update academy_v2.order_lines set learning_type = 'virtual', delivery_intent = 'operations_to_assign', session_id = null, participant_count = 3 where id = line;
  update academy_v2.orders set status = 'with_operations', operations_owner_id = ops_id where id = line_order;
  insert into academy_v2.customers(name, created_by) values ('W13J Other Customer', rep_id) returning id into other_customer;
  insert into academy_v2.trainers(name) values ('W13J Trainer') returning id into teacher;
  insert into academy_v2.trainer_courses(trainer_id, course_id) values (teacher, course);
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  -- T3, D1: three dates are three days of eight hours, not one block with two nights.
  session := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (day + time '09:00') at time zone 'Asia/Manila', p_ends_at => (day + 2 + time '17:00') at time zone 'Asia/Manila',
    p_capacity => 7, p_minimum_participants => 1, p_notes => 'W13J three days');
  assert (select count(*) from academy_v2.session_schedule_blocks where session_id = session) = 3, 'three dates are not three days';
  assert academy_v2_private.session_required_minutes(session) = 1440, 'the nights count as training time';
  assert (select ends_at from academy_v2.sessions where id = session) = (day + 2 + time '17:00') at time zone 'Asia/Manila', 'the last day is wrong';

  refused := false;
  begin perform academy_v2_private.session_days((day + time '09:00') at time zone 'Asia/Manila', (day + 2 + time '08:00') at time zone 'Asia/Manila');
  exception when check_violation then refused := true; end;
  assert refused, 'days that end before they start were accepted';
  assert (select count(*) from academy_v2_private.session_days((day + time '20:00') at time zone 'Asia/Manila', (day + 1 + time '01:00') at time zone 'Asia/Manila')) = 1, 'an evening past midnight was split';
  refused := false;
  begin perform academy_v2_private.validate_schedule_block(null, null, course, 'virtual', null, room_venue, null, (day + time '09:00') at time zone 'Asia/Manila', (day + 1 + time '17:00') at time zone 'Asia/Manila', 5);
  exception when check_violation then refused := true; end;
  assert refused, 'a block with a night was accepted';

  -- T2: more seats keep the three days. A gap between days stays too.
  perform academy_v2.remove_session_schedule_block(session, (select id from academy_v2.session_schedule_blocks where session_id = session and block_number = 2), 'No class on this day');
  perform academy_v2.reschedule_session_v2(session, null, room_venue, null, (day + time '09:00') at time zone 'Asia/Manila', (day + 2 + time '17:00') at time zone 'Asia/Manila', 8, 1, 'more seats');
  assert (select count(*) from academy_v2.session_schedule_blocks where session_id = session) = 2, 'a change of seats changed the days';
  assert (select capacity from academy_v2.sessions where id = session) = 8, 'the seats were not saved';
  perform academy_v2.reschedule_session_v2(session, teacher, room_venue, null, (day + time '09:00') at time zone 'Asia/Manila', (day + 2 + time '17:00') at time zone 'Asia/Manila', 8, 1, null);
  assert (select count(*) from academy_v2.session_schedule_blocks where session_id = session and trainer_id = teacher) = 2, 'the new trainer is not on every day';
  perform academy_v2.reschedule_session_v2(session, teacher, room_venue, null, (day + 10 + time '09:00') at time zone 'Asia/Manila', (day + 11 + time '17:00') at time zone 'Asia/Manila', 8, 1, null);
  assert academy_v2_private.session_required_minutes(session) = 960, 'new dates did not make two days of eight hours';

  -- An added day that overlaps an own day names the session, not another booking.
  said := null;
  begin perform academy_v2.add_session_schedule_block(session, teacher, room_venue, null, (day + 10 + time '10:00') at time zone 'Asia/Manila', (day + 10 + time '12:00') at time zone 'Asia/Manila');
  exception when exclusion_violation then said := sqlerrm; end;
  assert said like 'This session already has%', 'an overlap with an own day reads like another booking';
  perform academy_v2.add_session_schedule_block(session, teacher, room_venue, null, (day + 12 + time '09:00') at time zone 'Asia/Manila', (day + 13 + time '17:00') at time zone 'Asia/Manila');
  assert (select count(*) from academy_v2.session_schedule_blocks where session_id = session) = 4, 'two added dates are not two days';

  -- T1: the line of a cancelled private session takes a new session, and one only.
  private_one := academy_v2.create_session(line, teacher, room_venue, (day + 20 + time '09:00') at time zone 'Asia/Manila', (day + 21 + time '17:00') at time zone 'Asia/Manila', 3, null);
  assert (select count(*) from academy_v2.session_schedule_blocks where session_id = private_one) = 2, 'a private session over two dates is not two days';
  refused := false;
  begin perform academy_v2.create_session(line, teacher, room_venue, (day + 30 + time '09:00') at time zone 'Asia/Manila', (day + 30 + time '17:00') at time zone 'Asia/Manila', 3, null);
  exception when unique_violation then refused := true; end;
  assert refused, 'one line took two sessions';

  -- D14: a person of another customer does not enter the private session.
  other := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (day + 40 + time '09:00') at time zone 'Asia/Manila', p_ends_at => (day + 40 + time '17:00') at time zone 'Asia/Manila',
    p_capacity => 2, p_minimum_participants => 1, p_notes => 'W13J seats');
  walk_in := academy_v2.register_participant_v2(other, other_customer, null, 'W13J Walk In', null, null, null);
  refused := false;
  begin perform academy_v2.transfer_participant(walk_in, private_one); exception when check_violation then refused := true; end;
  assert refused, 'a person of another customer entered a private session';

  perform academy_v2.transition_session(private_one, 'cancel', 'Customer moved the date');
  private_two := academy_v2.create_session(line, teacher, room_venue, (day + 31 + time '09:00') at time zone 'Asia/Manila', (day + 31 + time '17:00') at time zone 'Asia/Manila', 3, null);
  assert (select session_id from academy_v2.order_lines where id = line) = private_two, 'the line does not point to the new session';
  assert (select confirmed_seats from academy_v2.session_reservations where session_id = private_two and order_line_id = line) = 3, 'the seats of the new session are not reserved';
  assert (select status from academy_v2.sessions where id = private_one) = 'cancelled', 'the cancelled session changed';

  -- D3: two seats, one walk-in, an order that wants two. The freed seat goes to the order, not to the next walk-in.
  perform academy_v2_private.allocate_session_reservation(other, line, 2);
  waiting := academy_v2.register_participant_v2(other, other_customer, null, 'W13J Waiting', null, null, null);
  assert (select status from academy_v2.participants where id = waiting) = 'waitlisted', 'the next walk-in does not wait';
  perform academy_v2.transition_participant(walk_in, 'cancel', 'Cancelled by the customer');
  assert (select confirmed_seats from academy_v2.session_reservations where session_id = other and order_line_id = line) = 2, 'the waiting order did not get the freed seat';
  assert (select status from academy_v2.participants where id = waiting) = 'waitlisted', 'the freed seat went past the waiting order';

  -- D17: a cancelled session leaves no certificate ready to issue. The attendance stays.
  alone := academy_v2.register_participant_v2(session, other_customer, null, 'W13J Attended', null, null, null);
  update academy_v2.sessions set status = 'in_progress' where id = session;
  update academy_v2.participants set status = 'completed', attendance_status = 'present', attended_minutes = 1920, assessment_status = 'not_required', certificate_status = 'eligible' where id = alone;
  perform academy_v2.transition_session(session, 'cancel', 'Trainer fell ill');
  assert (select certificate_status = 'not_eligible' and attendance_status = 'present' and attended_minutes = 1920 from academy_v2.participants where id = alone), 'a certificate of a cancelled session stays ready';
end;
$$;

rollback;
