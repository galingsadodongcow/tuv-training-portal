-- Checks for 20261227130000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  mgr_id uuid := (select id from academy_v2.profiles where role = 'manager' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  customer uuid;
  course uuid := (select course_id from academy_v2.course_prices where learning_type = 'virtual' order by course_id limit 1);
  session uuid;
  people uuid[] := '{}';
  tokens uuid[];
  fresh uuid;
  seen integer;
  events integer;
  refused boolean;
  i integer;
begin
  insert into academy_v2.customers(name, created_by) values ('W13B Survey Customer', rep_id) returning id into customer;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  session := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1), p_room_id => null,
    p_starts_at => (current_date + 40 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 40 + time '09:00') at time zone 'UTC',
    p_capacity => 4, p_minimum_participants => 1, p_notes => 'W13B survey check');
  for i in 1..5 loop
    people := people || academy_v2.register_participant_v2(p_session_id => session, p_customer_id => customer, p_order_line_id => null,
      p_full_name => 'W13B Answer ' || i, p_email => null, p_phone => null, p_employee_reference => null);
  end loop;
  update academy_v2.sessions set status = 'in_progress', publication_status = 'published' where id = session;

  refused := false;
  begin perform academy_v2.issue_survey_links(session); exception when check_violation then refused := true; end;
  assert refused, 'links were made before the survey opened';
  perform academy_v2.set_session_survey(session, 'open', (now() at time zone 'Asia/Manila')::date + 7);

  -- One link each for the four seated people. The waiting person gets none. No link is stored in clear.
  select array_agg(l.token order by array_position(people, l.participant_id)) into tokens from academy_v2.issue_survey_links(session) l;
  assert cardinality(tokens) = 4 and (select count(distinct t) from unnest(tokens) t) = 4, 'not one link per eligible person';
  assert not exists (select 1 from academy_v2.survey_invitations i where i.token_hash = any(select t::text from unnest(tokens) t)), 'a link is stored in clear';
  assert not exists (select 1 from academy_v2.audit_events a, unnest(tokens) t where a.details::text like '%' || t::text || '%'), 'a link stands in the audit trail';
  assert not exists (select 1 from information_schema.columns where table_schema = 'academy_v2' and table_name = 'survey_responses'
    and column_name ~ '(participant|token|invitation|profile|email|name)'), 'the answers hold a personal column';
  refused := false;
  begin perform academy_v2.issue_survey_links(session); exception when check_violation then refused := true; end;
  assert refused, 'a second set of links was made';

  -- A visitor without an account answers once. The second try and an unknown link are refused.
  select count(*) into events from academy_v2.audit_events;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  perform academy_v2.submit_survey_response(tokens[1], 5, 5, 4, 4, 9, 'Answer one', null);
  assert (select state from academy_v2.get_survey_access(tokens[1])) = 'used', 'a used link still opens';
  refused := false;
  begin perform academy_v2.submit_survey_response(tokens[1], 1, 1, 1, 1, 0, null, null); exception when check_violation then refused := true; end;
  assert refused, 'one link gave two answers';
  refused := false;
  begin perform academy_v2.submit_survey_response(gen_random_uuid(), 1, 1, 1, 1, 0, null, null); exception when check_violation then refused := true; end;
  assert refused, 'an unknown link gave an answer';
  refused := false;
  begin perform 1 from academy_v2.survey_invitations; exception when insufficient_privilege then refused := true; end;
  assert refused, 'a visitor read the link list';
  reset role;
  assert (select count(*) from academy_v2.audit_events) = events, 'an answer left a trace in the audit trail';

  -- Replacement: the old link stops, the new one works. A used link is not replaced. Sales makes none.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  fresh := academy_v2.replace_survey_link(people[2]);
  assert not exists (select 1 from academy_v2.get_survey_access(tokens[2])), 'a replaced link still works';
  refused := false;
  begin perform academy_v2.replace_survey_link(people[1]); exception when check_violation then refused := true; end;
  assert refused, 'a used link was replaced';
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.replace_survey_link(people[3]); exception when insufficient_privilege then refused := true; end;
  assert refused, 'a sales rep replaced a link';

  -- A person marked absent loses access.
  update academy_v2.participants set attendance_status = 'absent' where id = people[4];
  assert not exists (select 1 from academy_v2.get_survey_access(tokens[4])), 'an absent person still answers';
  update academy_v2.participants set attendance_status = 'pending' where id = people[4];

  -- Results stay hidden while open, and with two answers after the close. Reopening adds the third.
  perform academy_v2.submit_survey_response(fresh, 4, 4, 4, 4, 8, null, null);
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into seen from academy_v2.survey_responses where session_id = session;
  assert seen = 0, 'results show while the survey is open';
  assert (select answered = 2 and links = 4 and eligible = 4 and not results_open from academy_v2.survey_progress() g where g.session_id = session), 'the progress counts are wrong';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  perform academy_v2.set_session_survey(session, 'close', null);
  assert (select state from academy_v2.get_survey_access(tokens[3])) = 'closed', 'a closed survey still opens';
  refused := false;
  begin perform academy_v2.submit_survey_response(tokens[3], 3, 3, 3, 3, 5, null, null); exception when check_violation then refused := true; end;
  assert refused, 'a closed survey took an answer';
  set local role authenticated;
  select count(*) into seen from academy_v2.survey_responses where session_id = session;
  assert seen = 0, 'two answers are shown';
  reset role;
  perform academy_v2.set_session_survey(session, 'open', (now() at time zone 'Asia/Manila')::date + 7);
  -- The closing date itself still takes answers. The day after refuses them, with nobody closing the survey by hand.
  update academy_v2.session_evaluations set closes_on = (now() at time zone 'Asia/Manila')::date where session_id = session;
  assert (select state from academy_v2.get_survey_access(tokens[3])) = 'open', 'the survey ends before its closing date is over';
  update academy_v2.session_evaluations set closes_on = (now() at time zone 'Asia/Manila')::date - 1 where session_id = session;
  assert (select state from academy_v2.get_survey_access(tokens[3])) = 'closed', 'an expired survey still opens';
  refused := false;
  begin perform academy_v2.submit_survey_response(tokens[3], 3, 3, 3, 3, 5, null, null); exception when check_violation then refused := true; end;
  assert refused, 'an expired survey took an answer';
  update academy_v2.session_evaluations set closes_on = (now() at time zone 'Asia/Manila')::date + 7 where session_id = session;
  perform academy_v2.submit_survey_response(tokens[3], 3, 3, 3, 3, 5, null, null);
  perform academy_v2.set_session_survey(session, 'close', null);
  set local role authenticated;
  select count(*) into seen from academy_v2.survey_responses where session_id = session;
  assert seen = 3, 'three answers stay hidden after the close';
  reset role;
  refused := false;
  begin perform academy_v2.set_session_survey(session, 'open', (now() at time zone 'Asia/Manila')::date + 7); exception when check_violation then refused := true; end;
  assert refused, 'a survey with open results was reopened';

  -- Sales reads neither answers nor counts.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into seen from academy_v2.survey_responses;
  assert seen = 0 and not exists (select 1 from academy_v2.survey_progress()), 'a sales rep reads survey data';
  reset role;
end;
$$;

rollback;
