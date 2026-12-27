-- Checks for 20261227190000, transfers and multi-day qualification. Run inside a transaction that rolls back.
-- Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  mgr_id uuid := (select id from academy_v2.profiles where role = 'manager' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  room_venue uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  first_day date := (now() at time zone 'Asia/Manila')::date + 400;
  course uuid; customer uuid; line uuid; line_order uuid; trainer uuid;
  a uuid; b uuid; p uuid; q uuid; moved uuid; back uuid; two_days uuid;
  refused boolean; seen integer; res record;
begin
  -- A Monday, so the course days fall on business days.
  first_day := first_day + ((8 - extract(isodow from first_day)::integer) % 7);
  select l.id, l.course_id, l.order_id into line, course, line_order from academy_v2.order_lines l order by l.id limit 1;
  assert line is not null, 'the sample data holds no order line';
  update academy_v2.order_lines set learning_type = 'virtual' where id = line;
  insert into academy_v2.customers(name, created_by) values ('W13E Customer', rep_id) returning id into customer;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  a := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (first_day + time '09:00') at time zone 'Asia/Manila', p_ends_at => (first_day + time '17:00') at time zone 'Asia/Manila',
    p_capacity => 3, p_minimum_participants => 1, p_notes => 'W13E from');
  b := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (first_day + 7 + time '09:00') at time zone 'Asia/Manila', p_ends_at => (first_day + 7 + time '17:00') at time zone 'Asia/Manila',
    p_capacity => 1, p_minimum_participants => 1, p_notes => 'W13E to');

  -- 1. Same address twice while active: refused. After a cancellation: accepted, and the old row stays.
  p := academy_v2.register_participant_v2(a, customer, null, 'W13E Person', 'w13e.person@example.test', null, 'E-1');
  refused := false;
  begin perform academy_v2.register_participant_v2(a, customer, null, 'W13E Person', 'W13E.Person@example.test', null, null); exception when unique_violation then refused := true; end;
  assert refused, 'one address holds two active seats';
  refused := false;
  begin perform academy_v2.register_participant_v2(a, customer, null, 'W13E Other', null, null, 'E-1'); exception when unique_violation then refused := true; end;
  assert refused, 'one employee reference holds two active seats';
  perform academy_v2.transition_participant(p, 'cancel', 'Cancelled by the customer');
  q := academy_v2.register_participant_v2(a, customer, null, 'W13E Person', 'w13e.person@example.test', null, 'E-1');
  assert (select status from academy_v2.participants where id = p) = 'cancelled' and (select status from academy_v2.participants where id = q) = 'registered', 'the person does not come back after a cancellation';

  -- 2. Transfer there and back. History stays linked.
  moved := academy_v2.transfer_participant(q, b);
  assert (select status = 'registered' and session_id = b and transferred_from_id = q from academy_v2.participants where id = moved), 'the transfer did not take the free seat';
  assert (select status from academy_v2.participants where id = q) = 'transferred', 'the source registration is not closed';
  back := academy_v2.transfer_participant(moved, a);
  assert (select status = 'registered' and transferred_from_id = moved from academy_v2.participants where id = back), 'the transfer back failed';
  -- Into a full session: waits, never overbooks.
  perform academy_v2.register_participant_v2(b, customer, null, 'W13E Seat Holder', null, null, null);
  moved := academy_v2.transfer_participant(back, b);
  assert (select status from academy_v2.participants where id = moved) = 'waitlisted', 'a transfer overbooked the target';
  refused := false;
  begin perform academy_v2.transfer_participant(back, b); exception when check_violation then refused := true; end;
  assert refused, 'a closed registration was transferred twice';

  -- 3. Transfer with a commercial seat: the seat moves with the person, the ordered total stays.
  perform academy_v2_private.allocate_session_reservation(a, line, 2);
  p := academy_v2.register_participant_v2(a, null, line, 'W13E Ordered', 'w13e.ordered@example.test', null, null);
  assert (select status from academy_v2.participants where id = p) = 'registered', 'no commercial seat';
  update academy_v2.sessions set capacity = 5 where id = b;
  moved := academy_v2.transfer_participant(p, b);
  assert (select sum(requested_seats) from academy_v2.session_reservations where order_line_id = line and session_id in (a, b) and status <> 'released') = 2, 'the transfer changed the ordered seat total';
  back := academy_v2.transfer_participant(moved, a);
  select requested_seats, confirmed_seats, status into res from academy_v2.session_reservations where order_line_id = line and session_id = a;
  assert res.requested_seats = 2 and res.confirmed_seats = 2 and res.status = 'confirmed', format('seats after the way back: %s', res);
  assert (select status from academy_v2.session_reservations where order_line_id = line and session_id = b) = 'released', 'the empty reservation stays open';

  -- 4. A two-day course against a qualification that ends on day one, then on day two.
  insert into academy_v2.trainers(name) values ('W13E Trainer') returning id into trainer;
  insert into academy_v2.trainer_courses(trainer_id, course_id, qualified_until, is_active) values (trainer, course, first_day + 14, true);
  refused := false;
  begin
    perform academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
      p_trainer_id => trainer, p_venue_id => room_venue, p_room_id => null,
      p_starts_at => (first_day + 14 + time '09:00') at time zone 'Asia/Manila', p_ends_at => (first_day + 15 + time '17:00') at time zone 'Asia/Manila',
      p_capacity => 5, p_minimum_participants => 1, p_notes => 'W13E two days');
  exception when check_violation then refused := true; end;
  assert refused, 'a two-day session runs past the qualification end';
  update academy_v2.trainer_courses set qualified_until = first_day + 15 where trainer_id = trainer;
  two_days := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => trainer, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (first_day + 14 + time '09:00') at time zone 'Asia/Manila', p_ends_at => (first_day + 15 + time '17:00') at time zone 'Asia/Manila',
    p_capacity => 5, p_minimum_participants => 1, p_notes => 'W13E two days');
  assert two_days is not null, 'a session inside the qualification is refused';

  -- 5. Operations reads a returned order together with its lines, and only after the handoff.
  update academy_v2.orders set status = 'returned', handoff_sent_at = now() where id = line_order;
  set local role authenticated;
  select count(*) into seen from academy_v2.order_lines where order_id = line_order;
  assert seen > 0, 'Operations reads the returned order without its lines';
  assert not exists (select 1 from academy_v2.order_lines l where not exists (select 1 from academy_v2.orders o where o.id = l.order_id)), 'a line is readable without its order';
  reset role;

  -- 6. A withdrawn public session: closed for a Manager without a PnL record, readable with one.
  assert (select publication_status from academy_v2.sessions where id = a) = 'draft', 'the session is not a draft';
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert not exists (select 1 from academy_v2.sessions where id = two_days), 'a Manager reads a draft without a PnL record';
  reset role;
  insert into academy_v2.session_pnl(session_id) values (two_days);
  set local role authenticated;
  assert exists (select 1 from academy_v2.sessions where id = two_days), 'a Manager does not read the session of a PnL record';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert not exists (select 1 from academy_v2.sessions where id = two_days), 'a sales rep reads a withdrawn session';
  reset role;
end;
$$;

-- 7. Date rules read the Philippine calendar. CREATE OR REPLACE drops this setting, so a later migration has to repeat it.
do $$
declare name text;
begin
  foreach name in array array['prepare_order', 'prepare_order_v2', 'create_quotation_from_inquiry', 'apply_setup_import'] loop
    assert exists (select 1 from pg_proc f join pg_namespace n on n.oid = f.pronamespace
      where n.nspname = 'academy_v2_private' and f.proname = name and 'TimeZone=Asia/Manila' = any(f.proconfig)), name || ' reads the UTC date';
  end loop;
end;
$$;

\echo 'Regression corrections passed'
rollback;
