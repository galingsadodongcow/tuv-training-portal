-- Checks for 20261227040000. Run inside a transaction that rolls back. Synthetic records only.
begin;

-- The participant read as it was before this change, kept here word for word as the reference.
create function pg_temp.reference_participants()
returns table(id uuid, participant_number bigint, session_id uuid, customer_id uuid, order_line_id uuid, full_name text, email text, phone text, employee_reference text, status text, attendance_status text, attended_minutes integer, assessment_status text, assessment_score numeric, certificate_status text, certificate_number text, certificate_issued_at timestamp with time zone, certificate_note text, created_at timestamp with time zone)
language sql stable set search_path = ''
as $reference$
select
    p.id,
    p.participant_number,
    p.session_id,
    p.customer_id,
    p.order_line_id,
    p.full_name,
    case when academy_v2_private.has_role(array['administrator', 'operations']::text[])
      or academy_v2_private.can_manage_sales(coalesce(reservation_order.sales_owner_id, session_order.sales_owner_id))
      then p.email else null end,
    case when academy_v2_private.has_role(array['administrator', 'operations']::text[])
      or academy_v2_private.can_manage_sales(coalesce(reservation_order.sales_owner_id, session_order.sales_owner_id))
      then p.phone else null end,
    case when academy_v2_private.has_role(array['administrator', 'operations']::text[])
      or academy_v2_private.can_manage_sales(coalesce(reservation_order.sales_owner_id, session_order.sales_owner_id))
      then p.employee_reference else null end,
    p.status,
    p.attendance_status,
    p.attended_minutes,
    p.assessment_status,
    p.assessment_score,
    p.certificate_status,
    p.certificate_number,
    p.certificate_issued_at,
    case when academy_v2_private.has_role(array['administrator', 'operations']::text[])
      or academy_v2_private.can_manage_sales(coalesce(reservation_order.sales_owner_id, session_order.sales_owner_id))
      then p.certificate_note else null end,
    p.created_at
  from academy_v2.participants p
  join academy_v2.sessions s on s.id = p.session_id
  left join academy_v2.orders session_order on session_order.id = s.order_id
  left join academy_v2.order_lines reservation_line on reservation_line.id = p.order_line_id
  left join academy_v2.orders reservation_order on reservation_order.id = reservation_line.order_id
  where academy_v2_private.can_view_session(s.id)
$reference$;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  other_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and id <> (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1) order by created_at limit 1);
  person record;
  target record;
  customer uuid;
  lead uuid;
  quotation uuid;
  other_quotation uuid;
  ordered uuid;
  line uuid;
  differences integer;
  result jsonb;
  seen integer;
  campaign uuid;
