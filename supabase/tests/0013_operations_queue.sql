-- Checks for 20261227090000 (W13-013). Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_a uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at, id limit 1);
  ops_b uuid;
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  other_rep uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and is_sales_supervisor order by created_at limit 1);
  aud_id uuid := (select id from academy_v2.profiles where role = 'auditor' and is_active order by created_at limit 1);
  price record;
  customer uuid;
  contact uuid;
  lead uuid;
  quote uuid;
  named_order uuid;
  shared_order uuid;
  refused boolean;
  result text;
  step integer;
  target uuid;
begin
  -- Two Operations people. The second one is made for this check when the data holds one.
  select id into ops_b from academy_v2.profiles where role = 'operations' and is_active and id <> ops_a order by created_at, id limit 1;
  if ops_b is null then
    update academy_v2.profiles set role = 'operations', is_sales_supervisor = false where id = aud_id;
    ops_b := aud_id;
  end if;

  select p.course_id, p.learning_type, p.currency, p.amount into price
  from academy_v2.course_prices p join academy_v2.courses c on c.id = p.course_id
  where p.is_active and c.is_active and p.amount >= 1000 and p.learning_type <> 'e_learning' order by p.created_at limit 1;
  insert into academy_v2.customers(name, created_by, sap_customer_number) values ('W13B Queue Check Customer', rep_id, '7713013') returning id into customer;
  insert into academy_v2.contacts(customer_id, full_name, email, created_by) values (customer, 'W13B Queue Contact', 'queue.contact@example.test', rep_id) returning id into contact;

  -- Two orders: the first goes to a named person, the second to the shared queue.
  for step in 1..2 loop
    perform set_config('request.jwt.claims', '', true);
    reset role;
    insert into academy_v2.inquiries(customer_id, contact_id, course_id, owner_id, channel, requirement_summary, participant_estimate)
    values (customer, contact, price.course_id, rep_id, 'referral', 'W13B rule check for the Operations queue ' || step, 3) returning id into lead;
    update academy_v2.inquiries set status = 'qualified' where id = lead;
    perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    quote := academy_v2.create_quotation_from_inquiry(lead);
    delete from academy_v2.quotation_lines where quotation_id = quote;
    insert into academy_v2.quotation_lines(quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
    values (quote, price.course_id, price.learning_type, 3, price.amount, price.currency, 'operations_to_assign');
    result := academy_v2.transition_quotation(quote, 'submit', null);
    assert result = 'sent', 'the quotation was not issued: ' || result;
    result := academy_v2.transition_quotation(quote, 'accept', null);
    target := case when step = 1 then ops_a end;
    if step = 1 then
      named_order := academy_v2.convert_quotation_to_order(quote);
      perform academy_v2.prepare_order_v2(named_order, current_date + 30, 'Queue check, named handoff', target);
      result := academy_v2.transition_order(named_order, 'send', null);
    else
      shared_order := academy_v2.convert_quotation_to_order(quote);
      -- No named person: Sales sends to the shared queue.
      perform academy_v2.prepare_order_v2(shared_order, current_date + 30, 'Queue check, shared handoff', null);
      result := academy_v2.transition_order(shared_order, 'send', null);
    end if;
    assert result = 'pending_operations', 'the order did not reach Operations: ' || result;
  end loop;
  assert (select operations_target_id is null from academy_v2.orders where id = shared_order), 'the shared handoff carries a named person';

  -- Both Operations people see both handoffs.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_b, 'role', 'authenticated')::text, true);
  assert (select count(*) from academy_v2.orders where id in (named_order, shared_order)) = 2, 'a colleague does not see the pending handoffs';

  -- A colleague takes the handoff addressed to the absent person, with a reason.
  refused := false;
  begin perform academy_v2.transition_order(named_order, 'accept', null); exception when check_violation then refused := true; end;
  assert refused, 'a handoff addressed to a colleague was taken without a reason';
  result := academy_v2.transition_order(named_order, 'accept', 'The named colleague is on leave this week');
  assert result = 'with_operations', 'the takeover did not accept the order';
  reset role;
  assert (select operations_owner_id = ops_b from academy_v2.orders where id = named_order), 'the order is not with the person who took it';
  assert exists (select 1 from academy_v2.audit_events where entity_id = named_order::text and action = 'order.handoff_taken_over'
    and actor_id = ops_b and reason = 'The named colleague is on leave this week' and details ->> 'target_id' = ops_a::text), 'the takeover is not in the audit trail';

  -- The first person comes back and tries to accept the same handoff. Refused: one acceptance only.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.transition_order(named_order, 'accept', null); exception when check_violation then refused := true; end;
  assert refused, 'the same handoff was accepted twice';

  -- The shared handoff needs no reason. The person who accepts becomes the owner.
  result := academy_v2.transition_order(shared_order, 'accept', null);
  reset role;
  assert (select operations_owner_id = ops_a and status = 'with_operations' from academy_v2.orders where id = shared_order), 'the shared handoff was not accepted';
  assert exists (select 1 from academy_v2.audit_events where entity_id = shared_order::text and action = 'order.handoff_accepted' and details ->> 'from_shared_queue' = 'true'), 'the shared acceptance is not audited';

  -- An accepted order moves to a colleague, with a reason, and the change is recorded.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.set_order_operations_owner(shared_order, ops_b, ''); exception when check_violation then refused := true; end;
  assert refused, 'responsibility moved without a reason';
  perform academy_v2.set_order_operations_owner(shared_order, ops_b, 'Covering during a two week absence');
  reset role;
  assert (select operations_owner_id = ops_b from academy_v2.orders where id = shared_order), 'the accepted order did not move';
  assert exists (select 1 from academy_v2.audit_events where entity_id = shared_order::text and action = 'order.operations_owner_changed'
    and details ->> 'before' = ops_a::text and details ->> 'after' = ops_b::text), 'the ownership change is not in the audit trail';

  -- Sales does not move an accepted order. An inactive or non-Operations person is never the owner.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.set_order_operations_owner(shared_order, ops_a, 'Sales tries to move it'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Sales moved an accepted order';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_b, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.set_order_operations_owner(shared_order, rep_id, 'To a Sales person'); exception when check_violation then refused := true; end;
  assert refused, 'a Sales person became the Operations owner';

  -- A returned order stays visible to Operations, and Sales re-addresses a pending one.
  result := academy_v2.transition_order(shared_order, 'cancel', 'Rule check clean-up');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  update academy_v2.orders set status = 'pending_operations', operations_owner_id = null, operations_target_id = ops_a where id = named_order;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform academy_v2.set_order_operations_owner(named_order, null, 'Named colleague is away, send to the queue');
  reset role;
  assert (select operations_target_id is null from academy_v2.orders where id = named_order), 'Sales did not move the handoff to the shared queue';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  result := academy_v2.transition_order(named_order, 'return', 'Delivery address is missing');
  assert result = 'returned', 'the handoff was not returned';
  assert (select count(*) from academy_v2.orders where id = named_order) = 1, 'Operations lost sight of the returned order';
  reset role;
end;
$$;

rollback;
