-- Checks for 20261227150000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  course uuid := (select id from academy_v2.courses where is_active order by code limit 1);
  online uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  hall uuid;
  small uuid;
  large uuid;
  draft uuid;
  virtual_session uuid;
  refused boolean;
begin
  insert into academy_v2.venues(name, venue_type, capacity) values ('W13C Hall', 'physical', 40) returning id into hall;
  insert into academy_v2.venue_rooms(venue_id, name, capacity) values (hall, 'W13C Small', 10) returning id into small;
  insert into academy_v2.venue_rooms(venue_id, name, capacity) values (hall, 'W13C Large', 30) returning id into large;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  -- A draft saves one seat above the room.
  draft := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'classroom',
    p_trainer_id => null, p_venue_id => hall, p_room_id => small,
    p_starts_at => (current_date + 400 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 400 + time '09:00') at time zone 'UTC',
    p_capacity => 11, p_minimum_participants => 1, p_notes => 'W13C room check');
  set constraints all immediate; set constraints all deferred;

  -- Publication refuses 11 for a room of 10, and nothing changes.
  refused := false;
  begin perform academy_v2.publish_session(draft, true); exception when check_violation then refused := sqlerrm like '%plans 11 seats and the room holds 10%'; end;
  assert refused, 'a session above its room was published';
  assert (select publication_status from academy_v2.sessions where id = draft) = 'draft', 'the refused publication left a trace';

  -- Exactly the room passes. The same seats in a larger room pass too.
  perform academy_v2.set_session_venue_and_seats(draft, hall, small, 10, 1);
  perform academy_v2.publish_session(draft, true);
  set constraints all immediate; set constraints all deferred;
  assert (select publication_status from academy_v2.sessions where id = draft) = 'published', 'seats equal to the room were refused';

  -- A published session does not grow above its room and does not move to a smaller one.
  refused := false;
  begin perform academy_v2.set_session_venue_and_seats(draft, hall, small, 11, 1); exception when check_violation then refused := true; end;
  assert refused, 'a published session grew above its room';
  perform academy_v2.set_session_venue_and_seats(draft, hall, large, 30, 1);
  refused := false;
  begin perform academy_v2.set_session_venue_and_seats(draft, hall, small, 30, 1); exception when check_violation then refused := true; end;
  assert refused, 'a published session moved to a room that is too small';
  -- Room and seats change together in one save.
  perform academy_v2.set_session_venue_and_seats(draft, hall, small, 10, 1);
  set constraints all immediate; set constraints all deferred;

  -- The smallest room of all days counts, on every path into the tables.
  refused := false;
  begin
    perform academy_v2.set_session_venue_and_seats(draft, hall, large, 30, 1);
    perform academy_v2.add_session_schedule_block(draft, null, hall, small,
      (current_date + 401 + time '01:00') at time zone 'UTC', (current_date + 401 + time '09:00') at time zone 'UTC');
    set constraints all immediate;
  exception when check_violation then refused := true; end;
  set constraints all deferred;
  assert refused, 'a second day in a smaller room was accepted';
  refused := false;
  begin
    update academy_v2.sessions set capacity = 12 where id = draft;
    set constraints all immediate;
  exception when check_violation then refused := true; end;
  set constraints all deferred;
  assert refused, 'a direct change passed the room';

  -- A Go decision confirms a session as well.
  perform academy_v2.publish_session(draft, false);
  perform academy_v2.set_session_venue_and_seats(draft, hall, small, 12, 1);
  refused := false;
  begin
    update academy_v2.sessions set go_status = 'go', go_decided_by = ops_id, go_decided_at = now() where id = draft;
    set constraints all immediate;
  exception when check_violation then refused := true; end;
  set constraints all deferred;
  assert refused, 'a Go was recorded above the room';

  -- Virtual training has no room limit.
  virtual_session := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => online, p_room_id => null,
    p_starts_at => (current_date + 400 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 400 + time '09:00') at time zone 'UTC',
    p_capacity => 500, p_minimum_participants => 1, p_notes => 'W13C online check');
  perform academy_v2.publish_session(virtual_session, true);
  set constraints all immediate; set constraints all deferred;
end;
$$;

rollback;
