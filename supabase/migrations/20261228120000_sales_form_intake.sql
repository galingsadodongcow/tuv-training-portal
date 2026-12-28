-- Requests of the sales form (Request a Proposal, Register for a Training), read from the form's alert email.
-- Additive: four tables, one column on profiles, one more lead source, seven functions and one replaced function body.
-- No existing row changes.
--
-- Who reads what:
--   request (course, dates, counts, source)      every role, as every lead
--   participant names, food and other requests   the lead's sales owner and cover, Sales Supervisor, Operations, Administrator
--   billing details with the tax numbers         sales owner of a lead of this customer and cover, Sales Supervisor, Administrator
-- The audit trail says who saved or copied billing details and which fields, never the values.
--
-- Rollback, while no request is saved: drop the functions and the four tables below, drop profiles.sales_form_code,
-- set inquiries_channel_check back to the four older sources, and run create_quotation_from_inquiry from
-- 20261226110000_mailbox_import.sql again with "alter function ... set timezone to 'Asia/Manila'" from 20261227190000.

-- 1. The lead source.
alter table academy_v2.inquiries
  drop constraint inquiries_channel_check,
  add constraint inquiries_channel_check
    check (channel is null or channel in ('webshop', 'shared_mailbox', 'referral', 'social_media', 'sales_form'));

-- 2. The code in a sales member's form link (?rep=CODE). An Administrator sets it on the Users page.
alter table academy_v2.profiles
  add column sales_form_code text unique
    check (sales_form_code is null or (sales_form_code ~ '^[A-Z0-9_-]{2,20}$' and sales_form_code <> 'UNASSIGNED'));
comment on column academy_v2.profiles.sales_form_code is 'Code of this person in the link of the sales form. A request with the code goes to this person.';
grant update (sales_form_code) on academy_v2.profiles to authenticated;

create function academy_v2_private.audit_sales_form_code()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.sales_form_code is distinct from new.sales_form_code then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values ((select auth.uid()), 'profile.sales_form_code_changed', 'profile', new.id::text,
      jsonb_build_object('code_before', old.sales_form_code, 'code_after', new.sales_form_code));
  end if;
  return null;
end;
$$;
revoke all on function academy_v2_private.audit_sales_form_code() from public, anon, authenticated;
create trigger profiles_audit_sales_form_code after update of sales_form_code on academy_v2.profiles
for each row execute function academy_v2_private.audit_sales_form_code();

-- 3. The request, its names, its remarks, and the billing details of the customer.
create table academy_v2.sales_form_requests (
  id uuid primary key default gen_random_uuid(),
  request_type text not null check (request_type in ('proposal', 'registration')),
  inquiry_id uuid not null references academy_v2.inquiries(id) on delete restrict,
  -- Set when the registration brings the names for an order that exists already. Then it opens no lead.
  order_line_id uuid references academy_v2.order_lines(id) on delete restrict,
  message_id text unique,
  fingerprint text not null check (char_length(fingerprint) = 64),
  received_at timestamptz,
  training_title text not null check (char_length(training_title) between 1 and 300),
  course_id uuid references academy_v2.courses(id) on delete restrict,
  learning_type text check (learning_type in ('classroom', 'onsite', 'virtual')),
  session_id uuid references academy_v2.sessions(id) on delete restrict,
  starts_on date,
  preferred_schedule text check (char_length(preferred_schedule) <= 300),
  participant_count integer check (participant_count between 1 and 999),
  rep_code text check (char_length(rep_code) <= 20),
  rep_name text check (char_length(rep_name) <= 120),
  source text check (char_length(source) <= 300),
  created_by uuid not null references academy_v2.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (order_line_id is null or request_type = 'registration')
);
comment on table academy_v2.sales_form_requests is 'Fields read from an alert of the sales form. The Outlook file itself is not stored.';
create unique index sales_form_requests_one_per_lead on academy_v2.sales_form_requests(inquiry_id) where order_line_id is null;
create index sales_form_requests_inquiry_id_idx on academy_v2.sales_form_requests(inquiry_id);
create index sales_form_requests_order_line_id_idx on academy_v2.sales_form_requests(order_line_id);
create index sales_form_requests_fingerprint_idx on academy_v2.sales_form_requests(fingerprint);
create index sales_form_requests_course_id_idx on academy_v2.sales_form_requests(course_id);
create index sales_form_requests_session_id_idx on academy_v2.sales_form_requests(session_id);
create index sales_form_requests_created_by_idx on academy_v2.sales_form_requests(created_by);

