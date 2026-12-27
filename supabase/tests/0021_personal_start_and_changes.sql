-- Checks for 20261227170000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_marketing order by created_at limit 1);
  course uuid := (select id from academy_v2.courses where is_active order by code limit 1);
  online uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  first_day date := (now() at time zone 'Asia/Manila')::date + 500;
  shown uuid;
  hidden uuid;
  since timestamptz;
  refused boolean := false;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  shown := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual', p_trainer_id => null, p_venue_id => online, p_room_id => null,
    p_starts_at => (first_day + time '09:00') at time zone 'Asia/Manila', p_ends_at => (first_day + time '17:00') at time zone 'Asia/Manila', p_capacity => 10, p_minimum_participants => 1, p_notes => 'W13C changes');
  hidden := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual', p_trainer_id => null, p_venue_id => online, p_room_id => null,
    p_starts_at => (first_day + time '09:00') at time zone 'Asia/Manila', p_ends_at => (first_day + time '17:00') at time zone 'Asia/Manila', p_capacity => 10, p_minimum_participants => 1, p_notes => 'W13C draft');
  update academy_v2.sessions set publication_status = 'published' where id = shown;
  -- Two moves of one session, and one move of a draft.
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details, occurred_at) values
    (ops_id, 'session.moved', 'session', shown::text, '{"from": "2030-01-01T01:00:00+00:00"}', now() + interval '1 second'),
    (ops_id, 'session.moved', 'session', shown::text, '{"from": "2030-02-01T01:00:00+00:00"}', now() + interval '2 seconds'),
    (ops_id, 'session.moved', 'session', hidden::text, '{"from": "2030-01-01T01:00:00+00:00"}', now() + interval '1 second');

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  assert (select count(*) from academy_v2.marketing_changes(now()) where session_id = shown and change = 'moved') = 1, 'two moves of one session are not one line';
  assert (select was_at from academy_v2.marketing_changes(now()) where session_id = shown and change = 'moved') = '2030-01-01T01:00:00+00:00', 'the line does not start at the first date';
  assert not exists (select 1 from academy_v2.marketing_changes(now()) where session_id = hidden), 'a draft session shows';

  -- First visit: nothing to compare with. The next one after a long break starts where the last one ended.
  delete from academy_v2.user_preferences where profile_id = admin_id;
  assert academy_v2.marketing_visit() is null, 'a first visit has a start';
  update academy_v2.user_preferences set marketing_seen_at = now() - interval '1 day' where profile_id = admin_id;
  since := academy_v2.marketing_visit();
  assert since = now() - interval '1 day', 'the visit does not start at the last one';
  assert academy_v2.marketing_visit() = since, 'a reload moved the start';

  perform academy_v2.set_start_page('/marketing');
  assert (select start_page from academy_v2.user_preferences where profile_id = admin_id) = '/marketing', 'the start page was not kept';
  begin
    perform academy_v2.set_start_page('https://elsewhere.example');
  exception when check_violation then refused := true;
  end;
  assert refused, 'an outside address was accepted as a start page';

  -- Sales without the Marketing capability gets no line.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  assert not exists (select 1 from academy_v2.marketing_changes(now() - interval '1 day')), 'Sales reads the change list';
  assert not has_function_privilege('anon', 'academy_v2.marketing_changes(timestamptz)', 'execute'), 'signed-out visitors reach the change list';
  assert not has_table_privilege('authenticated', 'academy_v2.user_preferences', 'insert'), 'preferences are open to direct writes';

  -- Each person reads only the own row.
  execute 'set local role authenticated';
  assert not exists (select 1 from academy_v2.user_preferences), 'a colleague''s preferences are readable';
  execute 'reset role';
end;
$$;

rollback;
