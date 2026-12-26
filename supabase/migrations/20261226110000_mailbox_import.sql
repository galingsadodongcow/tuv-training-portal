-- Webshop orders and training requests imported from Outlook emails, the
-- e-learning type, and one visibility rule for all leads: every role sees a lead
-- and its owner, any sales member may take an unassigned lead, and a Sales
-- Supervisor or Administrator may reassign it.

-- E-learning is sold without a session, so sessions keep their three types.
alter table academy_v2.course_prices
  drop constraint course_prices_learning_type_check,
  add constraint course_prices_learning_type_check
    check (learning_type in ('classroom', 'virtual', 'onsite', 'e_learning'));
-- One booking may hold two dates of the same course.
alter table academy_v2.quotation_lines
  drop constraint quotation_lines_learning_type_check,
  add constraint quotation_lines_learning_type_check
    check (learning_type in ('classroom', 'virtual', 'onsite', 'e_learning')),
  add constraint quotation_lines_e_learning_check
    check (learning_type <> 'e_learning' or delivery_intent = 'operations_to_assign'),
  drop constraint quotation_lines_quotation_id_course_id_learning_type_key,
  add constraint quotation_lines_course_session_key
    unique nulls not distinct (quotation_id, course_id, learning_type, session_id);
alter table academy_v2.order_lines
  drop constraint order_lines_learning_type_check,
  add constraint order_lines_learning_type_check
    check (learning_type in ('classroom', 'virtual', 'onsite', 'e_learning')),
  add constraint order_lines_e_learning_check
    check (learning_type <> 'e_learning' or delivery_intent = 'operations_to_assign'),
  drop constraint order_lines_order_id_course_id_learning_type_key,
  add constraint order_lines_course_session_key
    unique nulls not distinct (order_id, course_id, learning_type, session_id);

-- Quotations and orders repeat the owner in their keys. Cascading keeps them in
-- step when a supervisor reassigns a lead that is already quoted or ordered.
alter table academy_v2.quotations
  drop constraint quotations_inquiry_id_customer_id_owner_id_fkey,
  add constraint quotations_inquiry_id_customer_id_owner_id_fkey
    foreign key (inquiry_id, customer_id, owner_id)
    references academy_v2.inquiries(id, customer_id, owner_id) on update cascade on delete restrict;
alter table academy_v2.orders
  drop constraint orders_quotation_id_customer_id_sales_owner_id_fkey,
  add constraint orders_quotation_id_customer_id_sales_owner_id_fkey
    foreign key (quotation_id, customer_id, sales_owner_id)
    references academy_v2.quotations(id, customer_id, owner_id) on update cascade on delete restrict;

-- Every role sees every lead. Quotations, orders and RFQs keep their own scope.
drop policy inquiries_scoped_read on academy_v2.inquiries;
create policy inquiries_team_read on academy_v2.inquiries
for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));

create table academy_v2.mailbox_imports (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null unique references academy_v2.inquiries(id) on delete restrict,
  kind text not null check (kind in ('order', 'enquiry')),
  message_id text unique,
  booking_number text unique,
  received_at timestamptz,
  details jsonb not null check (jsonb_typeof(details) = 'object'),
  created_by uuid not null references academy_v2.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (kind = 'enquiry' or booking_number is not null)
);
create index mailbox_imports_created_by_idx on academy_v2.mailbox_imports(created_by);

-- Participant contact details stay with the people who may already see them.
create table academy_v2.mailbox_import_participants (
  import_id uuid not null references academy_v2.mailbox_imports(id) on delete restrict,
  line_number integer not null check (line_number > 0),
  position integer not null check (position > 0),
  full_name text not null,
  email text not null default '',
  remark text not null default '',
  primary key (import_id, line_number, position)
);

alter table academy_v2.mailbox_imports enable row level security;
alter table academy_v2.mailbox_imports force row level security;
alter table academy_v2.mailbox_import_participants enable row level security;
alter table academy_v2.mailbox_import_participants force row level security;
revoke all on table academy_v2.mailbox_imports, academy_v2.mailbox_import_participants from public, anon, authenticated;
grant select on table academy_v2.mailbox_imports, academy_v2.mailbox_import_participants to authenticated;

create policy mailbox_imports_team_read on academy_v2.mailbox_imports
for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
create policy mailbox_import_participants_scoped_read on academy_v2.mailbox_import_participants
for select to authenticated
using (
  (select academy_v2_private.has_role(array['administrator', 'operations']::text[]))
  or exists (
    select 1 from academy_v2.mailbox_imports m
    join academy_v2.inquiries i on i.id = m.inquiry_id
    where m.id = import_id and academy_v2_private.can_manage_sales(i.owner_id)
  )
);