create table academy_v2.sales_form_participants (
  request_id uuid not null references academy_v2.sales_form_requests(id) on delete restrict,
  position integer not null check (position > 0),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 160),
  email text check (email is null or (char_length(email) <= 254 and email ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')),
  -- The participant record, once Operations has added the name to the roster.
  participant_id uuid references academy_v2.participants(id) on delete set null,
  primary key (request_id, position)
);
create index sales_form_participants_participant_id_idx on academy_v2.sales_form_participants(participant_id);

-- Food restrictions point to health or religion, so they stay out of the request that every role reads.
create table academy_v2.sales_form_notes (
  request_id uuid primary key references academy_v2.sales_form_requests(id) on delete restrict,
  food_restrictions text check (char_length(food_restrictions) <= 2000),
  other_requests text check (char_length(other_requests) <= 2000),
  check (food_restrictions is not null or other_requests is not null)
);

create table academy_v2.customer_billing (
  customer_id uuid primary key references academy_v2.customers(id) on delete restrict,
  contact_id uuid references academy_v2.contacts(id) on delete set null,
  registered_name text check (char_length(registered_name) between 2 and 200),
  tin text check (tin ~ '^[0-9]{3}-[0-9]{3}-[0-9]{3}$'),
  branch_code text check (branch_code ~ '^[0-9]{5}$'),
  tax_classification text check (tax_classification in ('vat_liable', 'zero_rated', 'vat_exempt')),
  tax_agency text check (char_length(tax_agency) <= 60),
  tax_certificate_number text check (char_length(tax_certificate_number) <= 100),
  address text check (char_length(address) <= 500),
  city text check (char_length(city) <= 120),
  postal_code text check (char_length(postal_code) <= 20),
  country text check (char_length(country) <= 80),
  finance_copied_at timestamptz,
  finance_copied_by uuid references academy_v2.profiles(id) on delete restrict,
  updated_by uuid not null references academy_v2.profiles(id) on delete restrict,
  updated_at timestamptz not null default now()
);
comment on table academy_v2.customer_billing is 'Customer details for Finance and SAP. Kept apart from customers, which every role reads and the audit trail copies.';
create index customer_billing_contact_id_idx on academy_v2.customer_billing(contact_id);
create index customer_billing_finance_copied_by_idx on academy_v2.customer_billing(finance_copied_by);
create index customer_billing_updated_by_idx on academy_v2.customer_billing(updated_by);

create function academy_v2_private.may_use_billing(p_customer_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select academy_v2_private.has_role(array['administrator']::text[])
    or academy_v2_private.is_sales_supervisor()
    or exists (
      select 1 from academy_v2.inquiries i
      where i.customer_id = p_customer_id and academy_v2_private.can_manage_sales(i.owner_id)
    );
$$;

create function academy_v2_private.may_read_form_names(p_request_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select academy_v2_private.has_role(array['administrator', 'operations']::text[])
    or exists (
      select 1 from academy_v2.sales_form_requests r
      join academy_v2.inquiries i on i.id = r.inquiry_id
      where r.id = p_request_id and academy_v2_private.can_manage_sales(i.owner_id)
    );
$$;

alter table academy_v2.sales_form_requests enable row level security;
alter table academy_v2.sales_form_requests force row level security;
alter table academy_v2.sales_form_participants enable row level security;
alter table academy_v2.sales_form_participants force row level security;
alter table academy_v2.sales_form_notes enable row level security;
alter table academy_v2.sales_form_notes force row level security;
alter table academy_v2.customer_billing enable row level security;
alter table academy_v2.customer_billing force row level security;
revoke all on table academy_v2.sales_form_requests, academy_v2.sales_form_participants, academy_v2.sales_form_notes, academy_v2.customer_billing
  from public, anon, authenticated;
grant select on table academy_v2.sales_form_requests, academy_v2.sales_form_participants, academy_v2.sales_form_notes, academy_v2.customer_billing
  to authenticated;

create policy sales_form_requests_team_read on academy_v2.sales_form_requests for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
create policy sales_form_participants_scoped_read on academy_v2.sales_form_participants for select to authenticated
using (academy_v2_private.may_read_form_names(request_id));
create policy sales_form_notes_scoped_read on academy_v2.sales_form_notes for select to authenticated
using (academy_v2_private.may_read_form_names(request_id));
create policy customer_billing_scoped_read on academy_v2.customer_billing for select to authenticated
using (academy_v2_private.may_use_billing(customer_id));

-- 4. Billing details. p_from_form: a field the form leaves empty keeps its stored value, and a stored value
-- that the form contradicts needs a choice first: keep or replace.
create function academy_v2_private.write_customer_billing(p_customer_id uuid, p_billing jsonb, p_contact_id uuid, p_from_form boolean, p_choice text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  before jsonb;
  incoming jsonb := '{}'::jsonb;
  changed text[] := '{}';
  conflicts text[] := '{}';
  field text;
  new_value text;
begin
  perform 1 from academy_v2.customers c where c.id = p_customer_id for update;
  if not found then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  select to_jsonb(b) into before from academy_v2.customer_billing b where b.customer_id = p_customer_id;

  foreach field in array array['registered_name', 'tin', 'branch_code', 'tax_classification', 'tax_agency',
    'tax_certificate_number', 'address', 'city', 'postal_code', 'country'] loop
    new_value := nullif(btrim(p_billing ->> field), '');
    -- A VAT-registered company has no agency and no certificate, so older ones end with that answer.
    if new_value is null and p_from_form
      and not (field in ('tax_agency', 'tax_certificate_number') and p_billing ->> 'tax_classification' = 'vat_liable') then
      new_value := before ->> field;
    end if;
    if new_value is distinct from (before ->> field) then
      changed := changed || field;
      if before ->> field is not null then conflicts := conflicts || field; end if;
    end if;
    incoming := incoming || jsonb_build_object(field, new_value);
  end loop;
  if cardinality(changed) = 0 then return; end if;

  if p_from_form and cardinality(conflicts) > 0 then
    if p_choice is null then
      raise exception 'This customer already has other billing details' using errcode = '23514', detail = array_to_string(conflicts, ',');
    end if;
    if p_choice = 'keep' then return; end if;
  end if;

  insert into academy_v2.customer_billing as b (customer_id, contact_id, registered_name, tin, branch_code, tax_classification,
    tax_agency, tax_certificate_number, address, city, postal_code, country, updated_by)
  values (p_customer_id, p_contact_id, incoming ->> 'registered_name', incoming ->> 'tin', incoming ->> 'branch_code',
    incoming ->> 'tax_classification', incoming ->> 'tax_agency', incoming ->> 'tax_certificate_number', incoming ->> 'address',
    incoming ->> 'city', incoming ->> 'postal_code', incoming ->> 'country', actor)
  on conflict (customer_id) do update set contact_id = coalesce(excluded.contact_id, b.contact_id),
    registered_name = excluded.registered_name, tin = excluded.tin, branch_code = excluded.branch_code,
    tax_classification = excluded.tax_classification, tax_agency = excluded.tax_agency,
    tax_certificate_number = excluded.tax_certificate_number, address = excluded.address, city = excluded.city,
    postal_code = excluded.postal_code, country = excluded.country, updated_by = excluded.updated_by, updated_at = now();

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'customer.billing_saved', 'customer', p_customer_id::text,
    jsonb_build_object('fields', to_jsonb(changed), 'from_sales_form', p_from_form));
end;
$$;
revoke all on function academy_v2_private.write_customer_billing(uuid, jsonb, uuid, boolean, text) from public, anon, authenticated;

create function academy_v2_private.save_customer_billing(p_customer_id uuid, p_billing jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not academy_v2_private.may_use_billing(p_customer_id) then
    raise exception 'Only the sales owner of this customer changes billing details' using errcode = '42501';
  end if;
  perform academy_v2_private.write_customer_billing(p_customer_id, p_billing, null, false, null);
end;
$$;

create function academy_v2_private.mark_billing_copied(p_customer_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null or not academy_v2_private.may_use_billing(p_customer_id) then
    raise exception 'Only the sales owner of this customer uses billing details' using errcode = '42501';
  end if;
  update academy_v2.customer_billing set finance_copied_at = now(), finance_copied_by = actor where customer_id = p_customer_id;
  if not found then raise exception 'This customer has no billing details yet' using errcode = '23514'; end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'customer.billing_copied_for_finance', 'customer', p_customer_id::text, '{}'::jsonb);
end;
$$;

-- 5. Saves one checked request: as a new lead, or as the names for an order that exists already.
create function academy_v2_private.import_sales_form_request(p_request jsonb, p_participants jsonb, p_billing jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  kind text := p_request ->> 'request_type';
  mark text := p_request ->> 'fingerprint';
  mail text := nullif(btrim(p_request ->> 'message_id'), '');
  arrived timestamptz := nullif(p_request ->> 'received_at', '')::timestamptz;
  code text := upper(nullif(btrim(p_request ->> 'rep_code'), ''));
  course uuid := nullif(p_request ->> 'course_id', '')::uuid;
  modality text := nullif(p_request ->> 'learning_type', '');
  chosen_session uuid := nullif(p_request ->> 'session_id', '')::uuid;
  line_id uuid := nullif(p_request ->> 'order_line_id', '')::uuid;
  names integer := jsonb_array_length(p_participants);
  existing_number bigint;
  order_row academy_v2.orders%rowtype;
  target_customer uuid := nullif(p_request ->> 'customer_id', '')::uuid;
  target_contact uuid;
  target_owner uuid;
  target_inquiry uuid;
  new_request uuid;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not academy_v2_private.has_role(array['administrator', 'sales']::text[]) then
    raise exception 'Sales access required' using errcode = '42501';
  end if;

  -- The same alert reaches several people, each with its own message number. The content decides within a week.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academy_v2.sales_form:' || coalesce(mark, ''), 0));
  select i.inquiry_number into existing_number
  from academy_v2.sales_form_requests r join academy_v2.inquiries i on i.id = r.inquiry_id
  where r.message_id = mail
    or (r.fingerprint = mark and coalesce(r.received_at, r.created_at) between coalesce(arrived, now()) - interval '7 days' and coalesce(arrived, now()) + interval '7 days')
  limit 1;
  if existing_number is not null then
    raise exception 'This form request is already in the portal under INQ-%', lpad(existing_number::text, 5, '0') using errcode = '23514';
  end if;

  if line_id is not null then
    if kind <> 'registration' or names = 0 then
      raise exception 'Only a registration with names goes to an existing order' using errcode = '23514';
    end if;
    select o.* into order_row from academy_v2.order_lines l join academy_v2.orders o on o.id = l.order_id where l.id = line_id for update of o;
    if not found or not academy_v2_private.can_manage_sales(order_row.sales_owner_id) then
      raise exception 'Order not found or access denied' using errcode = '42501';
    end if;
    if order_row.status in ('completed', 'cancelled') then
      raise exception 'This order is closed. Save the registration as a new request' using errcode = '23514';
    end if;
    target_customer := order_row.customer_id;
    target_inquiry := order_row.inquiry_id;
    select l.course_id, l.learning_type, l.session_id into course, modality, chosen_session from academy_v2.order_lines l where l.id = line_id;
    if modality = 'e_learning' then raise exception 'An e-learning line has no roster' using errcode = '23514'; end if;
  elsif chosen_session is not null and not exists (
    select 1 from academy_v2.sessions s where s.id = chosen_session and s.course_id = course and s.learning_type = modality
  ) then
    raise exception 'The session does not fit the course and the type of training' using errcode = '23514';
  end if;

  if target_customer is null then
    select c.id into target_customer from academy_v2.customers c
    where lower(btrim(c.name)) = lower(btrim(p_request ->> 'customer_name'));
  end if;
  if target_customer is null then
    insert into academy_v2.customers(name, address, created_by)
    values (btrim(p_request ->> 'customer_name'), nullif(btrim(p_request ->> 'customer_address'), ''), actor)
    returning id into target_customer;
  end if;

  select c.id into target_contact from academy_v2.contacts c
  where c.customer_id = target_customer and c.email = lower(btrim(p_request ->> 'contact_email')) limit 1;
  if target_contact is null then
    insert into academy_v2.contacts(customer_id, full_name, job_title, email, phone, created_by)
    values (target_customer, btrim(p_request ->> 'contact_name'), nullif(btrim(p_request ->> 'contact_title'), ''),
      nullif(lower(btrim(p_request ->> 'contact_email')), ''), nullif(btrim(p_request ->> 'contact_phone'), ''), actor)
    returning id into target_contact;
  end if;

  if target_inquiry is null then
    -- The code in the link names the owner. Without a code, or with the account switched off, the request joins the open queue.
    select p.id into target_owner from academy_v2.profiles p where p.sales_form_code = code and p.role = 'sales' and p.is_active;
    insert into academy_v2.inquiries(customer_id, contact_id, course_id, owner_id, channel, requirement_summary, participant_estimate)
    values (target_customer, target_contact, course, target_owner, 'sales_form', p_request ->> 'summary',
      coalesce(nullif(names, 0), nullif(p_request ->> 'participant_count', '')::integer))
    returning id into target_inquiry;
  end if;

  insert into academy_v2.sales_form_requests(request_type, inquiry_id, order_line_id, message_id, fingerprint, received_at, training_title,
    course_id, learning_type, session_id, starts_on, preferred_schedule, participant_count, rep_code, rep_name, source, created_by)
  values (kind, target_inquiry, line_id, mail, mark, arrived, p_request ->> 'training_title', course, modality, chosen_session,
    nullif(p_request ->> 'starts_on', '')::date, nullif(btrim(p_request ->> 'preferred_schedule'), ''),
    coalesce(nullif(names, 0), nullif(p_request ->> 'participant_count', '')::integer),
    code, nullif(btrim(p_request ->> 'rep_name'), ''), nullif(btrim(p_request ->> 'source'), ''), actor)
  returning id into new_request;

  insert into academy_v2.sales_form_participants(request_id, position, full_name, email)
  select new_request, p.position, btrim(p.full_name), nullif(lower(btrim(p.email)), '')
  from jsonb_to_recordset(p_participants) as p(position integer, full_name text, email text);
  if nullif(btrim(p_request ->> 'food_restrictions'), '') is not null or nullif(btrim(p_request ->> 'other_requests'), '') is not null then
    insert into academy_v2.sales_form_notes(request_id, food_restrictions, other_requests)
    values (new_request, nullif(btrim(p_request ->> 'food_restrictions'), ''), nullif(btrim(p_request ->> 'other_requests'), ''));
  end if;
  perform academy_v2_private.write_customer_billing(target_customer, p_billing, target_contact, true, nullif(p_request ->> 'billing_choice', ''));

  if line_id is null then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'inquiry.imported_from_sales_form', 'inquiry', target_inquiry::text,
      jsonb_build_object('request_type', kind, 'owner_id', target_owner));
  else
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'order.participant_names_received', 'order', order_row.id::text,
      jsonb_build_object('order_line_id', line_id, 'names', names));
    if order_row.operations_owner_id is not null then
      perform academy_v2_private.notify(array[order_row.operations_owner_id], 'assignment',
        'Participant names arrived for ORD-' || lpad(order_row.order_number::text, 5, '0'),
        names || case names when 1 then ' name' else ' names' end || ' from the sales form', '/sales/orders/' || order_row.id, 'form-names:' || new_request);
    end if;
  end if;
  return jsonb_build_object('inquiry_id', target_inquiry, 'order_id', order_row.id, 'owner_id', target_owner);
end;
$$;

-- 6. The quotation of a registration starts with its course, its session and the approved list price.
-- The body is the one of 20261226110000 with the registration added.
create or replace function academy_v2_private.create_quotation_from_inquiry(p_inquiry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone to 'Asia/Manila'
as $$
declare
  inquiry_row academy_v2.inquiries%rowtype;
  order_details jsonb;
  registration academy_v2.sales_form_requests%rowtype;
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
  select r.* into registration from academy_v2.sales_form_requests r
  where r.inquiry_id = p_inquiry_id and r.order_line_id is null and r.request_type = 'registration';
  if inquiry_row.status not in ('qualified', 'quoted')
    and not (inquiry_row.status = 'new' and (order_details is not null or registration.id is not null)) then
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
  elsif registration.id is not null then
    -- Without an approved list price the quotation opens empty, and Sales adds the line and the price.
    insert into academy_v2.quotation_lines(
      quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id
    )
    select quotation_id, c.id, p.learning_type, registration.participant_count, p.amount, p.currency,
      case when s.id is null then 'operations_to_assign' else 'existing_session' end, s.id
    from academy_v2.courses c
    join academy_v2.course_prices p on p.course_id = c.id and p.learning_type = registration.learning_type and p.currency = 'PHP' and p.is_active
    left join academy_v2.sessions s on s.id = registration.session_id and s.course_id = c.id and s.learning_type = p.learning_type
      and s.offering_type = 'public' and s.publication_status = 'published' and s.status in ('scheduled', 'open')
    where c.id = registration.course_id and c.is_active and registration.participant_count > 0
    on conflict do nothing;
  end if;

  update academy_v2.inquiries set status = 'quoted' where id = inquiry_row.id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'quotation.created', 'quotation', quotation_id::text,
    jsonb_build_object('inquiry_id', inquiry_row.id));
  return quotation_id;
end;
$$;

-- 7. Operations moves the checked names to the roster of the session that holds the seats of the order line.
create function academy_v2_private.register_sales_form_names(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  request academy_v2.sales_form_requests%rowtype;
  line_id uuid;
  candidates integer;
  target_session uuid;
  customer uuid;
  person record;
  address text;
  found_id uuid;
  registered integer := 0;
  waitlisted integer := 0;
  already integer := 0;
  shared integer := 0;
begin
  if (select auth.uid()) is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into request from academy_v2.sales_form_requests where id = p_request_id for update;
  if not found then raise exception 'Form request not found' using errcode = 'P0002'; end if;

  line_id := request.order_line_id;
  if line_id is null then
    select count(*), (array_agg(l.id))[1] into candidates, line_id
    from academy_v2.orders o join academy_v2.order_lines l on l.order_id = o.id
    where o.inquiry_id = request.inquiry_id and l.course_id = request.course_id;
    if candidates = 0 then raise exception 'The order has no line for the course of this registration. Add the names on the session page' using errcode = '23514'; end if;
    if candidates > 1 then raise exception 'The order has several lines for this course. Add the names on the session page' using errcode = '23514'; end if;
  end if;
  select o.customer_id into customer from academy_v2.order_lines l join academy_v2.orders o on o.id = l.order_id
  where l.id = line_id and o.status not in ('cancelled', 'completed');
  if customer is null then raise exception 'This order is closed' using errcode = '23514'; end if;

  select count(*), (array_agg(r.session_id))[1] into candidates, target_session
  from academy_v2.session_reservations r where r.order_line_id = line_id and r.status <> 'released';
  if candidates = 0 then raise exception 'This order holds no seats on a session yet. Schedule the training first' using errcode = '23514'; end if;
  if candidates > 1 then raise exception 'This order holds seats on several sessions. Add the names on the session page' using errcode = '23514'; end if;

  perform 1 from academy_v2.sessions s where s.id = target_session for update;
  for person in
    select p.* from academy_v2.sales_form_participants p where p.request_id = p_request_id and p.participant_id is null order by p.position
  loop
    -- A person of this customer that Operations entered by hand stays one record. The name decides,
    -- because colleagues often share one address.
    select x.id into found_id from academy_v2.participants x
    where x.session_id = target_session and x.customer_id = customer and x.status not in ('cancelled', 'transferred')
      and lower(btrim(x.full_name)) = lower(person.full_name) and (x.email is null or person.email is null or lower(x.email) = person.email)
    order by x.created_at limit 1;
    if found_id is not null then
      already := already + 1;
    else
      -- A roster holds each address once. Colleagues often give one shared address, so the next person joins without it.
      address := case when exists (
        select 1 from academy_v2.participants x
        where x.session_id = target_session and lower(x.email) = person.email and x.status not in ('cancelled', 'transferred')
      ) then null else person.email end;
      if address is distinct from person.email then shared := shared + 1; end if;
      found_id := academy_v2_private.register_participant_v2(target_session, null, line_id, person.full_name, address);
      if (select x.status from academy_v2.participants x where x.id = found_id) = 'waitlisted' then waitlisted := waitlisted + 1; else registered := registered + 1; end if;
    end if;
    update academy_v2.sales_form_participants set participant_id = found_id where request_id = p_request_id and position = person.position;
  end loop;
  return jsonb_build_object('session_id', target_session, 'registered', registered, 'waitlisted', waitlisted, 'already', already, 'shared_email', shared);
end;
$$;

-- 8. What the app calls.
create function academy_v2.save_customer_billing(p_customer_id uuid, p_billing jsonb)
returns void language sql security invoker set search_path = '' as $$ select academy_v2_private.save_customer_billing(p_customer_id, p_billing); $$;
create function academy_v2.mark_billing_copied(p_customer_id uuid)
returns void language sql security invoker set search_path = '' as $$ select academy_v2_private.mark_billing_copied(p_customer_id); $$;
create function academy_v2.import_sales_form_request(p_request jsonb, p_participants jsonb, p_billing jsonb)
returns jsonb language sql security invoker set search_path = '' as $$ select academy_v2_private.import_sales_form_request(p_request, p_participants, p_billing); $$;
create function academy_v2.register_sales_form_names(p_request_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$ select academy_v2_private.register_sales_form_names(p_request_id); $$;

do $$
declare
  signature text;
begin
  foreach signature in array array[
    'academy_v2_private.may_use_billing(uuid)', 'academy_v2_private.may_read_form_names(uuid)',
    'academy_v2_private.save_customer_billing(uuid, jsonb)', 'academy_v2.save_customer_billing(uuid, jsonb)',
    'academy_v2_private.mark_billing_copied(uuid)', 'academy_v2.mark_billing_copied(uuid)',
    'academy_v2_private.import_sales_form_request(jsonb, jsonb, jsonb)', 'academy_v2.import_sales_form_request(jsonb, jsonb, jsonb)',
    'academy_v2_private.register_sales_form_names(uuid)', 'academy_v2.register_sales_form_names(uuid)'] loop
    execute format('revoke all on function %s from public, anon', signature);
    execute format('grant execute on function %s to authenticated', signature);
  end loop;
end $$;
