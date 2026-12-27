-- Checks for 20261228100000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  other_rep uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor and id <> rep_id order by created_at limit 1);
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  room uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  course uuid := (select id from academy_v2.courses where is_active order by created_at limit 1);
  day timestamptz := date_trunc('day', now()) + interval '910 days 1 hour';
  live uuid;
  quiet uuid;
  asked uuid;
  seen integer;
  words text;
  state text;
  refused boolean;
begin
  insert into academy_v2.sessions(offering_type, course_id, learning_type, venue_id, capacity, minimum_participants, starts_at, ends_at, status, publication_status, operations_owner_id, created_by)
  values ('public', course, 'virtual', room, 10, 1, day, day + interval '8 hours', 'scheduled', 'draft', ops_id, ops_id) returning id into live;
  insert into academy_v2.sessions(offering_type, course_id, learning_type, venue_id, capacity, minimum_participants, starts_at, ends_at, status, publication_status, operations_owner_id, created_by)
  values ('public', course, 'virtual', room, 10, 1, day + interval '7 days', day + interval '7 days 8 hours', 'scheduled', 'draft', ops_id, ops_id) returning id into quiet;
  update academy_v2.profiles set is_marketing = false where id = rep_id;

  -- M2: published, listed live while the first request is still new, then withdrawn.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  update academy_v2.sessions set publication_status = 'published' where id = live;
  insert into academy_v2.session_webshop(session_id, docebo_id, is_live, listed_starts_at, updated_by) values (live, 'W13K-LIVE', true, day, admin_id);
  update academy_v2.sessions set publication_status = 'draft' where id = live;
  select details into words from academy_v2.marketing_requests where session_id = live and status = 'new';
  assert words like '%Take the session off the webshop.%', 'a withdrawn live session does not say that it must come off: ' || coalesce(words, 'no request');

  -- A session that was never listed needs no work after the withdrawal.
  update academy_v2.sessions set publication_status = 'published' where id = quiet;
  update academy_v2.sessions set publication_status = 'draft' where id = quiet;
  assert not exists (select 1 from academy_v2.marketing_requests where session_id = quiet and status = 'new'), 'work stays open for a session that never was on the webshop';

  -- M1: only Marketing reads the withdrawn session, and only while its listing is recorded live.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into seen from academy_v2.sessions where id in (live, quiet);
  execute 'reset role';
  assert seen = 0, 'a sales account without Marketing reads a draft session';
  update academy_v2.profiles set is_marketing = true where id = rep_id;
  execute 'set local role authenticated';
  select count(*) into seen from academy_v2.sessions where id = live;
  assert seen = 1, 'Marketing does not read a withdrawn session that is recorded live';
  select count(*) into seen from academy_v2.sessions where id = quiet;
  assert seen = 0, 'Marketing reads a draft session that is not listed';
  execute 'reset role';
  update academy_v2.session_webshop set is_live = false where session_id = live;
  execute 'set local role authenticated';
  select count(*) into seen from academy_v2.sessions where id = live;
  execute 'reset role';
  assert seen = 0, 'Marketing still reads the draft session after the listing is off';

  -- M5: the date a colleague asks for is agreed, and the history starts with the request.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  asked := academy_v2.create_marketing_request('other', 'W13K request with a date', (now() at time zone 'Asia/Manila')::date + 40, null);
  assert (select due_agreed from academy_v2.marketing_requests where id = asked), 'the asked date is not an agreed date';
  assert exists (select 1 from academy_v2.marketing_request_activity where request_id = asked and action = 'created'), 'the history does not start with the request';

  -- M21: the order of the priorities.
  assert (select priority_rank from academy_v2.marketing_requests where id = asked) = 3, 'the normal priority has another rank';
  update academy_v2.marketing_requests set priority = 'critical' where id = asked;
  assert (select priority_rank from academy_v2.marketing_requests where id = asked) = 1, 'the critical priority is not first';

  -- M11: only the person who asked answers, only while Marketing waits, and only on the version they saw.
  refused := false;
  begin perform academy_v2.answer_marketing_request(asked, 1, 'The logo is in the shared folder');
  exception when check_violation then refused := true; end;
  assert refused, 'an answer is taken while nothing is asked';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  perform academy_v2.step_marketing_request(asked, 'await', 1, 'Which logo do we use?', null);
  refused := false;
  begin perform academy_v2.answer_marketing_request(asked, 2, 'Not my request to answer');
  exception when insufficient_privilege then refused := true; end;
  assert refused, 'a person who did not ask answers the request';
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.answer_marketing_request(asked, 1, 'An answer on an old page');
  exception when check_violation then refused := true; end;
  assert refused, 'an answer on an older version is taken';
  refused := false;
  begin perform academy_v2.answer_marketing_request(asked, 2, '  no ');
  exception when check_violation then refused := true; end;
  assert refused, 'an empty answer is taken';
  perform academy_v2.answer_marketing_request(asked, 2, 'The logo is in the shared folder');
  select status into state from academy_v2.marketing_requests where id = asked;
  assert state = 'new', 'an answered request without an owner is not new again: ' || state;
  assert exists (select 1 from academy_v2.marketing_request_activity where request_id = asked and action = 'answer' and note like 'The logo%'), 'the answer is not in the history';
  assert exists (select 1 from academy_v2.audit_events where entity_id = asked::text and action = 'marketing_request.answered'), 'the answer is not in the audit trail';
  assert not has_function_privilege('anon', 'academy_v2.answer_marketing_request(uuid,integer,text)', 'execute'), 'a visitor calls the answer function';

  -- With an owner the work goes on.
  update academy_v2.marketing_requests set assigned_to = admin_id, status = 'awaiting_info' where id = asked;
  perform academy_v2.answer_marketing_request(asked, 3, 'Here is one more detail');
  assert (select status from academy_v2.marketing_requests where id = asked) = 'in_progress', 'an owned request does not go on after the answer';
end;
$$;

rollback;
