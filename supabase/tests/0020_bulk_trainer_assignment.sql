-- Checks for 20261227160000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active order by created_at limit 1);
  course uuid := (select id from academy_v2.courses where is_active order by code limit 1);
  other_course uuid := (select id from academy_v2.courses where is_active order by code offset 1 limit 1);
  online uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  coach uuid;
  colleague uuid;
  ids uuid[] := '{}';
  chosen jsonb;
  events integer;
  refused boolean;
  i integer;
begin
  insert into academy_v2.trainers(name) values ('W13C Bulk Trainer') returning id into coach;
  insert into academy_v2.trainers(name) values ('W13C Colleague') returning id into colleague;
  -- Valid until day 419. The two-day session below ends one day later.
  insert into academy_v2.trainer_courses(trainer_id, course_id, qualified_until) values (coach, course, (now() at time zone 'Asia/Manila')::date + 419);
  insert into academy_v2.trainer_courses(trainer_id, course_id) values (colleague, course);
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);

  -- 1 to 3 free days, 4 same time as 1, 5 colleague's, 6 other course, 7 two days with the qualification ending in between.
  for i in 1..7 loop
    ids := ids || academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => case when i = 6 then other_course else course end, p_learning_type => 'virtual',
      p_trainer_id => case when i = 5 then colleague end, p_venue_id => online, p_room_id => null,
      p_starts_at => ((now() at time zone 'Asia/Manila')::date + case i when 4 then 401 when 7 then 419 else 400 + i end + time '09:00') at time zone 'Asia/Manila',
      p_ends_at => ((now() at time zone 'Asia/Manila')::date + case i when 4 then 401 when 7 then 419 else 400 + i end + time '17:00') at time zone 'Asia/Manila',
      p_capacity => 10, p_minimum_participants => 1, p_notes => 'W13C bulk ' || i);
  end loop;
  perform academy_v2.add_session_schedule_block(ids[7], null, online, null,
    ((now() at time zone 'Asia/Manila')::date + 420 + time '09:00') at time zone 'Asia/Manila', ((now() at time zone 'Asia/Manila')::date + 420 + time '17:00') at time zone 'Asia/Manila');
  select jsonb_agg(jsonb_build_object('id', s.id, 'updated_at', s.updated_at)) into chosen from academy_v2.sessions s where s.id = any(ids);
  select count(*) into events from academy_v2.audit_events;

  -- The check names every conflict and changes nothing.
  create temp table preview on commit drop as select * from academy_v2.assign_trainer_to_sessions(coach, chosen, false);
  assert (select count(*) from preview) = 7, 'a chosen session is missing in the check';
  assert (select count(*) from preview where outcome = 'ready') = 3, 'not three sessions are ready';
  assert (select count(*) from preview where session_id in (ids[1], ids[4]) and outcome = 'conflict' and reason like '%another schedule block%') = 1, 'two chosen sessions at one time show no conflict';
  assert (select reason from preview where session_id = ids[5]) like 'Already assigned to W13C Colleague%', 'an existing trainer is not named';
  assert (select reason from preview where session_id = ids[6]) like '%qualified for this course%', 'a missing qualification passed';
  assert (select outcome from preview where session_id = ids[7]) = 'conflict', 'a qualification that ends during the training passed';
  assert not exists (select 1 from academy_v2.sessions where trainer_id = coach) and (select count(*) from academy_v2.audit_events) = events, 'the check changed something';

  -- The save takes the free ones, leaves the rest, and records both.
  create temp table result on commit drop as select * from academy_v2.assign_trainer_to_sessions(coach, chosen, true);
  assert (select count(*) from result where outcome = 'assigned') = 3 and (select count(*) from result where outcome = 'conflict') = 4, 'the save differs from the check';
  assert (select count(*) from academy_v2.sessions where trainer_id = coach) = 3, 'not three sessions were saved';
  assert (select trainer_id from academy_v2.sessions where id = ids[5]) = colleague, 'an existing trainer was overwritten';
  assert not exists (select 1 from academy_v2.session_schedule_blocks where session_id = ids[7] and trainer_id is not null), 'half a session was assigned';
  assert (select count(*) from academy_v2.audit_events where action = 'session.trainer_assigned' and entity_id = any(select unnest(ids)::text)) = 3, 'a saved session has no history';
  assert exists (select 1 from academy_v2.audit_events where action = 'trainer.bulk_assigned' and entity_id = coach::text and (details ->> 'assigned')::integer = 3 and (details ->> 'refused')::integer = 4), 'the summary is not in the audit trail';

  -- Again: nothing new. A stale list is refused per session.
  assert (select count(*) from academy_v2.assign_trainer_to_sessions(coach, (select jsonb_agg(jsonb_build_object('id', s.id, 'updated_at', s.updated_at)) from academy_v2.sessions s where s.trainer_id = coach), true) where outcome = 'already') = 3, 'a repeat did not say already assigned';
  assert (select reason from academy_v2.assign_trainer_to_sessions(coach, jsonb_build_array(jsonb_build_object('id', ids[6], 'updated_at', now() - interval '1 day')), true)) like 'A colleague changed%', 'a stale list was saved';

  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.assign_trainer_to_sessions(coach, chosen, false); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Sales assigned trainers';
end;
$$;

rollback;
