-- Checks for 20261228110000: category audit, names for the audit trail, cover notifications, prices that start later.
-- Run inside a transaction that rolls back.
begin;

do $$
declare
  admin uuid; ops uuid; auditor uuid := gen_random_uuid(); owner uuid := gen_random_uuid(); cover uuid := gen_random_uuid();
  category uuid; customer uuid; lead uuid; person record; batch uuid; course uuid; price numeric; answer jsonb; refused boolean;
  today date := academy_v2_private.manila_today();
begin
  select id into admin from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1;
  select id into ops from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1;
  insert into auth.users(id, email) values (auditor, 'rule.auditor@tuv-portal.local'), (owner, 'rule.owner@tuv-portal.local'), (cover, 'rule.cover@tuv-portal.local');
  insert into academy_v2.profiles(id, full_name, role, is_active) values (auditor, 'Rule Auditor', 'auditor', true), (owner, 'Rule Owner', 'sales', true), (cover, 'Rule Cover', 'sales', true)
    on conflict (id) do update set full_name = excluded.full_name, role = excluded.role, is_active = true;

  -- S15: a category leaves an entry when it is made and when it is switched off.
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  insert into academy_v2.categories(name) values ('Rule category 0031') returning id into category;
  update academy_v2.categories set is_active = false where id = category;
  assert (select array_agg(action order by id) from academy_v2.audit_events where entity_id = category::text) = array['category.created', 'category.updated'], 'a category change leaves no entry';

  -- H8 and H3: the cover hears of the plan, and reads whose work arrives.
  perform academy_v2.create_delegation(owner, cover, 'sales', today, today, 'leave');
  assert exists (select 1 from academy_v2.notifications where recipient_id = cover and title = 'You cover for Rule Owner'), 'the cover hears nothing of the plan';
  assert exists (select 1 from academy_v2.notifications where recipient_id = owner and title = 'Rule Cover covers for you'), 'the absent person hears nothing of a plan made by somebody else';
  insert into academy_v2.customers(name, created_by) values ('Rule Customer 0031', admin) returning id into customer;
  insert into academy_v2.inquiries(customer_id, owner_id, requirement_summary) values (customer, owner, 'Cover rule requirement') returning id into lead;
  assert exists (select 1 from academy_v2.notifications where recipient_id = owner and dedupe_key = 'lead-owner:' || lead and title like '% is assigned to you' and detail = 'Rule Customer 0031'), 'the owner reads another text';
  assert exists (select 1 from academy_v2.notifications where recipient_id = cover and dedupe_key = 'lead-owner:' || lead and title like '% is assigned to Rule Owner' and detail like 'You cover for Rule Owner. %'), 'the cover reads "assigned to you"';

  -- S2: a price of a later day stays out, and today's price stays active.
  select c.id into course from academy_v2.courses c where c.is_active and not exists (select 1 from academy_v2.course_prices p where p.course_id = c.id and p.learning_type = 'onsite' and p.currency = 'PHP') limit 1;
  insert into academy_v2.course_prices(course_id, learning_type, amount, currency) values (course, 'onsite', 1000, 'PHP');
  batch := academy_v2.create_setup_import('course_prices', 'rule.csv', repeat('a', 64), jsonb_build_array(jsonb_build_object('row_number', 2, 'status', 'change', 'message', 'x', 'source', '{}'::jsonb,
    'target', jsonb_build_object('course_id', course, 'learning_type', 'onsite', 'currency', 'PHP'), 'value', jsonb_build_object('amount', 2000, 'effective_from', today + 1))));
  answer := academy_v2.apply_setup_import(batch, (select array_agg(id) from academy_v2.setup_import_rows where batch_id = batch));
  assert (answer ->> 'applied')::integer = 0 and (answer ->> 'stale')::integer = 1, 'a later price is recorded today';
  select amount into price from academy_v2.course_prices where course_id = course and learning_type = 'onsite' and is_active;
  assert price = 1000, 'the price of today is replaced';
  batch := academy_v2.create_setup_import('course_prices', 'rule2.csv', repeat('b', 64), jsonb_build_array(jsonb_build_object('row_number', 2, 'status', 'change', 'message', 'x', 'source', '{}'::jsonb,
    'target', jsonb_build_object('course_id', course, 'learning_type', 'onsite', 'currency', 'PHP'), 'value', jsonb_build_object('amount', 2000, 'effective_from', today))));
  answer := academy_v2.apply_setup_import(batch, (select array_agg(id) from academy_v2.setup_import_rows where batch_id = batch));
  assert (answer ->> 'applied')::integer = 1, 'a price of today is refused';

  -- S14: the auditor reads numbers and names, no other role does.
  assert not has_function_privilege('anon', 'academy_v2.audit_references(text[], bigint)', 'execute'), 'a signed-out visitor reads audit names';
  perform set_config('request.jwt.claims', json_build_object('sub', auditor, 'role', 'authenticated')::text, true);
  assert (select reference from academy_v2.audit_references(array[batch::text])) like 'SET-%', 'the auditor reads no import number';
  assert (select id from academy_v2.audit_references(array[]::text[], (select batch_number from academy_v2.setup_import_batches where id = batch))) = batch::text, 'an import is not found by its number';
  select p.id, p.full_name into person from academy_v2.participants p where academy_v2_private.can_view_session(p.session_id) limit 1;
  if person.id is not null then
    assert (select reference from academy_v2.audit_references(array[person.id::text])) like 'PAR-% ' || person.full_name, 'the auditor reads no participant name';
  end if;
  foreach owner in array array[ops, cover] loop
    perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
    refused := false;
    begin perform * from academy_v2.audit_references(array[batch::text]); exception when insufficient_privilege then refused := true; end;
    assert refused, 'a role without the audit trail reads audit names';
  end loop;
end;
$$;

rollback;
