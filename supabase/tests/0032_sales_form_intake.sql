-- Checks for 20261228120000: requests of the sales form, billing details, quotation of a registration, names to the roster.
-- Run inside a transaction that rolls back. All names and numbers are made up.
begin;

do $$
declare
  admin uuid; rep uuid; ops uuid; manager uuid; auditor uuid := gen_random_uuid(); colleague uuid := gen_random_uuid(); supervisor uuid := gen_random_uuid();
  course uuid; room uuid; session_row uuid; answer jsonb; lead uuid; quote uuid; order_row uuid; line uuid; request uuid; late uuid;
  customer uuid; person uuid; refused boolean; message text; detail text; shown integer;
  other_line uuid; lines uuid[]; onsite uuid; second uuid; next_session uuid; roster jsonb;
  names jsonb := '[{"position":1,"full_name":"Juan Rule","email":"team@rule0032.example"},{"position":2,"full_name":"Maria Rule","email":"team@rule0032.example"},{"position":3,"full_name":"Pedro Rule","email":"team@rule0032.example"}]';
  billing jsonb := '{"registered_name":"Rule Form Holdings Inc.","tin":"123-456-789","branch_code":"00000","tax_classification":"zero_rated","tax_agency":"PEZA","tax_certificate_number":"RULE-CERT-1","address":"1 Rule Street","city":"Makati","postal_code":"1200","country":"Philippines"}';
  base jsonb;
