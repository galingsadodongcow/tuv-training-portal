-- Checks for 20261228080000: decision on the price that was shown, contact of a lead chain,
-- notification for a discount percent. Run inside a transaction that rolls back.
begin;

do $$
declare
  rep uuid; other uuid := gen_random_uuid(); manager uuid; ops uuid;
  customer uuid; stranger uuid; person uuid; foreign_person uuid; lead uuid; quote uuid; line uuid; order_id uuid;
  priced record; seen timestamptz; message text; answer text;
begin
  select id into rep from academy_v2.profiles where role = 'sales' and not is_sales_supervisor and is_active order by created_at limit 1;
  select id into manager from academy_v2.profiles where role = 'manager' and is_active limit 1;
  select id into ops from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1;
  insert into auth.users(id, email) values (other, 'contact.rule@tuv-portal.local');
  insert into academy_v2.profiles(id, full_name, role, is_active) values (other, 'Contact Rule', 'sales', true)
    on conflict (id) do update set role = 'sales', is_active = true, is_sales_supervisor = false;
  delete from academy_v2.notifications;
  select p.id, p.course_id, p.learning_type, p.amount, p.currency into priced from academy_v2.course_prices p where p.is_active and p.amount > 100 and p.learning_type <> 'e_learning' limit 1;

  assert not has_function_privilege('anon', 'academy_v2.decide_quotation(uuid, text, timestamptz, text)', 'execute'), 'a signed-out visitor decides prices';
  assert not has_function_privilege('anon', 'academy_v2.set_sales_contact(uuid, uuid)', 'execute'), 'a signed-out visitor sets contacts';

  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  insert into academy_v2.customers(name, created_by, sap_customer_number) values ('Contact Rule Customer', rep, '7712345') returning id into customer;
  insert into academy_v2.customers(name, created_by) values ('Contact Rule Stranger', rep) returning id into stranger;
  insert into academy_v2.contacts(customer_id, full_name, email, created_by) values (customer, 'Rule Contact', 'rule@contact.example', rep) returning id into person;
  insert into academy_v2.contacts(customer_id, full_name, email, created_by) values (stranger, 'Foreign Contact', 'foreign@contact.example', rep) returning id into foreign_person;
  insert into academy_v2.inquiries(customer_id, owner_id, requirement_summary, status) values (customer, rep, 'Contact rule requirement', 'quoted') returning id into lead;
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id) values (lead, customer, rep) returning id into quote;
  insert into academy_v2.quotation_lines(quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
    values (quote, priced.course_id, priced.learning_type, 2, priced.amount, priced.currency, 'operations_to_assign') returning id into line;

  -- The Manager hears a discount percent above the limit. Back within the limit closes the line.
  update academy_v2.quotations set discount_percent = 18 where id = quote;
  assert (select approval_status from academy_v2.quotations where id = quote) = 'pending', 'a discount of 18 percent waits for nobody';
  assert exists (select 1 from academy_v2.notifications where recipient_id = manager and kind = 'approval' and closed_at is null), 'the Manager hears nothing about a discount percent';
  update academy_v2.quotations set discount_percent = 10 where id = quote;
  assert not exists (select 1 from academy_v2.notifications where kind = 'approval' and closed_at is null), 'a request within the limit stays open';

  -- A decision holds for the price that was shown. updated_at is the moment of the transaction, so set the shown moment apart.
  update academy_v2.quotations set discount_percent = 18 where id = quote;
  select updated_at into seen from academy_v2.quotations where id = quote;
  message := null;
  begin perform academy_v2.decide_quotation(quote, 'approve', seen); exception when insufficient_privilege then message := sqlerrm; end;
  assert message = 'Manager approval required', 'Sales decides its own price';
  perform set_config('request.jwt.claims', json_build_object('sub', manager, 'role', 'authenticated')::text, true);
  foreach answer in array array['approve', 'reject'] loop
    message := null;
    begin perform academy_v2.decide_quotation(quote, answer, seen - interval '1 second', 'Too low for us'); exception when check_violation then message := sqlerrm; end;
    assert message like 'This quotation changed after you opened the page%', 'an old page decides: ' || answer;
    message := null;
    begin perform academy_v2.decide_quotation(quote, answer, null, 'Too low for us'); exception when check_violation then message := sqlerrm; end;
    assert message like 'This quotation changed after you opened the page%', 'a page without a moment decides: ' || answer;
  end loop;
  assert (select approval_status from academy_v2.quotations where id = quote) = 'pending', 'a refused decision changed the quotation';

  -- The list price moved while the request waited: the Manager looks again, then decides.
  update academy_v2.course_prices set amount = amount + 100 where id = priced.id;
  answer := academy_v2.decide_quotation(quote, 'approve', seen);
  assert answer = 'review_again', 'a new list price passes unseen';
  assert (select list_price from academy_v2.quotation_lines where id = line) = priced.amount + 100, 'the new list price is not shown next';
  assert (select approval_status from academy_v2.quotations where id = quote) = 'pending', 'the request left the queue';
  select updated_at into seen from academy_v2.quotations where id = quote;
  assert academy_v2.decide_quotation(quote, 'approve', seen) = 'sent', 'the Manager is not able to approve what is shown';
  assert (select approved_by from academy_v2.quotations where id = quote) = manager, 'the approval has no name';

  -- An order without a contact gets one, on the whole chain.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.transition_quotation(quote, 'accept');
  order_id := academy_v2.convert_quotation_to_order(quote);
  perform academy_v2.prepare_order_v2(order_id, (now() at time zone 'Asia/Manila')::date + 30, 'Deliver at the office of the customer', null);
  message := null;
  begin perform academy_v2.transition_order(order_id, 'send'); exception when check_violation then message := sqlerrm; end;
  assert message like 'Customer contact%', 'an order without a contact leaves Sales';
  message := null;
  begin perform academy_v2.set_sales_contact(lead, foreign_person); exception when check_violation then message := sqlerrm; end;
  assert message like 'Choose an active contact%', 'the contact of another customer is accepted';
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  message := null;
  begin perform academy_v2.set_sales_contact(lead, person); exception when insufficient_privilege then message := sqlerrm; end;
  assert message is not null, 'another rep sets the contact';
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.set_sales_contact(lead, person);
  assert (select contact_id from academy_v2.inquiries where id = lead) = person
    and (select contact_id from academy_v2.quotations where id = quote) = person
    and (select contact_id from academy_v2.orders where id = order_id) = person, 'the contact misses a record';
  assert (select approval_status from academy_v2.quotations where id = quote) = 'approved', 'a contact resets the approval';
  assert exists (select 1 from academy_v2.audit_events where action = 'inquiry.contact_changed' and entity_id = lead::text), 'the contact leaves no history';
  assert academy_v2.transition_order(order_id, 'send') = 'pending_operations', 'the order still does not leave';
  message := null;
  begin perform academy_v2.set_sales_contact(lead, person); exception when check_violation then message := sqlerrm; end;
  assert message like 'Operations holds the order%', 'the contact changes behind Operations';
end;
$$;

rollback;
