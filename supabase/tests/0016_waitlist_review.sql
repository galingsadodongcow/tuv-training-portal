-- Checks for 20261227120000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  course uuid;
  customer uuid;
  line uuid;
  room_venue uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  session uuid;
  target uuid;
  people uuid[] := '{}';
  reserved uuid[] := '{}';
  refused boolean;
  result text;
  i integer;
begin
  select l.id, l.course_id into line, course from academy_v2.order_lines l where l.learning_type = 'virtual' order by l.id limit 1;
  if line is null then
    select l.id, l.course_id into line, course from academy_v2.order_lines l order by l.id limit 1;
    update academy_v2.order_lines set learning_type = 'virtual' where id = line;
  end if;
  assert line is not null, 'the sample data holds no order line';
  insert into academy_v2.customers(name, created_by) values ('W13B Waitlist Customer', rep_id) returning id into customer;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  session := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (current_date + 40 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 40 + time '09:00') at time zone 'UTC',
    p_capacity => 2, p_minimum_participants => 1, p_notes => 'W13B waitlist check');
  target := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (current_date + 50 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 50 + time '09:00') at time zone 'UTC',
    p_capacity => 5, p_minimum_participants => 1, p_notes => 'W13B transfer target');
  for i in 1..7 loop
    people := people || academy_v2.register_participant_v2(p_session_id => session, p_customer_id => customer, p_order_line_id => null,
      p_full_name => 'W13B Person ' || i, p_email => null, p_phone => null, p_employee_reference => null);
  end loop;
  assert (select count(*) from academy_v2.participants where session_id = session and status = 'waitlisted') = 5, 'five people do not wait';

  -- W13-009: capacity 2 to 4 gives the first two waiting people a seat.
  perform academy_v2.set_session_venue_and_seats(session, room_venue, null, 4, 1);
  set constraints all immediate; set constraints all deferred;
  assert (select array_agg(id order by participant_number) from academy_v2.participants where session_id = session and status = 'registered') = people[1:4], 'more seats did not move the first waiting people up';
  assert (select count(*) from academy_v2.audit_events where action = 'participant.waitlist_promoted' and entity_id in (people[3]::text, people[4]::text)) = 2, 'the promotions are not audited';

  -- Manual: without a reason refused, without a free seat the person goes to the front, and the next seat is theirs.
  refused := false;
  begin perform academy_v2.promote_participant(people[7], ' '); exception when check_violation then refused := true; end;
  assert refused, 'a promotion went through without a reason';
  result := academy_v2.promote_participant(people[7], 'Certificate expires this month');
  assert result = 'first_in_line' and (select status from academy_v2.participants where id = people[7]) = 'waitlisted', 'a full session was overbooked';
  assert (select line_position = 1 and moved_forward from academy_v2.session_waitlist_order(session) where participant_id = people[7]), 'the person is not first in line';
  assert exists (select 1 from academy_v2.audit_events where action = 'participant.waitlist_moved_forward' and entity_id = people[7]::text and reason = 'Certificate expires this month'), 'the reason is not audited';
  perform academy_v2.transition_participant(people[1], 'cancel', 'Cancelled by the customer');
  set constraints all immediate; set constraints all deferred;
  assert (select status from academy_v2.participants where id = people[7]) = 'registered', 'the person moved forward did not get the next seat';
  assert (select status from academy_v2.participants where id = people[5]) = 'waitlisted', 'one seat moved two people';
  refused := false;
  begin perform academy_v2.promote_participant(people[7], 'Second promotion try'); exception when check_violation then refused := true; end;
  assert refused, 'a registered person was promoted again';

  -- A transfer frees the seat for the next person.
  perform academy_v2.transfer_participant(people[2], target);
  set constraints all immediate; set constraints all deferred;
  assert (select status from academy_v2.participants where id = people[5]) = 'registered', 'a transfer did not move the next person up';
  assert academy_v2_private.session_confirmed_seats(session) = 4, 'the session is over or under its four seats';

  -- Reserved seats: an order holds two of the five seats and has three names. Its freed seat stays with the order.
  perform academy_v2_private.allocate_session_reservation(target, line, 5);
  for i in 1..5 loop
    reserved := reserved || academy_v2.register_participant_v2(p_session_id => target, p_customer_id => null, p_order_line_id => line,
      p_full_name => 'W13B Reserved ' || i, p_email => null, p_phone => null, p_employee_reference => null);
  end loop;
  assert (select confirmed_seats = 4 and waitlisted_seats = 1 from academy_v2.session_reservations where session_id = target and order_line_id = line), 'the reservation does not hold four of five seats';
  assert (select status from academy_v2.participants where id = reserved[5]) = 'waitlisted', 'the fifth reserved person has a seat';
  -- The seat of the person without an order goes to the waiting reservation, then to its waiting person.
  perform academy_v2.transition_participant((select id from academy_v2.participants where transferred_from_id = people[2]), 'cancel', 'Customer withdrew');
  set constraints all immediate; set constraints all deferred;
  assert (select confirmed_seats = 5 and waitlisted_seats = 0 from academy_v2.session_reservations where session_id = target and order_line_id = line), 'the waiting reservation did not get the free seat';
  assert (select status from academy_v2.participants where id = reserved[5]) = 'registered', 'the reserved person did not get the seat';

  -- Sales does not promote. A cancelled session never promotes.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.promote_participant(people[6], 'Sales asks for a seat'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'a sales rep promoted a participant';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  perform academy_v2.transition_session(session, 'cancel', 'Rule check of a cancelled session');
  set constraints all immediate; set constraints all deferred;
  assert not exists (select 1 from academy_v2.participants where session_id = session and status in ('registered', 'confirmed', 'waitlisted')), 'a cancelled session promoted somebody';
  refused := false;
  begin perform academy_v2.promote_participant(people[6], 'After the cancellation'); exception when check_violation then refused := true; end;
  assert refused, 'a person was promoted into a cancelled session';
end;
$$;

rollback;
