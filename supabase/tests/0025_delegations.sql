-- Checks for 20261227210000: absence and cover. Run inside a transaction that rolls back.
begin;

do $$
declare
  admin_id uuid; rep uuid; colleague uuid; supervisor uuid; manager uuid; ops uuid; auditor uuid;
  today date := academy_v2_private.manila_today();
  cover uuid;
  message text;
  attempt record;
  customer uuid; lead uuid;
begin
  select id into admin_id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1;
  select id into rep from academy_v2.profiles where role = 'sales' and not is_sales_supervisor and is_active order by created_at limit 1;
  select id into supervisor from academy_v2.profiles where role = 'sales' and is_sales_supervisor and is_active limit 1;
  select id into manager from academy_v2.profiles where role = 'manager' and is_active limit 1;
  select id into ops from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1;
  select id into auditor from academy_v2.profiles where role = 'auditor' and is_active limit 1;
  -- A second plain rep for the test.
  colleague := gen_random_uuid();
  insert into auth.users(id, email) values (colleague, 'cover.rule@tuv-portal.local');
  insert into academy_v2.profiles(id, full_name, role, is_active) values (colleague, 'Cover Rule', 'sales', true)
    on conflict (id) do update set role = 'sales', is_active = true, is_sales_supervisor = false;
  insert into academy_v2.customers(name, created_by) values ('Cover Rule Customer', rep) returning id into customer;
  insert into academy_v2.inquiries(customer_id, owner_id, requirement_summary) values (customer, rep, 'Cover rule requirement') returning id into lead;

  assert not has_table_privilege('authenticated', 'academy_v2.delegations', 'insert, update, delete'), 'a cover is written without the function';
  assert not has_table_privilege('anon', 'academy_v2.delegations', 'select'), 'a signed-out visitor reads covers';
  assert not has_function_privilege('anon', 'academy_v2.create_delegation(uuid, uuid, text, date, date, text)', 'execute'), 'a signed-out visitor plans a cover';

  -- Before the cover the colleague has no hold on the lead.
  perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
  assert not academy_v2_private.can_manage_sales(rep), 'a rep manages the records of a colleague';

  -- Refused plans: who asks, for whom, with whom, which work, when.
  for attempt in select * from (values
    ('a rep plans the absence of a colleague', colleague, rep, colleague, 'sales', today, today + 3, 'leave'),
    ('the supervisor plans work outside Sales', supervisor, ops, admin_id, 'operations', today, today + 3, 'leave'),
    ('the auditor plans', auditor, auditor, manager, 'approvals', today, today + 3, 'leave'),
    ('a rep gets approvals', admin_id, manager, rep, 'approvals', today, today + 3, 'leave'),
    ('the administrator gets approvals', admin_id, manager, admin_id, 'approvals', today, today + 3, 'leave'),
    ('a supervisor gets approvals', admin_id, manager, supervisor, 'approvals', today, today + 3, 'leave'),
    ('Operations gets Sales work', rep, rep, ops, 'sales', today, today + 3, 'leave'),
    ('a person covers for themself', rep, rep, rep, 'sales', today, today + 3, 'leave'),
    ('a first day in the past', rep, rep, colleague, 'sales', today - 1, today + 3, 'leave'),
    ('a last day before the first', rep, rep, colleague, 'sales', today + 3, today, 'leave'),
    ('more than three months', rep, rep, colleague, 'sales', today, today + 93, 'leave'),
    ('no last day', rep, rep, colleague, 'sales', today, null::date, 'leave'),
    ('an unknown kind of work', rep, rep, colleague, 'everything', today, today + 3, 'leave'),
    ('an unknown reason', rep, rep, colleague, 'sales', today, today + 3, 'sick')
  ) v(label, actor, owner, delegate, scope, starts, ends, reason) loop
    perform set_config('request.jwt.claims', json_build_object('sub', attempt.actor, 'role', 'authenticated')::text, true);
    message := null;
    begin
      perform academy_v2.create_delegation(attempt.owner, attempt.delegate, attempt.scope, attempt.starts, attempt.ends, attempt.reason);
    exception when others then message := sqlerrm; end;
    assert message is not null, format('accepted: %s', attempt.label);
  end loop;

  -- The rep plans the own absence. The cover works today and holds the own records of that one person only.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  cover := academy_v2.create_delegation(rep, colleague, 'sales', today, today, 'leave');
  assert exists (select 1 from academy_v2.audit_events where action = 'delegation.created' and entity_id = cover::text and actor_id = rep), 'the plan leaves no audit entry';
  message := null;
  begin perform academy_v2.create_delegation(rep, supervisor, 'sales', today, today + 1, 'leave'); exception when others then message := sqlerrm; end;
  assert message like '%already covers%', 'two people cover the same work';

  perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
  assert academy_v2_private.can_manage_sales(rep), 'the cover opens nothing';
  assert not academy_v2_private.can_manage_sales(supervisor), 'the cover opens the records of a third person';
  assert not academy_v2_private.is_sales_supervisor(), 'the cover gives the supervisor scope';
  assert not academy_v2_private.has_role(array['manager']), 'the cover gives the manager role';
  set local role authenticated;
  update academy_v2.inquiries set next_action = 'Called by the cover' where id = lead;
  reset role;
  assert (select next_action from academy_v2.inquiries where id = lead) = 'Called by the cover', 'the cover does not reach the lead';
  assert (select owner_id from academy_v2.inquiries where id = lead) = rep, 'the owner changed with the cover';

  -- The day after, a planned cover, and an account switched off: no hold.
  update academy_v2.delegations set starts_on = today - 5, ends_on = today - 1 where id = cover;
  assert not academy_v2_private.can_manage_sales(rep), 'the cover works after its last day';
  update academy_v2.delegations set starts_on = today + 1, ends_on = today + 5 where id = cover;
  assert not academy_v2_private.can_manage_sales(rep), 'the cover works before its first day';
  update academy_v2.delegations set starts_on = today, ends_on = today + 5 where id = cover;
  -- Account changes are made by the administrator. The colleague's access is read after each one.
  for attempt in select * from (values ('an inactive account covers', false, 'sales', false), ('the cover survives a change of role', true, 'operations', false), ('the cover is lost for good', true, 'sales', true)) v(label, active, new_role, expected) loop
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    update academy_v2.profiles set is_active = attempt.active, role = attempt.new_role where id = colleague;
    perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
    assert academy_v2_private.can_manage_sales(rep) = attempt.expected, attempt.label;
  end loop;

  -- No chain: whoever covers for the colleague does not reach the first person.
  message := null;
  begin perform academy_v2.create_delegation(colleague, supervisor, 'sales', today + 6, today + 7, 'leave'); exception when others then message := sqlerrm; end;
  assert message is null, 'a later absence of the colleague is refused';
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  message := null;
  begin perform academy_v2.create_delegation(rep, colleague, 'sales', today + 6, today + 8, 'leave'); exception when others then message := sqlerrm; end;
  assert message like '%is absent%', 'an absent person covers';

  -- Ending: an outsider does not, the owner does, once.
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  message := null;
  begin perform academy_v2.end_delegation(cover); exception when others then message := sqlerrm; end;
  assert message is not null, 'an outsider ends a cover';
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.end_delegation(cover);
  message := null;
  begin perform academy_v2.end_delegation(cover); exception when others then message := sqlerrm; end;
  assert message like '%ended already%', 'a cover ends twice';
  perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
  assert not academy_v2_private.can_manage_sales(rep), 'an ended cover works';

  -- The supervisor plans for the team.
  perform set_config('request.jwt.claims', json_build_object('sub', supervisor, 'role', 'authenticated')::text, true);
  perform academy_v2.create_delegation(rep, supervisor, 'sales', today, today + 2, 'other');
  raise notice '0025 delegations: all checks passed';
end $$;

rollback;
