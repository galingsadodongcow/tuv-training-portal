-- Checks for 20261227080000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  mgr_id uuid := (select id from academy_v2.profiles where role = 'manager' and is_active order by created_at limit 1);
  price record;
  customer uuid;
  lead uuid;
  quote uuid;
  line uuid;
  session uuid;
  person uuid;
  waiting uuid;
  refused boolean;
  result text;
  quotation academy_v2.quotations%rowtype;
  events integer;
begin
  -- ---------------------------------------------------------------- Administrator governance
  -- Exactly one active Administrator.
  update academy_v2.profiles set is_active = false where role = 'administrator' and id <> admin_id;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  set local role authenticated;

  refused := false;
  begin update academy_v2.profiles set role = 'manager' where id = admin_id; exception when insufficient_privilege then refused := true; end;
  assert refused, 'an Administrator changed their own role';
  refused := false;
  begin update academy_v2.profiles set is_active = false where id = admin_id; exception when insufficient_privilege then refused := true; end;
  assert refused, 'an Administrator switched their own account off';
  assert (select role = 'administrator' and is_active from academy_v2.profiles where id = admin_id), 'the Administrator row changed';

  -- A second Administrator is appointed, then tries to remove the first. One of two may go, the last may not.
  update academy_v2.profiles set role = 'administrator' where id = ops_id;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  update academy_v2.profiles set is_active = false where id = admin_id;
  assert (select not is_active from academy_v2.profiles where id = admin_id), 'a second Administrator could not switch the first off';
  -- The same person is refused as "self". A database job without a signed-in person meets the last-Administrator rule.
  refused := false;
  begin update academy_v2.profiles set role = 'operations' where id = ops_id; exception when insufficient_privilege then refused := true; end;
  assert refused, 'the remaining Administrator changed their own role';
  reset role;
  perform set_config('request.jwt.claims', '', true);
  refused := false;
  begin update academy_v2.profiles set role = 'operations' where id = ops_id; exception when check_violation then refused := true; end;
  assert refused, 'the last active Administrator was demoted';
  refused := false;
  begin update academy_v2.profiles set is_active = false where id = ops_id; exception when check_violation then refused := true; end;
  assert refused, 'the last active Administrator was switched off';
  update academy_v2.profiles set is_active = true where id = admin_id;
  update academy_v2.profiles set role = 'operations' where id = ops_id;

  -- ---------------------------------------------------------------- Effective discount
  select p.course_id, p.learning_type, p.currency, p.amount into price
  from academy_v2.course_prices p join academy_v2.courses c on c.id = p.course_id
  where p.is_active and c.is_active and p.amount >= 1000 and p.learning_type <> 'e_learning' order by p.created_at limit 1;
  assert price.course_id is not null, 'the check needs one active course price';

  insert into academy_v2.customers(name, created_by) values ('W13A Rule Check Customer', rep_id) returning id into customer;
  insert into academy_v2.inquiries(customer_id, course_id, owner_id, channel, requirement_summary, participant_estimate)
  values (customer, price.course_id, rep_id, 'referral', 'W13A rule check for the effective discount', 4) returning id into lead;
  update academy_v2.inquiries set status = 'qualified' where id = lead;

  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  quote := academy_v2.create_quotation_from_inquiry(lead);
  delete from academy_v2.quotation_lines where quotation_id = quote;

  -- Exactly 10% below list by price alone needs no approval.
  insert into academy_v2.quotation_lines(quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
  values (quote, price.course_id, price.learning_type, 4, round(price.amount * 0.9, 2), price.currency, 'operations_to_assign') returning id into line;
  select * into quotation from academy_v2.quotations where id = quote;
  assert (select list_price = price.amount from academy_v2.quotation_lines where id = line), 'the line did not keep the approved list price';
  assert quotation.approval_status = 'not_required' and quotation.effective_discount_percent = 10, format('10%% by price: %s %s', quotation.approval_status, quotation.effective_discount_percent);

  -- One centavo-step lower crosses the limit.
  update academy_v2.quotation_lines set unit_price = round(price.amount * 0.9, 2) - 0.01 where id = line; -- one cent under 90% of the list price
  select * into quotation from academy_v2.quotations where id = quote;
  assert quotation.approval_status = 'pending' and quotation.approval_basis = 'discount_above_limit', 'a price more than 10% below list needs approval';

  -- A percent discount on top of a price cut counts once, as one net price.
  update academy_v2.quotation_lines set unit_price = round(price.amount * 0.95, 2) where id = line;
  update academy_v2.quotations set discount_percent = 5 where id = quote;
  select * into quotation from academy_v2.quotations where id = quote;
  assert quotation.effective_discount_percent = 9.75 and quotation.approval_status = 'not_required', format('5%% on 5%%: %s', quotation.effective_discount_percent);
  update academy_v2.quotations set discount_percent = 6 where id = quote;
  select * into quotation from academy_v2.quotations where id = quote;
  assert quotation.effective_discount_percent = 10.70 and quotation.approval_status = 'pending', format('6%% on 5%%: %s', quotation.effective_discount_percent);

  -- Submit does not issue. The Manager decides.
  result := academy_v2.transition_quotation(quote, 'submit', null);
  assert result = 'draft', 'a quotation above the limit was issued';
  refused := false;
  begin perform academy_v2.transition_quotation(quote, 'approve', null); exception when insufficient_privilege then refused := true; end;
  assert refused, 'a sales rep approved a discount';

  -- Zero price needs a stated reason, then the Manager.
  update academy_v2.quotations set discount_percent = 0 where id = quote;
  update academy_v2.quotation_lines set unit_price = 0 where id = line;
  refused := false;
  begin perform academy_v2.transition_quotation(quote, 'submit', null); exception when check_violation then refused := true; end;
  assert refused, 'a zero price was submitted without a reason';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.transition_quotation(quote, 'approve', null); exception when check_violation then refused := true; end;
  assert refused, 'the Manager approved a zero price without a stated reason';
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update academy_v2.quotations set complimentary_reason = 'Goodwill seat agreed after a cancelled session' where id = quote;
  select * into quotation from academy_v2.quotations where id = quote;
  assert quotation.status = 'draft' and quotation.approval_status = 'pending' and quotation.approval_basis = 'complimentary', 'complimentary training did not go to the Manager';
  refused := false;
  begin
    insert into academy_v2.quotation_lines(quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
    values (quote, price.course_id, 'e_learning', 1, -1, price.currency, 'operations_to_assign');
  exception when check_violation then refused := true; end;
  assert refused, 'a negative price was stored';

  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  result := academy_v2.transition_quotation(quote, 'approve', null);
  select * into quotation from academy_v2.quotations where id = quote;
  assert result = 'sent' and quotation.approval_status = 'approved' and quotation.approved_by = mgr_id, 'the Manager approval did not issue the quotation';
  reset role;

  -- Every price step is in the audit trail.
  select count(*) into events from academy_v2.audit_events
  where entity_type = 'quotation' and entity_id = quote::text and action in ('quotation.line_added', 'quotation.line_changed', 'quotation.discount_changed');
  assert events >= 6, format('price history holds %s entries', events);
  assert exists (select 1 from academy_v2.audit_events where entity_id = quote::text and action = 'quotation.line_changed'
    and details ? 'unit_price_before' and details ? 'unit_price_after'), 'a price change lacks before and after';

  -- An issued quotation keeps its price reference when the catalogue price changes later.
  update academy_v2.course_prices set amount = amount + 500 where course_id = price.course_id and learning_type = price.learning_type and currency = price.currency and is_active;
  update academy_v2.quotation_lines set updated_at = now() where id = line;
  assert (select list_price = price.amount from academy_v2.quotation_lines where id = line), 'an issued quotation lost its price reference';

  -- ---------------------------------------------------------------- Session cancellation
  -- The functions decide by the signed-in person. The checks read tables as the test owner.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  session := academy_v2.create_catalogue_session(p_offering_type => 'public', p_course_id => price.course_id, p_learning_type => 'virtual',
    p_trainer_id => null, p_venue_id => (select id from academy_v2.venues where venue_type = 'virtual' and is_active order by created_at limit 1), p_room_id => null,
    p_starts_at => (current_date + 40 + time '01:00') at time zone 'UTC', p_ends_at => (current_date + 40 + time '09:00') at time zone 'UTC',
    p_capacity => 1, p_minimum_participants => 1, p_notes => 'W13A rule check session');
  person := academy_v2.register_participant_v2(p_session_id => session, p_customer_id => customer, p_order_line_id => null, p_full_name => 'W13A Seated Person', p_email => null, p_phone => null, p_employee_reference => null);
  waiting := academy_v2.register_participant_v2(p_session_id => session, p_customer_id => customer, p_order_line_id => null, p_full_name => 'W13A Waiting Person', p_email => null, p_phone => null, p_employee_reference => null);
  assert (select status from academy_v2.participants where id = waiting) = 'waitlisted', 'the second person is not on the waitlist';

  result := academy_v2.transition_session(session, 'cancel', 'Trainer unavailable, rule check');
  assert result = 'cancelled', 'the session was not cancelled';
  assert not exists (select 1 from academy_v2.participants where session_id = session and status in ('registered', 'confirmed', 'waitlisted')), 'a cancelled session still holds active participants';
  assert (select count(*) from academy_v2.participants where session_id = session and status = 'cancelled' and release_reason = 'session_cancelled' and followup_status = 'open') = 2, 'released participants have no open follow-up';
  assert (select status_before_release from academy_v2.participants where id = person) = 'registered'
    and (select status_before_release from academy_v2.participants where id = waiting) = 'waitlisted', 'the status before the release is lost';
  assert exists (select 1 from academy_v2.audit_events where entity_id = session::text and action = 'session.participants_released' and (details ->> 'participants_released')::integer = 2), 'the release is not audited';

  -- Nobody enters a cancelled session.
  refused := false;
  begin perform academy_v2.register_participant_v2(p_session_id => session, p_customer_id => customer, p_order_line_id => null, p_full_name => 'W13A Late Person', p_email => null, p_phone => null, p_employee_reference => null);
  exception when others then refused := true; end;
  assert refused, 'a cancelled session took a registration';

  -- The follow-up closes with an outcome and a note.
  refused := false;
  begin perform academy_v2.resolve_participant_followup(person, 'rebooked', ''); exception when check_violation then refused := true; end;
  assert refused, 'a follow-up closed without a note';
  result := academy_v2.resolve_participant_followup(person, 'rebooked', 'Moved to the March session by phone');
  assert (select followup_status = 'rebooked' and followup_by = ops_id from academy_v2.participants where id = person), 'the follow-up outcome is not stored';
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.resolve_participant_followup(waiting, 'not_required', 'Sales tries to close'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'Sales closed an Operations follow-up';
  -- A Sales user sees the released people of their own orders only. These two have no order.
  assert (select count(*) from academy_v2.cancellation_followups() f where f.session_id = session) = 0, 'Sales sees released people of orders they do not own';
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  assert (select count(*) from academy_v2.cancellation_followups() f where f.session_id = session) = 2, 'Operations does not see the released people';
  assert (select count(*) from academy_v2.cancellation_followups() f where f.session_id = session and f.followup_status = 'open') = 1, 'the open follow-up count is wrong';
end;
$$;

rollback;
