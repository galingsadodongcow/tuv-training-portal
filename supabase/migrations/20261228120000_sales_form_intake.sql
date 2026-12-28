-- Requests of the sales form (Request a Proposal, Register for a Training), read from the form's alert email.
-- Additive: four tables, one column on profiles, one more lead source, new functions and one replaced function body.
-- No existing row changes.
--
-- Who reads what:
--   request (course, dates, counts, source)      every role, as every lead
--   participant names, food and other requests   the lead's sales owner and cover, Sales Supervisor, Operations, Administrator
--   billing details with the tax numbers         sales owner of a lead of this customer and cover, Sales Supervisor, Administrator
-- The audit trail says who saved or copied billing details and which fields, never the values.
--
-- Rollback, while no request is saved, in this order:
--   1. create_quotation_from_inquiry from 20261226110000_mailbox_import.sql again, then
--      alter function academy_v2_private.create_quotation_from_inquiry(uuid) set timezone to 'Asia/Manila'
--   2. drop trigger profiles_audit_sales_form_code on academy_v2.profiles
--   3. drop table academy_v2.sales_form_participants, academy_v2.sales_form_notes, academy_v2.sales_form_requests, academy_v2.customer_billing
--   4. drop the functions of this file, all except create_quotation_from_inquiry
--   5. alter table academy_v2.profiles drop column sales_form_code
--   6. inquiries_channel_check without 'sales_form'
-- Once leads with the source 'sales_form' exist, the source check and the tables stay, and only the app goes back.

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
  -- Set when the contact on record says something else than the form.
  contact_in_form text check (char_length(contact_in_form) <= 300),
  -- Names of the billing fields that differ, when a person without access to the stored ones saved the request.
  billing_left text[],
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

-- 4. Billing details. Fields that belong together change together, so a TIN never gets the branch code of another TIN.
-- p_from_form: a part that the form leaves empty or repeats keeps its stored values, and a part that the form
-- contradicts needs a choice first, keep or replace. Another TIN is another company, so then every part takes one side:
-- the certificate or the registered name of one company never joins the TIN of the other.
-- Returns the fields of the form that "keep" left out.
create function academy_v2_private.write_customer_billing(p_customer_id uuid, p_billing jsonb, p_contact_id uuid, p_from_form boolean, p_choice text)
returns text[] language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  stored jsonb;
  result jsonb := '{}'::jsonb;
  changed text[] := '{}';
  conflicts text[] := '{}';
  part jsonb;
  contradicts boolean;
  other_company boolean;
  field text;
  new_value text;
  old_value text;