create function academy_v2_private.import_mailbox_email(
  p_kind text,
  p_message_id text,
  p_booking_number text,
  p_received_at timestamptz,
  p_customer_id uuid,
  p_customer_name text,
  p_customer_address text,
  p_contact_name text,
  p_contact_email text,
  p_contact_phone text,
  p_course_id uuid,
  p_requirement_summary text,
  p_participant_estimate integer,
  p_details jsonb,
  p_participants jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  existing_number bigint;
  target_customer uuid := p_customer_id;
  target_contact uuid;
  new_inquiry uuid;
  new_import uuid;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not academy_v2_private.has_role(array['administrator', 'sales']::text[]) then
    raise exception 'Sales access required' using errcode = '42501';
  end if;

  select i.inquiry_number into existing_number
  from academy_v2.mailbox_imports m
  join academy_v2.inquiries i on i.id = m.inquiry_id
  where m.message_id = nullif(p_message_id, '') or m.booking_number = nullif(p_booking_number, '')
  limit 1;
  if existing_number is not null then
    raise exception 'This email is already in the portal as INQ-%', lpad(existing_number::text, 5, '0') using errcode = '23514';
  end if;

  if target_customer is null then
    select c.id into target_customer from academy_v2.customers c
    where lower(btrim(c.name)) = lower(btrim(p_customer_name));
  end if;
  if target_customer is null then
    insert into academy_v2.customers(name, address, created_by)
    values (btrim(p_customer_name), nullif(btrim(p_customer_address), ''), actor)
    returning id into target_customer;
  end if;

  select c.id into target_contact from academy_v2.contacts c
  where c.customer_id = target_customer and c.email = lower(btrim(p_contact_email));
  if target_contact is null then
    insert into academy_v2.contacts(customer_id, full_name, email, phone, created_by)
    values (target_customer, btrim(p_contact_name), nullif(lower(btrim(p_contact_email)), ''), nullif(btrim(p_contact_phone), ''), actor)
    returning id into target_contact;
  end if;

  insert into academy_v2.inquiries(customer_id, contact_id, course_id, channel, requirement_summary, participant_estimate)
  values (target_customer, target_contact, p_course_id, 'webshop', p_requirement_summary, p_participant_estimate)
  returning id into new_inquiry;

  insert into academy_v2.mailbox_imports(inquiry_id, kind, message_id, booking_number, received_at, details, created_by)
  values (new_inquiry, p_kind, nullif(p_message_id, ''), nullif(p_booking_number, ''), p_received_at, p_details, actor)
  returning id into new_import;

  insert into academy_v2.mailbox_import_participants(import_id, line_number, position, full_name, email, remark)
  select new_import, p.line_number, p.position, p.full_name, coalesce(p.email, ''), coalesce(p.remark, '')
  from jsonb_to_recordset(p_participants) as p(line_number integer, position integer, full_name text, email text, remark text);

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'inquiry.imported_from_email', 'inquiry', new_inquiry::text,
    jsonb_build_object('kind', p_kind, 'booking_number', nullif(p_booking_number, '')));
  return new_inquiry;
end;
$$;

create function academy_v2_private.claim_inquiry(p_inquiry_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  current_owner uuid;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not academy_v2_private.has_role(array['sales']::text[]) then
    raise exception 'Only a sales member can take a lead' using errcode = '42501';
  end if;
  select owner_id into current_owner from academy_v2.inquiries where id = p_inquiry_id for update;
  if not found then raise exception 'Inquiry not found' using errcode = 'P0002'; end if;
  if current_owner = actor then return; end if;
  if current_owner is not null then
    raise exception 'Another sales member already took this lead' using errcode = '23514';
  end if;
  update academy_v2.inquiries set owner_id = actor where id = p_inquiry_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'inquiry.claimed', 'inquiry', p_inquiry_id::text, '{}'::jsonb);
end;
$$;

create or replace function academy_v2_private.assign_inquiry(p_inquiry_id uuid, p_owner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  inquiry_row academy_v2.inquiries%rowtype;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not (academy_v2_private.is_sales_supervisor()
    or academy_v2_private.has_role(array['administrator']::text[])) then
    raise exception 'Sales Supervisor access required' using errcode = '42501';
  end if;
  if p_owner_id is null then
    raise exception 'Choose a Sales owner' using errcode = '23514';
  end if;

  select * into inquiry_row from academy_v2.inquiries where id = p_inquiry_id for update;
  if not found then
    raise exception 'Inquiry not found' using errcode = 'P0002';
  end if;
  if inquiry_row.status = 'lost' or exists (
    select 1 from academy_v2.orders o
    where o.inquiry_id = p_inquiry_id and o.status in ('completed', 'cancelled')
  ) then
    raise exception 'A closed lead keeps its Sales owner' using errcode = '23514';
  end if;
  if inquiry_row.owner_id is not distinct from p_owner_id then
    return;
  end if;

  update academy_v2.inquiries set owner_id = p_owner_id where id = p_inquiry_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'inquiry.assigned', 'inquiry', p_inquiry_id::text,
    jsonb_build_object('from_owner_id', inquiry_row.owner_id, 'to_owner_id', p_owner_id));
end;
$$;

