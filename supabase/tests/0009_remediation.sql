-- Checks for 20261227050000. Run inside a transaction that rolls back. Synthetic identifiers only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  auditor_id uuid := (select id from academy_v2.profiles where role = 'auditor' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_marketing order by created_at limit 1);
  customers_before bigint := (select count(*) from academy_v2.customers);
  payload jsonb := jsonb_build_array(
    jsonb_build_object('finding_key', 'rule-check-a', 'record_id', 'rc-1', 'record_ref', 'RC-1', 'record_label', 'Synthetic one', 'record_href', '/customers', 'area', 'customers', 'rule_title', 'Rule check finding', 'department', 'Sales', 'severity', 'high', 'impact', 'Impact', 'action', 'Action'),
    jsonb_build_object('finding_key', 'rule-check-a', 'record_id', 'rc-2', 'record_ref', 'RC-2', 'record_label', '', 'record_href', '', 'area', 'customers', 'rule_title', 'Rule check finding', 'department', 'Sales', 'severity', 'high'));
  one uuid;
  two uuid;
  item academy_v2.remediation_items%rowtype;
  result jsonb;
  refused boolean;
  seen bigint;
begin
  assert admin_id is not null and ops_id is not null and auditor_id is not null and rep_id is not null, 'the rule check needs an administrator, an operations member, an auditor and a sales member';

  -- 1. Tracking adds each record once.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  assert academy_v2.track_remediation(payload) = 2, 'two records go on the register';
  assert academy_v2.track_remediation(payload) = 0, 'a record already on the register is not added twice';
  select id into one from academy_v2.remediation_items where finding_key = 'rule-check-a' and record_id = 'rc-1';
  select id into two from academy_v2.remediation_items where finding_key = 'rule-check-a' and record_id = 'rc-2';
  assert (select count(*) from academy_v2.remediation_events where item_id in (one, two) and kind = 'opened') = 2, 'each new item has its first history line';
  assert (select record_href from academy_v2.remediation_items where id = two) is null, 'an empty link is stored as none';

  -- 2. An owner makes an open item assigned. A stale version is refused.
  perform academy_v2.update_remediation(one, 1, 'open', ops_id, date '2027-01-15', 'Asked the customer', null, null);
  select * into item from academy_v2.remediation_items where id = one;
  assert item.status = 'assigned' and item.owner_id = ops_id and item.target_date = date '2027-01-15' and item.version = 2, 'owner, target date and status are saved';
  refused := false;
  begin perform academy_v2.update_remediation(one, 1, 'in_progress', ops_id, null, null, null, null); exception when sqlstate '23514' then refused := true; end;
  assert refused, 'a change made on an old copy is refused';

  -- 3. An exception needs a reason and a manager or the administrator.
  refused := false;
  begin perform academy_v2.update_remediation(two, 1, 'approved_exception', null, null, null, null, 'Kept on purpose for the pilot'); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'operations does not approve an exception';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.update_remediation(two, 1, 'approved_exception', null, null, null, null, '  '); exception when sqlstate '23514' then refused := true; end;
  assert refused, 'an exception without a reason is refused';
  perform academy_v2.update_remediation(two, 1, 'approved_exception', null, null, null, null, 'Kept on purpose for the pilot');
  select * into item from academy_v2.remediation_items where id = two;
  assert item.status = 'approved_exception' and item.exception_approved_by = admin_id and item.exception_reason = 'Kept on purpose for the pilot', 'the exception keeps its reason and approver';

  -- 4. Validation. A cleared record resolves the item. A defect that is back reopens it. No answer changes nothing.
  result := academy_v2.validate_remediation(jsonb_build_array(jsonb_build_object('id', one, 'result', 'unknown'), jsonb_build_object('id', two, 'result', 'present')));
  assert result = jsonb_build_object('resolved', 0, 'reopened', 0, 'unchanged', 1, 'unknown', 1), format('no answer and an exception change nothing: %s', result);
  assert (select status from academy_v2.remediation_items where id = one) = 'assigned', 'a check without an answer never resolves an item';
  result := academy_v2.validate_remediation(jsonb_build_array(jsonb_build_object('id', one, 'result', 'cleared'), jsonb_build_object('id', two, 'result', 'cleared')));
  assert (result ->> 'resolved')::int = 1, format('the corrected item is resolved: %s', result);
  select * into item from academy_v2.remediation_items where id = one;
  assert item.status = 'resolved' and item.resolved_by = admin_id and item.resolved_at is not null and item.last_validation = 'cleared', 'the resolved item says who and when';
  assert (select status from academy_v2.remediation_items where id = two) = 'approved_exception', 'an approved exception is never changed by a validation';
  result := academy_v2.validate_remediation(jsonb_build_array(jsonb_build_object('id', one, 'result', 'present')));
  assert (result ->> 'reopened')::int = 1, format('the defect is back, so the item is reopened: %s', result);
  select * into item from academy_v2.remediation_items where id = one;
  assert item.status = 'reopened' and item.resolved_at is null and item.reopen_count = 1, 'a reopened item is no longer resolved and counts the reopening';
  assert (select count(*) from academy_v2.remediation_events where item_id = one and kind = 'reopened') = 1, 'the reopening is in the history';
  -- A resolved item taken up by hand is reopened too.
  perform academy_v2.validate_remediation(jsonb_build_array(jsonb_build_object('id', one, 'result', 'cleared')));
  select * into item from academy_v2.remediation_items where id = one;
  perform academy_v2.update_remediation(one, item.version, 'in_progress', ops_id, null, null, null, null);
  assert (select status from academy_v2.remediation_items where id = one) = 'reopened', 'a resolved item that is taken up again is reopened';
  assert (select reopen_count from academy_v2.remediation_items where id = one) = 2, 'and counted';

  -- An item waiting for validation whose record still shows the defect goes back to work.
  select * into item from academy_v2.remediation_items where id = one;
  perform academy_v2.update_remediation(one, item.version, 'pending_validation', ops_id, null, null, null, null);
  result := academy_v2.validate_remediation(jsonb_build_array(jsonb_build_object('id', one, 'result', 'present')));
  assert (result ->> 'reopened')::int = 1 and (select status from academy_v2.remediation_items where id = one) = 'reopened', 'a failed validation reopens the item';
  assert exists (select 1 from academy_v2.remediation_events where item_id = one and note like 'Validation failed%'), 'and the history says why';

  -- 5. The audit trail has the changes.
  assert (select count(*) from academy_v2.audit_events where entity_type = 'remediation' and action = 'remediation.tracked' and entity_id = 'rule-check-a') = 1, 'tracking is audited';
  assert (select count(*) from academy_v2.audit_events where entity_type = 'remediation' and action = 'remediation.updated' and entity_id in (one::text, two::text)) = 4, 'each saved change is audited';
  assert exists (select 1 from academy_v2.audit_events where action = 'remediation.updated' and entity_id = two::text and reason = 'Kept on purpose for the pilot'), 'the exception reason is in the audit trail';

  -- 6. Access. The auditor reads and does not change. A sales member without Marketing work reads nothing.
  perform set_config('request.jwt.claims', json_build_object('sub', auditor_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into seen from academy_v2.remediation_items where finding_key = 'rule-check-a';
  assert seen = 2, 'the auditor reads the register';
  refused := false;
  begin perform academy_v2.track_remediation(payload); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'the auditor does not add items';
  refused := false;
  begin perform academy_v2.validate_remediation('[]'::jsonb); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'the auditor does not validate';
  refused := false;
  begin update academy_v2.remediation_items set status = 'resolved' where id = one; exception when sqlstate '42501' then refused := true; end;
  assert refused, 'nobody changes the table directly';
  refused := false;
  begin insert into academy_v2.remediation_events(item_id, kind) values (one, 'note'); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'nobody writes history directly';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into seen from academy_v2.remediation_items;
  assert seen = 0, 'a sales member without Marketing work reads no item';
  select count(*) into seen from academy_v2.remediation_events;
  assert seen = 0, 'and no history';
  refused := false;
  begin perform academy_v2.track_remediation(payload); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'and adds none';
  reset role;
  set local role anon;
  refused := false;
  begin perform academy_v2.track_remediation(payload); exception when sqlstate '42501' then refused := true; end;
  assert refused, 'a visitor without sign-in has no access to the functions';
  reset role;

  -- 7. Nothing here touched a business record.
  assert (select count(*) from academy_v2.customers) = customers_before, 'the register never changes a business record';
end;
$$;

rollback;