begin
  perform 1 from academy_v2.customers c where c.id = p_customer_id for update;
  if not found then raise exception 'Customer not found' using errcode = 'P0002'; end if;
  select to_jsonb(b) into stored from academy_v2.customer_billing b where b.customer_id = p_customer_id;
  other_company := p_from_form and coalesce(nullif(btrim(p_billing ->> 'tin'), '') <> stored ->> 'tin', false);

  for part in select value from jsonb_array_elements('[["registered_name"], ["tin", "branch_code"],
    ["tax_classification", "tax_agency", "tax_certificate_number"], ["address", "city", "postal_code", "country"]]'::jsonb) loop
    -- A VAT-registered company has no agency and no certificate, so that answer contradicts older ones.
    select coalesce(bool_or(stored ->> f is not null and case
        when nullif(btrim(p_billing ->> f), '') is null then f in ('tax_agency', 'tax_certificate_number') and p_billing ->> 'tax_classification' = 'vat_liable'
        else lower(regexp_replace(btrim(p_billing ->> f), '\s+', ' ', 'g')) <> lower(stored ->> f) end), false)
    into contradicts from jsonb_array_elements_text(part) as f;
    contradicts := contradicts or other_company;

    for field in select jsonb_array_elements_text(part) loop
      new_value := nullif(btrim(p_billing ->> field), '');
      old_value := stored ->> field;
      if p_from_form then
        if contradicts then
          if lower(new_value) is distinct from lower(old_value) and (old_value is not null or p_choice = 'keep') then conflicts := conflicts || field; end if;
          if p_choice = 'keep' then new_value := old_value; end if;
        else
          new_value := coalesce(old_value, new_value);
        end if;
      end if;
      if new_value is distinct from old_value then changed := changed || field; end if;
      result := result || jsonb_build_object(field, new_value);
    end loop;
  end loop;

  if cardinality(conflicts) > 0 and p_choice is null then
    raise exception 'This customer already has other billing details' using errcode = '23514', detail = array_to_string(conflicts, ',');
  end if;
  if cardinality(changed) > 0 then
    begin
      insert into academy_v2.customer_billing as b (customer_id, contact_id, registered_name, tin, branch_code, tax_classification,
        tax_agency, tax_certificate_number, address, city, postal_code, country, updated_by)
      values (p_customer_id, p_contact_id, result ->> 'registered_name', result ->> 'tin', result ->> 'branch_code',
        result ->> 'tax_classification', result ->> 'tax_agency', result ->> 'tax_certificate_number', result ->> 'address',
        result ->> 'city', result ->> 'postal_code', result ->> 'country', actor)
      on conflict (customer_id) do update set
        contact_id = case when p_choice = 'keep' then coalesce(b.contact_id, excluded.contact_id) else coalesce(excluded.contact_id, b.contact_id) end,
        registered_name = excluded.registered_name, tin = excluded.tin, branch_code = excluded.branch_code,
        tax_classification = excluded.tax_classification, tax_agency = excluded.tax_agency,
        tax_certificate_number = excluded.tax_certificate_number, address = excluded.address, city = excluded.city,
        postal_code = excluded.postal_code, country = excluded.country, updated_by = excluded.updated_by, updated_at = now();
    exception when check_violation then
      -- The message of the database repeats the whole row, with tax numbers.
      raise exception 'One billing field is not valid' using errcode = '23514';
    end;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'customer.billing_saved', 'customer', p_customer_id::text,
      jsonb_build_object('fields', to_jsonb(changed), 'from_sales_form', p_from_form));
  end if;
  return case when p_choice = 'keep' then conflicts else '{}'::text[] end;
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
  other_order text;
  contact_text text;
  sees_billing boolean;
  left_fields text[];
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
  if line_id is null and target_customer is not null then
    if exists (select 1 from academy_v2.customers c where c.id = target_customer and c.status = 'archived') then
      raise exception 'This company is archived. Ask an Administrator to restore it first' using errcode = '23514';
    end if;
    -- The person sees only own orders. An order of a colleague possibly waits for these names, so the person confirms.
    -- Without a portal course the training stays unknown, so the message names the course of that order.
    if kind = 'registration' and not coalesce((p_request ->> 'confirmed_new')::boolean, false) then
      select 'ORD-' || lpad(o.order_number::text, 5, '0') || ' of ' || p.full_name || case when course is null then ' (' || c.title || ')' else '' end into other_order
      from academy_v2.orders o
      join academy_v2.order_lines l on l.order_id = o.id and l.learning_type <> 'e_learning' and (course is null or l.course_id = course)
      join academy_v2.courses c on c.id = l.course_id
      join academy_v2.profiles p on p.id = o.sales_owner_id
      where o.customer_id = target_customer and o.status not in ('completed', 'cancelled') and not academy_v2_private.can_manage_sales(o.sales_owner_id)
      order by o.created_at desc limit 1;
      if other_order is not null then raise exception 'A colleague has an open order %: %', case when course is null then 'of this customer' else 'for this training' end, other_order using errcode = '23514'; end if;
    end if;
  end if;
  -- Only a person who reads the stored billing details decides about them. For everyone else the stored ones stay.
  sees_billing := target_customer is null or academy_v2_private.may_use_billing(target_customer);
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
  else
    -- The contact on record stays. The form fills what is empty, only for the same person, because colleagues share addresses.
    -- What differs stays with the request.
    update academy_v2.contacts c set job_title = coalesce(c.job_title, nullif(btrim(p_request ->> 'contact_title'), '')),
      phone = coalesce(c.phone, nullif(btrim(p_request ->> 'contact_phone'), ''))
    where c.id = target_contact and lower(btrim(c.full_name)) = lower(btrim(p_request ->> 'contact_name')) and (c.job_title is null and nullif(btrim(p_request ->> 'contact_title'), '') is not null
      or c.phone is null and nullif(btrim(p_request ->> 'contact_phone'), '') is not null);
    select left(concat_ws(', ', btrim(p_request ->> 'contact_name'), nullif(btrim(p_request ->> 'contact_title'), ''), nullif(btrim(p_request ->> 'contact_phone'), '')), 300)
    into contact_text from academy_v2.contacts c
    where c.id = target_contact and (lower(btrim(c.full_name)) <> lower(btrim(p_request ->> 'contact_name'))
      or lower(c.job_title) <> lower(nullif(btrim(p_request ->> 'contact_title'), ''))
      or regexp_replace(c.phone, '\D', '', 'g') <> regexp_replace(nullif(btrim(p_request ->> 'contact_phone'), ''), '\D', '', 'g'));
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
    course_id, learning_type, session_id, starts_on, preferred_schedule, participant_count, rep_code, rep_name, source, contact_in_form, created_by)
  values (kind, target_inquiry, line_id, mail, mark, arrived, p_request ->> 'training_title', course, modality, chosen_session,
    nullif(p_request ->> 'starts_on', '')::date, nullif(btrim(p_request ->> 'preferred_schedule'), ''),
    coalesce(nullif(names, 0), nullif(p_request ->> 'participant_count', '')::integer),
    code, nullif(btrim(p_request ->> 'rep_name'), ''), nullif(btrim(p_request ->> 'source'), ''), contact_text, actor)
  returning id into new_request;

  insert into academy_v2.sales_form_participants(request_id, position, full_name, email)
  select new_request, p.position, btrim(p.full_name), nullif(lower(btrim(p.email)), '')
  from jsonb_to_recordset(p_participants) as p(position integer, full_name text, email text);
  if nullif(btrim(p_request ->> 'food_restrictions'), '') is not null or nullif(btrim(p_request ->> 'other_requests'), '') is not null then
    insert into academy_v2.sales_form_notes(request_id, food_restrictions, other_requests)
    values (new_request, nullif(btrim(p_request ->> 'food_restrictions'), ''), nullif(btrim(p_request ->> 'other_requests'), ''));
  end if;
  left_fields := academy_v2_private.write_customer_billing(target_customer, p_billing, target_contact, true,
    case when sees_billing then nullif(p_request ->> 'billing_choice', '') else 'keep' end);
  if sees_billing then
    left_fields := '{}';
  elsif cardinality(left_fields) > 0 then
    update academy_v2.sales_form_requests set billing_left = left_fields where id = new_request;
  end if;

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
  return jsonb_build_object('inquiry_id', target_inquiry, 'order_id', order_row.id, 'owner_id', target_owner, 'billing_left', to_jsonb(left_fields));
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