-- A webshop order already names its courses and prices, so its quotation starts
-- with those lines. Courses missing from the catalogue are left out, and the
-- quotation page shows the difference from the webshop total.
create or replace function academy_v2_private.create_quotation_from_inquiry(p_inquiry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  inquiry_row academy_v2.inquiries%rowtype;
  order_details jsonb;
  quotation_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into inquiry_row
  from academy_v2.inquiries
  where id = p_inquiry_id
  for update;

  if not found or not academy_v2_private.can_manage_sales(inquiry_row.owner_id) then
    raise exception 'Inquiry not found or access denied' using errcode = '42501';
  end if;
  if inquiry_row.owner_id is null then
    raise exception 'Give this lead a Sales owner before creating a quotation' using errcode = '23514';
  end if;
  select m.details into order_details from academy_v2.mailbox_imports m
  where m.inquiry_id = p_inquiry_id and m.kind = 'order';
  if inquiry_row.status not in ('qualified', 'quoted')
    and not (inquiry_row.status = 'new' and order_details is not null) then
    raise exception 'Qualify the inquiry before creating a quotation' using errcode = '23514';
  end if;

  select q.id into quotation_id from academy_v2.quotations q where q.inquiry_id = p_inquiry_id;
  if quotation_id is not null then
    return quotation_id;
  end if;

  insert into academy_v2.quotations(inquiry_id, customer_id, contact_id, owner_id, valid_until)
  values (inquiry_row.id, inquiry_row.customer_id, inquiry_row.contact_id, inquiry_row.owner_id, current_date + 30)
  returning id into quotation_id;

  if order_details is not null then
    insert into academy_v2.quotation_lines(
      quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id
    )
    select quotation_id, c.id, l."deliveryType", l."participantCount", l."unitPrice", 'PHP',
      case when s.id is null then 'operations_to_assign' else 'existing_session' end, s.id
    from jsonb_to_recordset(order_details -> 'lines') as l(
      "courseId" uuid, "courseCode" text, "deliveryType" text, "participantCount" integer,
      "unitPrice" numeric, "startsOn" date
    )
    join academy_v2.courses c on c.is_active
      and case when l."courseId" is null then lower(c.code) = lower(l."courseCode") else c.id = l."courseId" end
    left join lateral (
      -- Only an unambiguous match reserves a session.
      select (array_agg(session.id))[1] as id from academy_v2.sessions session
      where session.course_id = c.id and session.learning_type = l."deliveryType"
        and session.offering_type = 'public' and session.publication_status = 'published'
        and session.status in ('scheduled', 'open')
        and (session.starts_at at time zone 'Asia/Manila')::date = l."startsOn"
      having count(*) = 1
    ) s on true
    where l."participantCount" > 0 and l."unitPrice" is not null and l."deliveryType" is not null
    on conflict do nothing;
  end if;

  update academy_v2.inquiries set status = 'quoted' where id = inquiry_row.id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'quotation.created', 'quotation', quotation_id::text,
    jsonb_build_object('inquiry_id', inquiry_row.id));
  return quotation_id;
end;
$$;

revoke all on function academy_v2_private.import_mailbox_email(text, text, text, timestamptz, uuid, text, text, text, text, text, uuid, text, integer, jsonb, jsonb) from public, anon;
revoke all on function academy_v2_private.claim_inquiry(uuid) from public, anon;
grant execute on function academy_v2_private.import_mailbox_email(text, text, text, timestamptz, uuid, text, text, text, text, text, uuid, text, integer, jsonb, jsonb) to authenticated;
grant execute on function academy_v2_private.claim_inquiry(uuid) to authenticated;

create function academy_v2.import_mailbox_email(
  p_kind text, p_message_id text, p_booking_number text, p_received_at timestamptz,
  p_customer_id uuid, p_customer_name text, p_customer_address text,
  p_contact_name text, p_contact_email text, p_contact_phone text,
  p_course_id uuid, p_requirement_summary text, p_participant_estimate integer,
  p_details jsonb, p_participants jsonb
)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.import_mailbox_email(p_kind, p_message_id, p_booking_number, p_received_at,
  p_customer_id, p_customer_name, p_customer_address, p_contact_name, p_contact_email, p_contact_phone,
  p_course_id, p_requirement_summary, p_participant_estimate, p_details, p_participants); $$;
create function academy_v2.claim_inquiry(p_inquiry_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.claim_inquiry(p_inquiry_id); $$;
revoke all on function academy_v2.import_mailbox_email(text, text, text, timestamptz, uuid, text, text, text, text, text, uuid, text, integer, jsonb, jsonb) from public, anon;
revoke all on function academy_v2.claim_inquiry(uuid) from public, anon;
grant execute on function academy_v2.import_mailbox_email(text, text, text, timestamptz, uuid, text, text, text, text, text, uuid, text, integer, jsonb, jsonb) to authenticated;
grant execute on function academy_v2.claim_inquiry(uuid) to authenticated;

comment on table academy_v2.mailbox_imports is 'Fields read from a webshop email; the Outlook file itself is not stored';