begin
  select id into admin from academy_v2.profiles where role = 'administrator' and is_active limit 1;
  select id into ops from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1;
  select id into manager from academy_v2.profiles where role = 'manager' and is_active limit 1;
  select id into rep from academy_v2.profiles where role = 'sales' and not is_sales_supervisor and is_active order by created_at limit 1;
  insert into auth.users(id, email) values (auditor, 'form.auditor@tuv-portal.local'), (colleague, 'form.colleague@tuv-portal.local'), (supervisor, 'form.supervisor@tuv-portal.local');
  insert into academy_v2.profiles(id, full_name, role, is_active) values (auditor, 'Form Auditor', 'auditor', true), (colleague, 'Form Colleague', 'sales', true), (supervisor, 'Form Supervisor', 'sales', true)
    on conflict (id) do update set full_name = excluded.full_name, role = excluded.role, is_active = true;
  update academy_v2.profiles set is_sales_supervisor = true where id = supervisor;

  -- A course with an approved classroom price and one public session with three seats left for it.
  insert into academy_v2.courses(category_id, code, title, duration_minutes, default_capacity) select c.category_id, 'RULE-0032', 'Rule 0032 Internal Auditor', c.duration_minutes, c.default_capacity from academy_v2.courses c limit 1 returning id into course;
  insert into academy_v2.course_prices(course_id, learning_type, amount, currency) values (course, 'classroom', 12500, 'PHP');
  insert into academy_v2.sessions(course_id, learning_type, venue_id, operations_owner_id, status, starts_at, ends_at, capacity, minimum_participants, created_by, offering_type, publication_status)
    select course, 'classroom', s.venue_id, ops, 'open', '2031-03-10 09:00+08', '2031-03-11 17:00+08', 2, 1, ops, 'public', 'published' from academy_v2.sessions s limit 1 returning id into session_row;

  base := jsonb_build_object('request_type', 'registration', 'message_id', '<rule-0032-1@example>', 'fingerprint', repeat('a', 64), 'received_at', '2031-01-05T02:00:00Z',
    'training_title', 'Internal Auditor (rule)', 'course_id', course, 'learning_type', 'classroom', 'session_id', session_row, 'starts_on', '2031-03-10',
    'rep_code', 'rule1', 'rep_name', 'Rule Rep', 'source', 'utm_source=rule', 'customer_name', 'Rule Form Company', 'customer_address', '1 Rule Street, Makati',
    'contact_name', 'Rule Contact', 'contact_title', 'Training Manager', 'contact_email', 'Contact@Rule0032.example', 'contact_phone', '+63 917 000 0000',
    'summary', 'Sales form registration: Internal Auditor (rule)', 'food_restrictions', 'No shellfish (rule)', 'other_requests', '');

  -- Only an Administrator sets the code of a link.
  update academy_v2.profiles set sales_form_code = null where sales_form_code is not null;
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update academy_v2.profiles set sales_form_code = 'RULE1' where id = rep;
  reset role;
  assert (select sales_form_code from academy_v2.profiles where id = rep) is null, 'a sales member set a form code';
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update academy_v2.profiles set sales_form_code = 'RULE1' where id = rep;
  reset role;
  assert (select sales_form_code from academy_v2.profiles where id = rep) = 'RULE1', 'the Administrator could not set a form code';
  assert exists (select 1 from academy_v2.audit_events where action = 'profile.sales_form_code_changed' and entity_id = rep::text), 'the code change left no entry';
  refused := false;
  begin update academy_v2.profiles set sales_form_code = 'RULE1' where id = colleague; exception when unique_violation then refused := true; end;
  assert refused, 'two people hold one form code';

  -- Nobody outside Sales saves a request, and no signed-out visitor calls the functions.
  assert not has_function_privilege('anon', 'academy_v2.import_sales_form_request(jsonb, jsonb, jsonb)', 'execute')
    and not has_function_privilege('anon', 'academy_v2.save_customer_billing(uuid, jsonb)', 'execute')
    and not has_function_privilege('anon', 'academy_v2.mark_billing_copied(uuid)', 'execute')
    and not has_function_privilege('anon', 'academy_v2.register_sales_form_names(uuid)', 'execute')
    and not has_table_privilege('anon', 'academy_v2.customer_billing', 'select'), 'a signed-out visitor reaches the sales form';
  assert not has_table_privilege('authenticated', 'academy_v2.customer_billing', 'insert, update, delete')
    and not has_table_privilege('authenticated', 'academy_v2.sales_form_participants', 'insert, update, delete'), 'the app writes past the functions';
  foreach person in array array[ops, manager, auditor] loop
    perform set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
    set local role authenticated;
    refused := false;
    begin perform academy_v2.import_sales_form_request(base, names, billing); exception when insufficient_privilege then refused := true; end;
    reset role;
    assert refused, 'a role outside Sales saved a form request';
  end loop;

  -- A colleague saves the alert. The code gives the lead to its owner.
  perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
  set local role authenticated;
  answer := academy_v2.import_sales_form_request(base, names, billing);
  reset role;
  lead := (answer ->> 'inquiry_id')::uuid;
  assert (select owner_id = rep and channel = 'sales_form' and status = 'new' and participant_estimate = 3 and course_id = course from academy_v2.inquiries where id = lead), 'the lead has another owner, source or course';
  select i.customer_id into customer from academy_v2.inquiries i where i.id = lead;
  select r.id into request from academy_v2.sales_form_requests r where r.inquiry_id = lead;
  assert (select job_title = 'Training Manager' and email = 'contact@rule0032.example' from academy_v2.contacts where customer_id = customer), 'the contact is incomplete';
  assert exists (select 1 from academy_v2.notifications where recipient_id = rep and dedupe_key = 'lead-owner:' || lead), 'the owner hears nothing';

  -- The same alert again, and the same content from the mailbox of another person.
  foreach message in array array['<rule-0032-1@example>', '<rule-0032-other-mailbox@example>'] loop
    refused := false;
    begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', message), names, billing); exception when check_violation then refused := sqlerrm like 'This form request is already in the portal under INQ-%'; end;
    assert refused, 'the same request was saved twice';
  end loop;

  -- Who reads what.
  for person, message in select * from (values (rep, 'owner'), (supervisor, 'supervisor'), (admin, 'administrator'), (ops, 'operations'), (colleague, 'colleague'), (manager, 'manager'), (auditor, 'auditor')) as x(id, label) loop
    perform set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into shown from academy_v2.sales_form_requests where id = request;
    assert shown = 1, format('the %s does not see the request', message);
    select count(*) into shown from academy_v2.sales_form_participants where request_id = request;
    assert shown = case when message in ('owner', 'supervisor', 'administrator', 'operations') then 3 else 0 end, format('names for the %s: %s', message, shown);
    select count(*) into shown from academy_v2.sales_form_notes where request_id = request;
    assert shown = case when message in ('owner', 'supervisor', 'administrator', 'operations') then 1 else 0 end, format('remarks for the %s: %s', message, shown);
    select count(*) into shown from academy_v2.customer_billing where customer_id = customer;
    assert shown = case when message in ('owner', 'supervisor', 'administrator') then 1 else 0 end, format('billing details for the %s: %s', message, shown);
    reset role;
  end loop;

  -- Billing details: only the people of this customer change them. The audit trail names fields and holds no value.
  foreach person in array array[colleague, ops, manager, auditor] loop
    perform set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
    foreach message in array array['save', 'copy'] loop
      refused := false;
      set local role authenticated;
      begin
        if message = 'save' then perform academy_v2.save_customer_billing(customer, billing); else perform academy_v2.mark_billing_copied(customer); end if;
      exception when insufficient_privilege then refused := true; end;
      reset role;
      assert refused, 'billing details open to the wrong person: ' || message;
    end loop;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform academy_v2.save_customer_billing(customer, billing || '{"city":"Pasig"}');
  perform academy_v2.mark_billing_copied(customer);
  reset role;
  assert (select city = 'Pasig' and finance_copied_by = rep and finance_copied_at is not null from academy_v2.customer_billing where customer_id = customer), 'the billing details did not change';
  assert (select details -> 'fields' from academy_v2.audit_events where action = 'customer.billing_saved' and entity_id = customer::text and actor_id = rep order by id desc limit 1) = '["city"]', 'the entry names other fields';
  assert exists (select 1 from academy_v2.audit_events where action = 'customer.billing_copied_for_finance' and entity_id = customer::text), 'copying left no entry';

  -- The registration skips Qualify and opens its quotation with the approved price and the session.
  set local role authenticated;
  quote := academy_v2.create_quotation_from_inquiry(lead);
  reset role;
  assert (select count(*) = 1 and bool_and(unit_price = 12500 and list_price = 12500 and participant_count = 3 and session_id = session_row and delivery_intent = 'existing_session') from academy_v2.quotation_lines where quotation_id = quote), 'the quotation starts with other lines';
  assert (select approval_status from academy_v2.quotations where id = quote) = 'not_required', 'the list price waits for a Manager';

  -- Names reach the roster only through an order that holds seats. The panel gives the same reason as the button.
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.register_sales_form_names(request); exception when check_violation then refused := true; end;
  assert refused, 'names joined a roster without an order';
  assert (academy_v2.sales_form_roster(request)) ->> 'problem' = 'There is no order with a training for these names yet', 'the panel gives another reason';
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.transition_quotation(quote, 'submit', null);
  perform academy_v2.transition_quotation(quote, 'accept', null);
  order_row := academy_v2.convert_quotation_to_order(quote);
  select l.id into line from academy_v2.order_lines l where l.order_id = order_row;
  -- A lead that goes to a colleague takes its order, the names and the billing details along.
  update academy_v2.inquiries set owner_id = colleague where id = lead;
  assert (select sales_owner_id from academy_v2.orders where id = order_row) = colleague, 'the order stayed with the earlier sales owner';
  for person, shown in select * from (values (rep, 0), (colleague, 1)) as x(id, readers) loop
    perform set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
    set local role authenticated;
    assert (select count(*) from academy_v2.sales_form_participants where request_id = request) = 3 * shown
      and (select count(*) from academy_v2.customer_billing where customer_id = customer) = shown, 'the names or the billing details stayed with the wrong sales owner';
    reset role;
  end loop;
  update academy_v2.inquiries set owner_id = rep where id = lead;
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  refused := false;
  set local role authenticated;
  begin perform academy_v2.register_sales_form_names(request); exception when insufficient_privilege then refused := true; end;
  reset role;
  assert refused, 'a sales member filled the roster';

  -- Two seats are free and three names came, all with one address. The roster holds an address once, and a person
  -- of this customer that Operations entered by hand is not added twice.
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  perform academy_v2.register_participant_v2(session_row, null, line, 'juan rule', 'own.address@rule0032.example', null, null);
  set local role authenticated;
  answer := academy_v2.register_sales_form_names(request);
  reset role;
  assert answer @> '{"registered":1,"waitlisted":1,"already":1,"shared_email":1,"other_email":1}' and (answer ->> 'session_id')::uuid = session_row, 'another result: ' || answer::text;
  assert (select count(distinct participant_id) from academy_v2.sales_form_participants where request_id = request) = 3, 'a name has no participant record';
  assert (academy_v2.register_sales_form_names(request)) @> '{"registered":0,"waitlisted":0,"already":0}', 'a second press added names again';
  assert (select count(*) from academy_v2.participants where session_id = session_row) = 3, 'the roster holds another number of people';

  -- Everyone who reads the names sees who sits on the waiting list. A colleague gets nothing.
  for person, message in select * from (values (rep, 'owner'), (ops, 'operations'), (colleague, 'colleague'), (manager, 'manager')) as x(id, label) loop
    perform set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
    set local role authenticated;
    roster := academy_v2.sales_form_roster(request);
    reset role;
    if message in ('owner', 'operations') then
      assert roster -> 'states' = '{"1":"registered","2":"registered","3":"waitlisted"}' and roster ->> 'problem' is null, 'another roster state: ' || roster::text;
    else
      assert roster is null, 'the roster states are open to the ' || message;
    end if;
  end loop;

  -- A later registration brings names for the order that exists. It opens no second lead.
  perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-2@example>', 'fingerprint', repeat('b', 64), 'order_line_id', line), names, billing); exception when insufficient_privilege then refused := true; end;
  assert refused, 'a colleague added names to the order of another owner';
  -- Without the order, the colleague hears whose order possibly waits for these names, and saves only after a yes.
  refused := false;
  begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-5@example>', 'fingerprint', repeat('e', 64), 'rep_code', ''), names, billing); exception when check_violation then refused := sqlerrm like 'A colleague has an open order for this training: ORD-%'; end;
  assert refused, 'the open order of a colleague stayed unnamed';
  -- Without a portal course nobody knows whether the training is the same, and the message says which one the order has.
  refused := false;
  begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-5@example>', 'fingerprint', repeat('e', 64), 'rep_code', '', 'course_id', '', 'session_id', ''), names, billing);
  exception when check_violation then get stacked diagnostics message = message_text;
    refused := message like 'A colleague has an open order of this customer: ORD-%' and message like '%(' || (select c.title from academy_v2.courses c where c.id = course) || ')'; end;
  assert refused, 'an unknown training passes for the same one: ' || message;

  -- The colleague cannot read the stored billing details, so they stay, and the request names what differs.
  -- The shared contact stays too, also its empty title, and the request holds the person of the form.
  update academy_v2.contacts set job_title = null where customer_id = customer;
  answer := academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-5@example>', 'fingerprint', repeat('e', 64), 'rep_code', '', 'confirmed_new', true, 'billing_choice', 'replace', 'contact_name', 'Other Contact', 'contact_phone', '+63 918 111 1111'),
    '[]', billing || '{"tin":"999-999-999","branch_code":"00009"}');
  second := (answer ->> 'inquiry_id')::uuid;
  assert answer -> 'billing_left' = '["tin","branch_code","city"]', 'the answer names other fields: ' || answer::text;
  assert (select tin = '123-456-789' and branch_code = '00000' and city = 'Pasig' from academy_v2.customer_billing where customer_id = customer), 'a colleague without access replaced the billing details';
  assert (select r.billing_left = '{tin,branch_code,city}' and r.contact_in_form = 'Other Contact, Training Manager, +63 918 111 1111' from academy_v2.sales_form_requests r where r.inquiry_id = second), 'the request does not name what differs';
  assert (select full_name = 'Rule Contact' and job_title is null and phone = '+63 917 000 0000' from academy_v2.contacts where customer_id = customer), 'the contact on record changed';
  update academy_v2.orders set operations_owner_id = ops, status = 'with_operations' where id = order_row;
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);

  -- Its billing details contradict the stored ones: the choice comes first, and "keep" keeps them.
  refused := false;
  begin
    perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-2@example>', 'fingerprint', repeat('b', 64), 'order_line_id', line), '[{"position":1,"full_name":"Late Rule","email":""}]', billing);
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail;
    refused := message = 'This customer already has other billing details' and detail = 'city';
  end;
  assert refused, 'other billing details replaced the stored ones without a question';
  answer := academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-2@example>', 'fingerprint', repeat('b', 64), 'order_line_id', line, 'billing_choice', 'keep'), '[{"position":1,"full_name":"Late Rule","email":""}]', billing);
  assert (answer ->> 'inquiry_id')::uuid = lead and (answer ->> 'order_id')::uuid = order_row, 'the names opened another lead';
  assert (select count(*) from academy_v2.inquiries where customer_id = customer and id <> second) = 1, 'the registration opened a second lead';
  assert (select city from academy_v2.customer_billing where customer_id = customer) = 'Pasig', '"keep" changed the billing details';
  assert exists (select 1 from academy_v2.notifications where recipient_id = ops and title like 'Participant names arrived for ORD-%'), 'Operations hears nothing of the names';
  select r.id into late from academy_v2.sales_form_requests r where r.order_line_id = line;
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  assert (academy_v2.register_sales_form_names(late)) @> '{"registered":0,"waitlisted":1}', 'the late name did not join the waitlist';

  -- A proposal without a code joins the open queue, needs Qualify, and a VAT-registered answer clears the old certificate.
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  answer := academy_v2.import_sales_form_request(base || jsonb_build_object('request_type', 'proposal', 'message_id', '<rule-0032-3@example>', 'fingerprint', repeat('c', 64), 'rep_code', '', 'learning_type', 'onsite', 'session_id', null,
    'participant_count', 12, 'customer_id', customer, 'billing_choice', 'replace'), '[]', '{"tax_classification":"vat_liable"}');
  assert (select owner_id is null and participant_estimate = 12 from academy_v2.inquiries where id = (answer ->> 'inquiry_id')::uuid), 'a request without a code has an owner';
  assert (select tax_classification = 'vat_liable' and tax_agency is null and tax_certificate_number is null and tin = '123-456-789' from academy_v2.customer_billing where customer_id = customer), 'the old certificate stays with a VAT-registered company';
  update academy_v2.inquiries set owner_id = rep where id = (answer ->> 'inquiry_id')::uuid;
  refused := false;
  begin perform academy_v2.create_quotation_from_inquiry((answer ->> 'inquiry_id')::uuid); exception when check_violation then refused := true; end;
  assert refused, 'a proposal skipped Qualify';

  -- The account behind a code is off: the request joins the open queue.
  update academy_v2.profiles set sales_form_code = 'RULE2', is_active = false where id = colleague;
  answer := academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-4@example>', 'fingerprint', repeat('d', 64), 'rep_code', 'RULE2', 'customer_name', 'Rule Form Company Two'), names, '{}');
  assert (select owner_id is null from academy_v2.inquiries where id = (answer ->> 'inquiry_id')::uuid), 'a request went to an account that is off';
  assert not exists (select 1 from academy_v2.customer_billing b join academy_v2.inquiries i on i.customer_id = b.customer_id where i.id = (answer ->> 'inquiry_id')::uuid), 'an empty form left a billing record';

  -- "Keep" fills what the record did not have. With another TIN it takes nothing, and "replace" takes everything.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.save_customer_billing(customer, '{"tin":"111-111-111","address":"1 Rule Street","city":"Pasig"}');
  message := repeat('f', 64);
  refused := false;
  begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-6@example>', 'fingerprint', message, 'order_line_id', line), '[{"position":1,"full_name":"Third Rule","email":""}]', billing);
  exception when check_violation then get stacked diagnostics detail = pg_exception_detail; refused := detail = 'tin,city'; end;
  assert refused, 'the question names other fields: ' || detail;
  -- Maria is on the roster of this order with another address. She stays one person, and Operations hears of the address.
  perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-6@example>', 'fingerprint', message, 'order_line_id', line, 'billing_choice', 'keep'),
    '[{"position":1,"full_name":"Third Rule","email":""},{"position":2,"full_name":"Maria Rule","email":"maria@rule0032.example"}]', billing);
  assert (select tin = '111-111-111' and branch_code is null and city = 'Pasig' and postal_code is null and tax_classification is null and tax_certificate_number is null and registered_name is null
    from academy_v2.customer_billing where customer_id = customer), '"keep" joined the TIN of one company with the details of another';
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  answer := academy_v2.register_sales_form_names((select r.id from academy_v2.sales_form_requests r where r.message_id = '<rule-0032-6@example>'));
  assert answer @> '{"registered":0,"waitlisted":1,"already":1,"shared_email":0,"other_email":1}', 'a corrected address made a second person: ' || answer::text;
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.save_customer_billing(customer, '{"tin":"123-456-789","city":"Pasig"}');
  perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-9@example>', 'fingerprint', repeat('7', 64), 'order_line_id', line, 'billing_choice', 'keep'), '[{"position":1,"full_name":"Fourth Rule","email":""}]', billing);
  assert (select tin = '123-456-789' and branch_code = '00000' and city = 'Pasig' and postal_code is null and tax_classification = 'zero_rated' and tax_certificate_number = 'RULE-CERT-1' and registered_name = 'Rule Form Holdings Inc.'
    from academy_v2.customer_billing where customer_id = customer), '"keep" lost new details of the same company';
  refused := false;
  begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-10@example>', 'fingerprint', repeat('6', 64), 'order_line_id', line), '[{"position":1,"full_name":"Fifth Rule","email":""}]', '{"tin":"222-222-222","branch_code":"00000"}');
  exception when check_violation then get stacked diagnostics detail = pg_exception_detail; refused := detail = 'registered_name,tin,tax_classification,tax_agency,tax_certificate_number,city'; end;
  assert refused, 'the question hides what "replace" removes: ' || detail;
  perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-10@example>', 'fingerprint', repeat('6', 64), 'order_line_id', line, 'billing_choice', 'replace'), '[{"position":1,"full_name":"Fifth Rule","email":""}]', '{"tin":"222-222-222","branch_code":"00000"}');
  assert (select tin = '222-222-222' and branch_code = '00000' and registered_name is null and tax_classification is null and tax_agency is null and tax_certificate_number is null and city is null
    from academy_v2.customer_billing where customer_id = customer), '"replace" left details of the other company';
  -- A value that a rule refuses is not repeated in the message.
  refused := false;
  begin perform academy_v2.save_customer_billing(customer, '{"tin":"111-111-111","registered_name":"x"}');
  exception when check_violation then get stacked diagnostics message = message_text, detail = pg_exception_detail; refused := message = 'One billing field is not valid' and coalesce(detail, '') = ''; end;
  assert refused, 'the refusal repeats the billing details: ' || message || ' ' || coalesce(detail, '');

  -- The course of the form is not in the catalogue, or Sales corrected it: the only line of the order takes the names.
  update academy_v2.sales_form_requests set course_id = null where id = request;
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  assert (academy_v2.sales_form_roster(request)) ->> 'session_id' = session_row::text, 'the only line of the order does not take the names';
  -- With several lines the course decides, then the type.
  insert into academy_v2.order_lines(order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
    select order_row, course, 'onsite', 4, 1000, 'PHP', 'operations_to_assign' returning id into other_line;
  assert (academy_v2.sales_form_roster(request)) ->> 'problem' like 'No line of the order has the course%', 'a line was chosen without a reason';
  update academy_v2.sales_form_requests set course_id = course, learning_type = 'onsite' where id = request;
  assert (academy_v2.sales_form_roster(request)) ->> 'problem' = 'This order holds no seats on a session yet. Schedule the training first', 'the onsite line is not the one';
  update academy_v2.sales_form_requests set learning_type = 'classroom' where id = request;
  assert (academy_v2.sales_form_roster(request)) ->> 'session_id' = session_row::text, 'the classroom line is not the one';
  -- The session is cancelled and Operations books the line again. The names follow, once, and without the person who declined.
  perform academy_v2.correct_participant((select participant_id from academy_v2.sales_form_participants where request_id = request and position = 1), '{"full_name":"Juan P. Rule","phone":"0917 000 0000"}', 'Name as on the ID card');
  perform academy_v2.transition_session(session_row, 'cancel', 'Trainer fell ill');
  roster := academy_v2.sales_form_roster(request);
  assert roster -> 'states' = '{"1":"session_cancelled","2":"session_cancelled","3":"session_cancelled"}', 'the names do not wait for a new session: ' || roster::text;
  assert roster ->> 'problem' = 'This order holds no seats on a session yet. Schedule the training first', 'the cancelled session still takes the names';
  insert into academy_v2.sessions(course_id, learning_type, venue_id, operations_owner_id, status, starts_at, ends_at, capacity, minimum_participants, created_by, offering_type, publication_status)
    select course, 'classroom', s.venue_id, ops, 'open', '2031-04-14 09:00+08', '2031-04-15 17:00+08', 10, 1, ops, 'public', 'published' from academy_v2.sessions s where s.id = session_row returning id into next_session;
  perform academy_v2_private.allocate_session_reservation(next_session, line, 3);
  perform academy_v2.resolve_participant_followup((select participant_id from academy_v2.sales_form_participants where request_id = request and position = 3), 'customer_declined', 'Pedro does not come any more');
  answer := academy_v2.register_sales_form_names(request);
  assert answer @> '{"registered":2,"waitlisted":0,"already":0}' and (answer ->> 'session_id')::uuid = next_session, 'the names did not follow to the new session: ' || answer::text;
  assert (academy_v2.sales_form_roster(request)) -> 'states' = '{"1":"registered","2":"registered","3":"cancelled"}', 'another state after the new session';
  -- What Operations corrected on the first roster goes along, and not the text of the form.
  assert exists (select 1 from academy_v2.participants where session_id = next_session and full_name = 'Juan P. Rule' and phone = '0917 000 0000' and email is not distinct from (
    select x.email from academy_v2.participants x where x.session_id = session_row and x.full_name = 'Juan P. Rule')), 'the correction was lost on the new session';
  assert (academy_v2.register_sales_form_names(request)) @> '{"registered":0,"waitlisted":0,"already":0}', 'a second press added the names to the new session again';
  update academy_v2.orders set status = 'cancelled' where id = order_row;
  assert (academy_v2.sales_form_roster(request)) ->> 'problem' = 'This order is closed', 'a closed order takes names';

  -- A course without a list price opens an empty quotation. A cover reads what the absent owner reads.
  update academy_v2.course_prices set is_active = false where course_id = course;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  answer := academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-7@example>', 'fingerprint', repeat('9', 64), 'customer_name', 'Rule Form Company Three'), names, billing);
  second := (answer ->> 'inquiry_id')::uuid;
  assert (select owner_id = rep from academy_v2.inquiries where id = second), 'the code gave the lead to another person';
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  quote := academy_v2.create_quotation_from_inquiry(second);
  assert not exists (select 1 from academy_v2.quotation_lines where quotation_id = quote), 'a line without an approved price';
  update academy_v2.profiles set is_active = true where id = colleague;
  insert into academy_v2.delegations(owner_id, delegate_id, scope, starts_on, ends_on, reason, created_by) values (rep, colleague, 'sales', current_date - 1, current_date + 1, 'leave', admin);
  perform set_config('request.jwt.claims', json_build_object('sub', colleague, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from academy_v2.sales_form_participants p join academy_v2.sales_form_requests r on r.id = p.request_id where r.inquiry_id = second) = 3
    and (select count(*) from academy_v2.customer_billing b join academy_v2.inquiries i on i.customer_id = b.customer_id where i.id = second) = 1, 'the cover does not read the names or the billing details';
  reset role;

  -- An archived company takes no request. A company with an open lead is not archived, so the lead closes first.
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  perform academy_v2.close_inquiry_lost(second, 'Rule check');
  update academy_v2.customers set status = 'archived' where name = 'Rule Form Company Three';
  refused := false;
  begin perform academy_v2.import_sales_form_request(base || jsonb_build_object('message_id', '<rule-0032-8@example>', 'fingerprint', repeat('8', 64), 'customer_name', 'rule form company three'), names, billing); exception when check_violation then refused := sqlerrm like 'This company is archived%'; end;
  assert refused, 'a request joined an archived company';

  -- The whole run left no name of a form and no tax number in the audit trail.
  assert not exists (select 1 from academy_v2.audit_events where action not in ('participant.registered', 'participant.waitlisted', 'participant.corrected') and details::text ~ '123-456-789|111-111-111|222-222-222|999-999-999|RULE-CERT-1|Juan Rule|Late Rule|Third Rule|Fourth Rule|Fifth Rule|shellfish|team@rule0032'), 'the audit trail holds personal or tax data';
  raise notice '0032 sales form: all checks passed';
end;
$$;

rollback;