begin
  assert admin_id is not null and rep_id is not null and other_id is not null, 'the rule check needs an administrator and two sales profiles';

  -- Synthetic records: one company, one lead with quotation and committed order for the rep, one quotation of nobody the rep manages.
  insert into academy_v2.customers(name, created_by) values ('RC list company', admin_id) returning id into customer;
  insert into academy_v2.inquiries(customer_id, owner_id, status, requirement_summary) values (customer, rep_id, 'quoted', 'RC list requirement') returning id into lead;
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id, status) values (lead, customer, rep_id, 'accepted') returning id into quotation;
  insert into academy_v2.orders(quotation_id, inquiry_id, customer_id, sales_owner_id, status) values (quotation, lead, customer, rep_id, 'with_operations') returning id into ordered;
  insert into academy_v2.order_lines(order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
    values (ordered, (select id from academy_v2.courses order by code limit 1), 'classroom', 3, 1000, 'PHP', 'operations_to_assign') returning id into line;
  insert into academy_v2.inquiries(customer_id, owner_id, status, requirement_summary) values (customer, other_id, 'quoted', 'RC list requirement of another owner') returning id into lead;
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id, status) values (lead, customer, other_id, 'sent') returning id into other_quotation;
  -- Participants on up to six sessions of every kind on record, some tied to the rep's order.
  for target in select s.id, row_number() over () as n from (select id from academy_v2.sessions order by offering_type, publication_status, starts_at limit 6) s loop
    insert into academy_v2.participants(session_id, customer_id, full_name, email, phone, employee_reference, order_line_id, created_by)
      values (target.id, customer, 'RC list learner ' || target.n, 'rc' || target.n || '@rule-check.example.com', '+63 900 000 000' || target.n, 'RC-' || target.n,
        case when target.n % 2 = 0 then line end, admin_id);
  end loop;

  -- 1. The faster participant read returns exactly what the earlier one returned, for every person and for a stranger.
  for person in select p.id, p.role from academy_v2.profiles p union all select gen_random_uuid(), 'no profile' loop
    perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);
    select count(*) into differences from (
      (select * from academy_v2_private.list_participants() except select * from pg_temp.reference_participants())
      union all
      (select * from pg_temp.reference_participants() except select * from academy_v2_private.list_participants())) d;
    assert differences = 0, format('the participant read differs for a %s (%s rows)', person.role, differences);
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  assert (select count(*) from academy_v2_private.list_participants() where full_name like 'RC list learner %' and email is not null) > 0, 'the administrator reads contact details';

  -- 2. Each list shows a person what Row Level Security shows them, no more.
  for person in select p.id, p.role from academy_v2.profiles p where p.is_active loop
    perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into seen from academy_v2.quotations;
    result := academy_v2.quotation_list('', 'all', 'number', 'desc', 200, 0);
    assert (result->>'total')::integer = seen and (result->'counts'->>'all')::integer = seen, format('quotations for a %s: list %s, visible %s', person.role, result->>'total', seen);
    select count(*) into seen from academy_v2.orders;
    result := academy_v2.order_list('', 'all', 'number', 'desc', 200, 0);
    assert (result->>'total')::integer = seen, format('orders for a %s', person.role);
    select count(*) into seen from academy_v2.inquiries;
    result := academy_v2.lead_list('', 'all', 'all', 'received', 'desc', 200, 0);
    assert (result->>'total')::integer = seen and (result->'counts'->>'all')::integer = seen, format('leads for a %s', person.role);
    select count(*) into seen from academy_v2.customers;
    result := academy_v2.customer_directory('', 'all', '', false, 'company', 'asc', 200, 0);
    assert (result->>'total')::integer = seen, format('customers for a %s', person.role);
    select count(*) into seen from academy_v2.list_participants();
    result := academy_v2.participant_list('', '', 'name', 'asc', 200, 0);
    assert (result->>'total')::integer = seen, format('participants for a %s', person.role);
    if person.role = 'auditor' or person.role = 'manager' then
      assert not exists (select 1 from jsonb_array_elements(academy_v2.participant_list('RC list learner', '', 'name', 'asc', 200, 0)->'rows') r where r->>'email' is not null),
        format('a %s never reads participant contact details through the list', person.role);
    end if;
    reset role;
  end loop;

  -- 3. The rep reads their own quotation and not the other one.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  result := academy_v2.quotation_list('RC list company', 'all', 'number', 'desc', 50, 0);
  assert exists (select 1 from jsonb_array_elements(result->'rows') r where (r->>'id')::uuid = quotation), 'the rep reads their own quotation';
  assert not exists (select 1 from jsonb_array_elements(result->'rows') r where (r->>'id')::uuid = other_quotation), 'the rep does not read a quotation of another owner';
  reset role;

  -- 4. Search, filter, sort and page are worked out in the database.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  result := academy_v2.customer_directory('rc LIST comp', 'all', '', false, 'company', 'asc', 50, 0);
  assert (result->>'total')::integer = 1 and result->'rows'->0->>'stage' = 'customer' and (result->'rows'->0->>'orders')::integer = 1 and (result->'rows'->0->>'open_leads')::integer = 2,
    format('search without case, stage and counts of one company: %s', result->'rows'->0);
  result := academy_v2.customer_directory('', 'all', '', false, 'company', 'asc', 1, 1);
  assert jsonb_array_length(result->'rows') = 1 and (result->>'total')::integer >= 2, 'a page holds the asked number of rows, the total counts all';
  assert (academy_v2.customer_directory('', 'all', '', false, 'company', 'asc', 1, 0)->'rows'->0->>'name') <> (result->'rows'->0->>'name'), 'the second page starts after the first';
  result := academy_v2.lead_list('RC list requirement', 'all', 'all', 'customer', 'asc', 50, 0);
  assert (result->>'total')::integer = 2 and result->'rows'->0->>'customer_name' = 'RC list company', 'the lead search reads the requirement text and returns the names for the page';
  assert (academy_v2.lead_list('RC list requirement', rep_id::text, 'all', 'received', 'desc', 50, 0)->>'total')::integer = 1, 'the owner filter';
  assert (academy_v2.participant_list('rc3@rule-check', '', 'name', 'asc', 50, 0)->>'total')::integer = 1, 'the participant search reads the email for a person who is allowed to read it';

  -- 5. Campaign results: a lead counts for its first campaign, a committed order counts once, the rest is unattributed.
  reset role;
  insert into academy_v2.campaigns(code, name, channel, created_by) values ('RC-LIST-1', 'RC list campaign', 'email', admin_id) returning id into campaign;
  insert into academy_v2.lead_campaign_touches(inquiry_id, campaign_id, touch_type) values ((select inquiry_id from academy_v2.quotations where id = quotation), campaign, 'primary');
  set local role authenticated;
  result := academy_v2.campaign_list('', '', '', null, '', current_date, 'leads', 'desc', 50, 0, campaign);
  assert (result->>'total')::integer = 1 and result->'rows'->0->'result' @> jsonb_build_object('leads', 1, 'qualifiedLeads', 1, 'quotations', 1, 'orders', 1, 'convertedLeads', 1, 'bookingValue', jsonb_build_object('PHP', 3000)),
    format('the result of one campaign: %s', result->'rows'->0->'result');
  assert (result->>'total_orders')::integer = (result->'unattributed'->>'orders')::integer + 1, 'every committed order is counted once, for a campaign or as unattributed';
  reset role;
end $$;

rollback;