-- 7. Where the names of a registration belong: the order line, and the session that holds its seats.
-- Without both, the problem says what is in the way.
create function academy_v2_private.sales_form_target(p_request_id uuid, out target_line uuid, out target_session uuid, out problem text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  request academy_v2.sales_form_requests%rowtype;
  lines uuid[];
  fitting uuid[];
  held uuid[];
begin
  select * into request from academy_v2.sales_form_requests r where r.id = p_request_id;
  if request.order_line_id is not null then
    lines := array[request.order_line_id];
  else
    select array_agg(l.id) into lines from academy_v2.orders o join academy_v2.order_lines l on l.order_id = o.id
    where o.inquiry_id = request.inquiry_id and l.learning_type <> 'e_learning';
    if lines is null then problem := 'There is no order with a training for these names yet'; return; end if;
    -- The only line takes the names, also when Sales changed the course after the check. With more lines the course decides,
    -- then the type of training, then the session.
    if cardinality(lines) > 1 then
      select array_agg(l.id) into lines from academy_v2.order_lines l where l.id = any(lines) and l.course_id = request.course_id;
      if lines is null then problem := 'No line of the order has the course of this registration. Add the names on the session page'; return; end if;
    end if;
    if cardinality(lines) > 1 then
      select array_agg(l.id) into fitting from academy_v2.order_lines l where l.id = any(lines) and l.learning_type = request.learning_type;
      lines := coalesce(fitting, lines);
    end if;
    if cardinality(lines) > 1 then
      select array_agg(l.id) into fitting from academy_v2.order_lines l where l.id = any(lines) and l.session_id = request.session_id;
      lines := coalesce(fitting, lines);
    end if;
    if cardinality(lines) > 1 then problem := 'The order has several lines for this course. Add the names on the session page'; return; end if;
  end if;
  if exists (select 1 from academy_v2.order_lines l join academy_v2.orders o on o.id = l.order_id where l.id = lines[1] and o.status in ('cancelled', 'completed')) then
    problem := 'This order is closed'; return;
  end if;
  select array_agg(distinct r.session_id) into held from academy_v2.session_reservations r where r.order_line_id = lines[1] and r.status <> 'released';
  if held is null then problem := 'This order holds no seats on a session yet. Schedule the training first'; return; end if;
  if cardinality(held) > 1 then problem := 'This order holds seats on several sessions. Add the names on the session page'; return; end if;
  target_line := lines[1];
  target_session := held[1];
end;
$$;
revoke all on function academy_v2_private.sales_form_target(uuid) from public, anon, authenticated;

-- A name waits for a roster when it has no record yet, or when its session was cancelled and Operations has not recorded
-- an outcome for the person. The order line then takes a new session, and the name follows.
create function academy_v2_private.form_name_waits(p_participant_id uuid, p_target_session uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_participant_id is null or exists (
    select 1 from academy_v2.participants x where x.id = p_participant_id and x.status = 'cancelled'
      and x.release_reason = 'session_cancelled' and x.followup_status = 'open' and x.session_id is distinct from p_target_session);
$$;
revoke all on function academy_v2_private.form_name_waits(uuid, uuid) from public, anon, authenticated;

-- What a person who reads the names sees next to them: the state of each one on the roster, and where the others go.
create function academy_v2_private.sales_form_roster(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  target record;
begin
  if (select auth.uid()) is null or not academy_v2_private.may_read_form_names(p_request_id) then return null; end if;
  select * into target from academy_v2_private.sales_form_target(p_request_id);
  return jsonb_build_object('session_id', target.target_session, 'problem', target.problem, 'states', (
    select coalesce(jsonb_object_agg(f.position,
      case when academy_v2_private.form_name_waits(x.id, target.target_session) then 'session_cancelled' else x.status end), '{}'::jsonb)
    from academy_v2.sales_form_participants f join academy_v2.participants x on x.id = f.participant_id where f.request_id = p_request_id));
end;
$$;

-- Operations moves the checked names to that roster.
create function academy_v2_private.register_sales_form_names(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  target record;
  customer uuid;
  person record;
  address text;
  found_id uuid;
  registered integer := 0;
  waitlisted integer := 0;
  already integer := 0;
  shared integer := 0;
  other_email integer := 0;
  found_email text;
begin
  if (select auth.uid()) is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  perform 1 from academy_v2.sales_form_requests r where r.id = p_request_id for update;
  if not found then raise exception 'Form request not found' using errcode = 'P0002'; end if;
  select * into target from academy_v2_private.sales_form_target(p_request_id);
  if target.problem is not null then raise exception '%', target.problem using errcode = '23514'; end if;
  select o.customer_id into customer from academy_v2.order_lines l join academy_v2.orders o on o.id = l.order_id where l.id = target.target_line;

  perform 1 from academy_v2.sessions s where s.id = target.target_session for update;
  -- After a cancelled session the record of the person counts, because Operations could have corrected it.
  -- A record without an address was a shared address, or none, so the form decides again.
  for person in
    select p.position, coalesce(x.full_name, p.full_name) as full_name, coalesce(lower(x.email), p.email) as email, x.phone
    from academy_v2.sales_form_participants p left join academy_v2.participants x on x.id = p.participant_id
    where p.request_id = p_request_id and academy_v2_private.form_name_waits(p.participant_id, target.target_session) order by p.position
  loop
    -- A person that Operations entered by hand, or that an earlier form brought, stays one record. The name decides on the
    -- seats of this order. Elsewhere the address has to fit too, because two people of one company can share a name.
    select x.id, lower(x.email) into found_id, found_email from academy_v2.participants x
    where x.session_id = target.target_session and x.customer_id = customer and x.status not in ('cancelled', 'transferred')
      and lower(btrim(x.full_name)) = lower(btrim(person.full_name))
      and not exists (select 1 from academy_v2.sales_form_participants f where f.participant_id = x.id and f.request_id = p_request_id)
      and (x.email is null or person.email is null or lower(x.email) = person.email or x.order_line_id = target.target_line)
    order by coalesce(lower(x.email) = person.email, false) desc, x.created_at limit 1;
    if found_id is not null then
      already := already + 1;
      -- A corrected address, or another person with this name. Operations compares, and the roster stays as it is.
      if found_email <> person.email then other_email := other_email + 1; end if;
    else
      -- A roster holds each address once. Colleagues often give one shared address, so the next person joins without it.
      address := case when exists (
        select 1 from academy_v2.participants x
        where x.session_id = target.target_session and lower(x.email) = person.email and x.status not in ('cancelled', 'transferred')
      ) then null else person.email end;
      if address is distinct from person.email then shared := shared + 1; end if;
      found_id := academy_v2_private.register_participant_v2(target.target_session, null, target.target_line, person.full_name, address, person.phone);
      if (select x.status from academy_v2.participants x where x.id = found_id) = 'waitlisted' then waitlisted := waitlisted + 1; else registered := registered + 1; end if;
    end if;
    update academy_v2.sales_form_participants set participant_id = found_id where request_id = p_request_id and position = person.position;
  end loop;
  return jsonb_build_object('session_id', target.target_session, 'registered', registered, 'waitlisted', waitlisted, 'already', already, 'shared_email', shared, 'other_email', other_email);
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
create function academy_v2.sales_form_roster(p_request_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$ select academy_v2_private.sales_form_roster(p_request_id); $$;

do $$
declare
  signature text;
begin
  foreach signature in array array[
    'academy_v2_private.may_use_billing(uuid)', 'academy_v2_private.may_read_form_names(uuid)',
    'academy_v2_private.save_customer_billing(uuid, jsonb)', 'academy_v2.save_customer_billing(uuid, jsonb)',
    'academy_v2_private.mark_billing_copied(uuid)', 'academy_v2.mark_billing_copied(uuid)',
    'academy_v2_private.import_sales_form_request(jsonb, jsonb, jsonb)', 'academy_v2.import_sales_form_request(jsonb, jsonb, jsonb)',
    'academy_v2_private.register_sales_form_names(uuid)', 'academy_v2.register_sales_form_names(uuid)',
    'academy_v2_private.sales_form_roster(uuid)', 'academy_v2.sales_form_roster(uuid)'] loop
    execute format('revoke all on function %s from public, anon', signature);
    execute format('grant execute on function %s to authenticated', signature);
  end loop;
end $$;
