-- Checks for 20261228113000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  boss_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and is_sales_supervisor order by created_at limit 1);
  other_rep uuid;
  room_venue uuid := (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1);
  course uuid := (select id from academy_v2.courses where is_active and not coalesce(assessment_required, false) and minimum_attendance_percent is null order by created_at, id limit 1);
  today date := academy_v2_private.manila_today();
  company uuid;
  person uuid;
  lead uuid;
  quote uuid;
  bid uuid;
  inside uuid;
  anna uuid;
  ben uuid;
  own uuid;
  campaign uuid;
  answer jsonb;
  old_number text;
  refused boolean;
  said text;
  totals record;
begin
  assert ops_id is not null and rep_id is not null and boss_id is not null and course is not null, 'the sample data misses an account or a course';
  insert into academy_v2.customers(name, created_by) values ('W13N Company', rep_id) returning id into company;
  insert into academy_v2.contacts(customer_id, full_name, email, created_by) values (company, 'Nina Example', 'nina@w13n.example', rep_id) returning id into person;

  -- A load without a signed-in person stays possible (sample data on 1 February).
  perform set_config('request.jwt.claims', '', true);
  insert into academy_v2.inquiries(customer_id, owner_id, status, requirement_summary) values (company, rep_id, 'lost', 'W13N loaded lost lead');

  -- Q4, L2: a new lead closes with a reason. Without a reason it stays open.
  insert into academy_v2.inquiries(customer_id, owner_id, status, requirement_summary) values (company, rep_id, 'new', 'W13N first lead') returning id into lead;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin update academy_v2.inquiries set status = 'lost' where id = lead; exception when check_violation then refused := true; end;
  assert refused, 'a lead closed without a reason';
  refused := false;
  begin perform academy_v2.close_inquiry_lost(lead, ' no '); exception when check_violation then refused := true; end;
  assert refused, 'a two letter reason was accepted';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.close_inquiry_lost(lead, 'Operations tries'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Operations closed a lead';
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  perform academy_v2.close_inquiry_lost(lead, '  The customer has no budget  ');
  assert (select status = 'lost' and closed_reason = 'The customer has no budget' from academy_v2.inquiries where id = lead), 'the lead is not closed with its reason';
  assert exists (select 1 from academy_v2.audit_events where entity_id = lead::text and action = 'inquiry.closed_lost' and reason = 'The customer has no budget'), 'no audit entry for the closed lead';

  -- A lead without an owner needs an owner first. An open RFQ closes its lead itself.
  perform set_config('request.jwt.claims', '', true);
  insert into academy_v2.inquiries(customer_id, status, requirement_summary) values (company, 'new', 'W13N nobody') returning id into lead;
  perform set_config('request.jwt.claims', json_build_object('sub', boss_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.close_inquiry_lost(lead, 'Nobody answers'); exception when check_violation then refused := true; get stacked diagnostics said = message_text; end;
  assert refused and said = 'Assign a Sales owner first', 'a lead without owner: ' || coalesce(said, 'closed');

  -- A sent quotation past its date reads as expired and still belongs to the open ones. The customer declines.
  perform set_config('request.jwt.claims', '', true);
  insert into academy_v2.inquiries(customer_id, owner_id, status, requirement_summary) values (company, rep_id, 'quoted', 'W13N second lead') returning id into lead;
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id, status, issued_at, valid_until) values (lead, company, rep_id, 'sent', now(), today - 1) returning id into quote;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  assert (academy_v2.quotation_list('W13N Company', 'expired', 'quotation', 'desc', 50, 0) ->> 'total')::int = 1, 'the expired filter misses the quotation';
  assert (academy_v2.quotation_list('W13N Company', 'sent', 'quotation', 'desc', 50, 0) ->> 'total')::int = 0, 'an expired quotation still counts as sent';
  assert (academy_v2.quotation_list('W13N Company', '', 'quotation', 'desc', 50, 0) #>> '{rows,0,status}') = 'expired', 'the open list does not say expired';
  perform set_config('request.jwt.claims', '', true);
  update academy_v2.quotations set valid_until = today where id = quote;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  assert (academy_v2.quotation_list('W13N Company', 'sent', 'quotation', 'desc', 50, 0) ->> 'total')::int = 1, 'the last valid day reads as expired';
  perform academy_v2.transition_quotation(quote, 'decline', 'Another provider was cheaper');
  assert (select status = 'declined' and closed_reason = 'Another provider was cheaper' from academy_v2.quotations where id = quote), 'the quotation is not declined';
  assert (select status = 'lost' and closed_reason = 'Another provider was cheaper' from academy_v2.inquiries where id = lead), 'the lead of the declined quotation is open';
  refused := false;
  begin perform academy_v2.transition_quotation(quote, 'accept'); exception when check_violation then refused := true; end;
  assert refused, 'a declined quotation was accepted';

  -- A waiting approval ends with the lead.
  perform set_config('request.jwt.claims', '', true);
  insert into academy_v2.inquiries(customer_id, owner_id, status, requirement_summary) values (company, rep_id, 'quoted', 'W13N third lead') returning id into lead;
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id, status, approval_status, valid_until) values (lead, company, rep_id, 'draft', 'pending', today + 5) returning id into quote;
  perform set_config('request.jwt.claims', json_build_object('sub', boss_id, 'role', 'authenticated')::text, true);
  perform academy_v2.close_inquiry_lost(lead, 'The customer cancelled the plan');
  assert (select status = 'declined' and approval_status = 'not_required' from academy_v2.quotations where id = quote), 'the approval still waits';

  -- L10: Sales corrects, only the Sales Supervisor and the Administrator archive.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  update academy_v2.customers set name = 'W13N Company Corrected' where id = company;
  update academy_v2.contacts set phone = '+63 917 000 0000' where id = person;
  refused := false;
  begin update academy_v2.customers set status = 'archived' where id = company; exception when check_violation then refused := true; end;
  assert refused, 'a sales rep archived a company';
  refused := false;
  begin update academy_v2.contacts set is_active = false where id = person; exception when check_violation then refused := true; end;
  assert refused, 'a sales rep archived a contact';
  perform set_config('request.jwt.claims', json_build_object('sub', boss_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin update academy_v2.customers set status = 'archived' where id = company; exception when check_violation then refused := true; get stacked diagnostics said = message_text; end;
  assert refused and said like '%1 open leads and 0 open orders%', 'a company with an open lead: ' || coalesce(said, 'archived');
  update academy_v2.contacts set is_active = false where id = person;
  update academy_v2.inquiries set owner_id = rep_id where customer_id = company and owner_id is null;
  perform academy_v2.close_inquiry_lost((select id from academy_v2.inquiries where requirement_summary = 'W13N nobody'), 'Nobody answers');
  update academy_v2.customers set status = 'archived' where id = company;
  update academy_v2.customers set status = 'active' where id = company;

  -- W6: an internal session puts a person without a customer on the one record of TÜV Rheinland.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  inside := academy_v2.create_catalogue_session(p_offering_type => 'internal', p_course_id => course, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => room_venue, p_room_id => null,
    p_starts_at => (today + 910 + time '09:00') at time zone 'Asia/Manila', p_ends_at => (today + 910 + time '17:00') at time zone 'Asia/Manila',
    p_capacity => 5, p_minimum_participants => 1, p_notes => 'W13N internal');
  anna := academy_v2.register_participant_v2(inside, null, null, 'Ana Exmple', 'ana@w13n.example');
  ben := academy_v2.register_participant_v2(inside, null, null, 'Ben Example', 'ben@w13n.example');
  select id into own from academy_v2.customers where is_own_company;
  assert own is not null and (select count(*) from academy_v2.participants where session_id = inside and customer_id = own) = 2, 'own staff are not on one record';
  assert (select name from academy_v2.customers where id = own) = 'TÜV Rheinland', 'the record has another name';
  perform set_config('request.jwt.claims', json_build_object('sub', boss_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin update academy_v2.customers set status = 'archived' where id = own; exception when check_violation then refused := true; end;
  assert refused, 'the own company was archived';
  assert not exists (select 1 from jsonb_array_elements(academy_v2.customer_directory('', '', '', true, 'company', 'asc', 200, 0) -> 'rows') r where (r ->> 'id')::uuid = own), 'the own company counts as missing its SAP number';

  -- D10: only Operations, with a reason, one email per session.
  refused := false;
  begin perform academy_v2.correct_participant(anna, '{"full_name":"Ana Example"}', 'Spelling'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Sales corrected a participant';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.correct_participant(anna, '{"email":" BEN@w13n.example "}', 'Wrong address'); exception when unique_violation then refused := true; end;
  assert refused, 'two people share one email on a session';
  refused := false;
  begin perform academy_v2.correct_participant(anna, '{"full_name":"Ana Example"}', 'x'); exception when check_violation then refused := true; end;
  assert refused, 'a correction without a reason was accepted';

  -- The name on an issued certificate: old number revoked, new number issued.
  perform set_config('request.jwt.claims', '', true);
  update academy_v2.sessions set status = 'completed' where id = inside;
  update academy_v2.participants set status = 'completed', attendance_status = 'present', attended_minutes = 480, required_minutes = 480,
    assessment_status = 'not_required', certificate_status = 'issued', certificate_number = 'CERT-W13N-' || right(id::text, 6), certificate_issued_at = now(), certificate_issued_by = ops_id
  where session_id = inside;
  insert into academy_v2.session_certificate_signoffs(session_id, requested_by, requested_at, signed_by, signed_at)
  values (inside, ops_id, now(), (select id from academy_v2.profiles where role = 'manager' and is_active limit 1), now());
  select certificate_number into old_number from academy_v2.participants where id = anna;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  answer := academy_v2.correct_participant(anna, '{"phone":"+63 917 111 1111"}', 'New phone number');
  assert answer ->> 'certificate' = 'none' and (select certificate_number from academy_v2.participants where id = anna) = old_number, 'a phone number replaced a certificate';
  answer := academy_v2.correct_participant(anna, '{"full_name":"Ana Example"}', 'Spelling on the certificate');
  assert answer ->> 'certificate' = 'reissued' and answer ->> 'old_number' = old_number and answer ->> 'new_number' <> old_number, 'the certificate was not issued again: ' || answer::text;
  assert (select full_name = 'Ana Example' and certificate_status = 'issued' and certificate_number = answer ->> 'new_number' and email = 'ana@w13n.example' from academy_v2.participants where id = anna), 'the participant does not hold the new certificate';
  assert exists (select 1 from academy_v2.audit_events where entity_id = anna::text and action = 'participant.certificate_revoked' and details ->> 'certificate_number' = old_number), 'the old number is not revoked in the audit trail';
  -- Without a valid sign-off the new certificate waits. A failed result gets none.
  perform set_config('request.jwt.claims', '', true);
  delete from academy_v2.session_certificate_signoffs where session_id = inside;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  answer := academy_v2.correct_participant(ben, '{"full_name":"Benjamin Example"}', 'Full first name');
  assert answer ->> 'certificate' = 'waiting_for_signoff' and (select certificate_status from academy_v2.participants where id = ben) = 'eligible', 'the certificate did not wait for the Manager';
  perform set_config('request.jwt.claims', '', true);
  update academy_v2.participants set attendance_status = 'partial', attended_minutes = 200 where id = anna;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.correct_participant(anna, '{"full_name":"Anna Example"}', 'Second spelling'); exception when check_violation then refused := true; end;
  assert refused and (select full_name from academy_v2.participants where id = anna) = 'Ana Example', 'a result below the rule got a new certificate';

  -- M6: Marketing reads the order totals of every campaign. Others read none.
  perform set_config('request.jwt.claims', '', true);
  update academy_v2.profiles set is_marketing = true where id = rep_id;
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  select count(distinct order_id) as orders, coalesce(sum(value), 0) as value into totals from academy_v2_private.campaign_orders();
  assert totals.orders = (select count(*) from academy_v2.orders where status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')), 'Marketing reads only a part of the orders';
  assert totals.value = (select coalesce(sum(l.participant_count * l.unit_price), 0) from academy_v2.order_lines l join academy_v2.orders o on o.id = l.order_id where o.status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')), 'the booking value differs from the order lines';
  assert (academy_v2.campaign_list('', '', '', null, '', today, 'starts', 'desc', 50, 0) ->> 'total_orders')::int = totals.orders, 'the campaign list counts other orders';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  update academy_v2.profiles set is_marketing = false where id = ops_id and is_marketing;
  assert not exists (select 1 from academy_v2_private.campaign_orders()), 'an account without Marketing access reads order totals';
end;
$$;

-- The marks are out of reach for a direct write.
set local role authenticated;
do $$
declare refused boolean := false;
begin
  begin update academy_v2.customers set is_own_company = true where false; exception when insufficient_privilege then refused := true; end;
  assert refused, 'a person is able to mark the own company';
  refused := false;
  begin update academy_v2.inquiries set closed_reason = 'typed directly' where false; exception when insufficient_privilege then refused := true; end;
  assert refused, 'the reason is open to direct writes';
end;
$$;
rollback;
