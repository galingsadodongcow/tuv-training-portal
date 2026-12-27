-- Checks for 20261227060000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active order by created_at limit 1);
  trainer uuid;
  course_a uuid;
  course_b uuid;
  plain uuid;
  numbered uuid;
  batch uuid;
  result jsonb;
  ids bigint[];
  refused boolean;
  old_price uuid;
  audit_before bigint;
begin
  assert admin_id is not null and ops_id is not null and rep_id is not null, 'the rule check needs an administrator, an operations member and a sales member';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into academy_v2.trainers(name) values ('Rule Check Trainer') returning id into trainer;
  select id into course_a from academy_v2.courses c where not exists (select 1 from academy_v2.course_prices p where p.course_id = c.id and p.learning_type = 'e_learning') order by code limit 1;
  select id into course_b from academy_v2.courses c where c.id <> course_a order by code limit 1;
  insert into academy_v2.customers(name, created_by) values ('Rule Check Plain Co', admin_id) returning id into plain;
  insert into academy_v2.customers(name, created_by, sap_customer_number) values ('Rule Check Numbered Co', admin_id, '7700001') returning id into numbered;
  insert into academy_v2.trainer_courses(trainer_id, course_id, qualified_until) values (trainer, course_b, date '2027-06-30');

  -- 1. Trainer qualifications. A preview changes nothing.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  batch := academy_v2.create_setup_import('trainer_qualifications', 'rule-check.csv', repeat('b', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'status', 'new', 'target', jsonb_build_object('trainer_id', trainer, 'course_id', course_a), 'value', jsonb_build_object('qualified_until', '2028-01-31')),
    jsonb_build_object('row_number', 3, 'status', 'change', 'target', jsonb_build_object('trainer_id', trainer, 'course_id', course_b), 'value', jsonb_build_object('qualified_until', '2028-06-30')),
    jsonb_build_object('row_number', 4, 'status', 'unmatched', 'message', 'No trainer with this name.', 'source', jsonb_build_object('trainer', 'Nobody'))));
  assert not exists (select 1 from academy_v2.trainer_courses q where q.trainer_id = trainer and q.course_id = course_a), 'a preview grants no qualification';
  assert (select expected from academy_v2.setup_import_rows where batch_id = batch and row_number = 3) = jsonb_build_object('exists', true, 'is_active', true, 'qualified_until', '2027-06-30'), 'the database notes the portal value itself';
  select array_agg(id) into ids from academy_v2.setup_import_rows where batch_id = batch;
  -- Only the chosen row is recorded. A row that matched nothing is never recorded, chosen or not.
  result := academy_v2.apply_setup_import(batch, array[(select id from academy_v2.setup_import_rows where batch_id = batch and row_number = 2), (select id from academy_v2.setup_import_rows where batch_id = batch and row_number = 4)]);
  assert result = jsonb_build_object('applied', 1, 'stale', 0), format('one chosen row is recorded: %s', result);
  assert exists (select 1 from academy_v2.trainer_courses q where q.trainer_id = trainer and q.course_id = course_a and q.is_active and q.qualified_until = date '2028-01-31'), 'the chosen qualification exists';
  assert (select qualified_until from academy_v2.trainer_courses q where q.trainer_id = trainer and q.course_id = course_b) = date '2027-06-30', 'a row that was not chosen changes nothing';
  refused := false;
  begin perform academy_v2.apply_setup_import(batch, ids); exception when sqlstate '23514' then refused := true; end;
  assert refused, 'a recorded import is not recorded twice';
  result := academy_v2.rollback_setup_import(batch);
  assert result = jsonb_build_object('restored', 1, 'kept', 0), format('the rollback takes the qualification back: %s', result);
  assert exists (select 1 from academy_v2.trainer_courses q where q.trainer_id = trainer and q.course_id = course_a and not q.is_active), 'a rolled back new qualification is switched off, not deleted';

  -- A record that changes after the preview is refused.
  batch := academy_v2.create_setup_import('trainer_qualifications', 'rule-check-2.csv', repeat('c', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'status', 'change', 'target', jsonb_build_object('trainer_id', trainer, 'course_id', course_b), 'value', jsonb_build_object('qualified_until', '2028-06-30'))));
  update academy_v2.trainer_courses q set qualified_until = date '2027-09-30' where q.trainer_id = trainer and q.course_id = course_b;
  select array_agg(id) into ids from academy_v2.setup_import_rows where batch_id = batch;
  result := academy_v2.apply_setup_import(batch, ids);
  assert result = jsonb_build_object('applied', 0, 'stale', 1), format('an out of date row is refused: %s', result);
  assert (select qualified_until from academy_v2.trainer_courses q where q.trainer_id = trainer and q.course_id = course_b) = date '2027-09-30', 'and the later value stays';

  -- 2. Prices. The earlier price is kept as history and comes back on rollback.
  insert into academy_v2.course_prices(course_id, learning_type, amount, currency) values (course_a, 'e_learning', 1000, 'PHP') returning id into old_price;
  batch := academy_v2.create_setup_import('course_prices', 'rule-check.csv', repeat('d', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'status', 'change', 'target', jsonb_build_object('course_id', course_a, 'learning_type', 'e_learning', 'currency', 'PHP'), 'value', jsonb_build_object('amount', 1250.5, 'effective_from', academy_v2_private.manila_today()))));
  select array_agg(id) into ids from academy_v2.setup_import_rows where batch_id = batch;
  result := academy_v2.apply_setup_import(batch, ids);
  assert (result ->> 'applied')::int = 1, 'the price is recorded';
  assert (select count(*) from academy_v2.course_prices where course_id = course_a and learning_type = 'e_learning' and is_active) = 1, 'one active price';
  assert (select amount from academy_v2.course_prices where course_id = course_a and learning_type = 'e_learning' and is_active) = 1250.50, 'with the file amount';
  assert exists (select 1 from academy_v2.course_prices where id = old_price and not is_active and amount = 1000), 'the earlier price is kept as history';
  result := academy_v2.rollback_setup_import(batch);
  assert result = jsonb_build_object('restored', 1, 'kept', 0), 'the price import is rolled back';
  assert (select amount from academy_v2.course_prices where course_id = course_a and learning_type = 'e_learning' and is_active) = 1000, 'the earlier price is active again';

  -- 3. SAP numbers. Operations has no access. A number on file is never replaced.
  refused := false;
  begin perform academy_v2.create_setup_import('customer_sap_numbers', 'x.csv', repeat('e', 64), jsonb_build_array(jsonb_build_object('row_number', 2, 'status', 'new', 'target', jsonb_build_object('customer_id', plain), 'value', jsonb_build_object('sap_customer_number', '7700002'))));
  exception when sqlstate '42501' then refused := true; end;
  assert refused, 'operations does not import SAP numbers';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  audit_before := (select count(*) from academy_v2.audit_events);
  batch := academy_v2.create_setup_import('customer_sap_numbers', 'rule-check.csv', repeat('e', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'status', 'new', 'target', jsonb_build_object('customer_id', plain), 'value', jsonb_build_object('sap_customer_number', '7700002')),
    -- A row an altered app marks as recordable although the customer has a number.
    jsonb_build_object('row_number', 3, 'status', 'change', 'target', jsonb_build_object('customer_id', numbered), 'value', jsonb_build_object('sap_customer_number', '7700009'))));
  select array_agg(id) into ids from academy_v2.setup_import_rows where batch_id = batch;
  result := academy_v2.apply_setup_import(batch, ids);
  assert result = jsonb_build_object('applied', 1, 'stale', 1), format('the empty number is filled, the existing one is refused: %s', result);
  assert (select sap_customer_number from academy_v2.customers where id = plain) = '7700002', 'the number is recorded';
  assert (select sap_customer_number from academy_v2.customers where id = numbered) = '7700001', 'an existing SAP number is never replaced';
  assert (select count(*) from academy_v2.audit_events) > audit_before + 2, 'preview, record and the number change reach the audit trail';
  -- Someone corrects the number by hand after the import. The rollback keeps the later value.
  update academy_v2.customers set sap_customer_number = '7700003' where id = plain;
  result := academy_v2.rollback_setup_import(batch);
  assert result = jsonb_build_object('restored', 0, 'kept', 1), format('a later change is kept: %s', result);
  assert (select sap_customer_number from academy_v2.customers where id = plain) = '7700003', 'the hand correction stays';

  -- 4. Access. Sales reads no import and starts none. Nobody writes the tables directly.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from academy_v2.setup_import_batches) = 0, 'sales reads no import';
  assert (select count(*) from academy_v2.setup_import_rows) = 0, 'and no rows';
  refused := false;
  begin perform academy_v2.rollback_setup_import(batch); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'sales rolls nothing back';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from academy_v2.setup_import_batches where kind = 'customer_sap_numbers') = 0, 'operations does not read SAP number imports';
  assert (select count(*) from academy_v2.setup_import_batches where kind = 'course_prices') >= 1, 'operations reads price imports';
  refused := false;
  begin update academy_v2.setup_import_rows set decision = 'applied'; exception when sqlstate '42501' then refused := true; end;
  assert refused, 'nobody changes import rows directly';
  reset role;
end;
$$;

rollback;
