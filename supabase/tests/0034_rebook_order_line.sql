-- Checks for 20261228130000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  room_venue uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  day date := (now() at time zone 'Asia/Manila')::date + 1200;
  course uuid;
  other_course uuid;
  line uuid;
  line_order uuid;
  price numeric;
  place uuid[] := '{}';
  made uuid;
  refused boolean;
  answer text;
begin
  select l.id, l.course_id, l.order_id, l.unit_price into line, course, line_order, price from academy_v2.order_lines l order by l.id limit 1;
  assert line is not null, 'the sample data holds no order line';
  select id into other_course from academy_v2.courses where is_active and id <> course order by id limit 1;
  update academy_v2.sessions set status = 'cancelled', cancellation_reason = 'set aside for the check' where order_line_id = line;
  delete from academy_v2.session_reservations where order_line_id = line;
  update academy_v2.order_lines set learning_type = 'virtual', delivery_intent = 'operations_to_assign', session_id = null, participant_count = 3 where id = line;
  update academy_v2.orders set status = 'fulfillment', operations_owner_id = ops_id where id = line_order;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  -- 1 the first session, 2 a session with two seats, 3 a draft, 4 another course.
  for i in 1..4 loop
    made := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => case when i = 4 then other_course else course end, p_learning_type => 'virtual',
      p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
      p_starts_at => (day + i * 2 + time '09:00') at time zone 'Asia/Manila', p_ends_at => (day + i * 2 + time '17:00') at time zone 'Asia/Manila',
      p_capacity => case when i = 2 then 2 else 8 end, p_minimum_participants => 1, p_notes => 'W13O session');
    place := place || made;
    if i <> 3 then update academy_v2.sessions set publication_status = 'published' where id = made; end if;
  end loop;
  update academy_v2.order_lines set delivery_intent = 'existing_session', session_id = place[1] where id = line;
  perform academy_v2_private.allocate_session_reservation(place[1], line, 3);

  refused := false;
  begin perform academy_v2.rebook_order_line(line, place[2]); exception when check_violation then refused := true; end;
  assert refused, 'a line with seats on an open session was moved';

  perform academy_v2.transition_session(place[1], 'cancel', 'Trainer fell ill');
  assert (select status from academy_v2.session_reservations where session_id = place[1] and order_line_id = line) = 'released', 'the cancelled session kept its seats';

  -- Sales does not book for Operations.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.rebook_order_line(line, place[2]); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Sales booked seats';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  for i in 3..4 loop
    refused := false;
    begin perform academy_v2.rebook_order_line(line, place[i]); exception when check_violation then refused := true; end;
    assert refused, 'a draft session or another course was accepted';
  end loop;
  update academy_v2.orders set status = 'completed' where id = line_order;
  refused := false;
  begin perform academy_v2.rebook_order_line(line, place[2]); exception when check_violation then refused := true; end;
  assert refused, 'a completed order took new seats';
  update academy_v2.orders set status = 'fulfillment' where id = line_order;

  -- Two seats for three people: nobody is overbooked, the third seat waits.
  answer := academy_v2.rebook_order_line(line, place[2]);
  assert answer = 'partial', 'the answer does not name the waiting seat';
  assert (select confirmed_seats = 2 and waitlisted_seats = 1 from academy_v2.session_reservations where session_id = place[2] and order_line_id = line), 'the seats are wrong';
  assert (select session_id = place[2] and unit_price = price and participant_count = 3 from academy_v2.order_lines where id = line), 'the line changed more than its session';
  assert (select status from academy_v2.session_reservations where session_id = place[1] and order_line_id = line) = 'released', 'the history of the cancelled session changed';
  assert (select count(*) from academy_v2.audit_events where action = 'order.line_rebooked' and entity_id = line_order::text and actor_id = ops_id) = 1, 'the audit trail misses the booking';
  assert exists (select 1 from academy_v2.notifications n join academy_v2.orders o on o.sales_owner_id = n.recipient_id
    where o.id = line_order and n.dedupe_key = 'order-rebooked:' || line), 'the sales owner was not told';

  refused := false;
  begin perform academy_v2.rebook_order_line(line, place[2]); exception when check_violation then refused := true; end;
  assert refused, 'a second press booked twice';
  assert not has_function_privilege('anon', 'academy_v2.rebook_order_line(uuid, uuid)', 'execute'), 'a visitor holds the right to book';
end;
$$;

rollback;
