-- List pages read from the database one page at a time: search, filters, sorting, counts and the page itself
-- are worked out here. Additive: functions and indexes only. Every function runs with the caller's own access,
-- so Row Level Security decides what each person is shown, as before.

create function academy_v2_private.display_number(p_prefix text, p_number bigint)
returns text language sql immutable set search_path = ''
as $$ select p_prefix || '-' || case when length(p_number::text) >= 5 then p_number::text else lpad(p_number::text, 5, '0') end; $$;
grant execute on function academy_v2_private.display_number(text, bigint) to authenticated;

-- True when the search text is empty or found in one of the values, without case.
create function academy_v2_private.found_in(p_needle text, variadic p_values text[])
returns boolean language sql immutable set search_path = ''
as $$ select coalesce(btrim(p_needle), '') = '' or position(lower(btrim(p_needle)) in lower(array_to_string(p_values, chr(31)))) > 0; $$;
grant execute on function academy_v2_private.found_in(text, text[]) to authenticated;

create index if not exists inquiries_status_owner_idx on academy_v2.inquiries(status, owner_id);
create index if not exists inquiries_number_idx on academy_v2.inquiries(inquiry_number desc);
create index if not exists contacts_customer_active_idx on academy_v2.contacts(customer_id, is_active);
create index if not exists customers_name_idx on academy_v2.customers(lower(name));

-- ---------------------------------------------------------------------------------------------------------
-- How every list below works, so that it stays fast with many records:
-- 1. "matching" reads the main table only. Names from other tables are looked up for a row only when the
--    search text or the chosen sort order needs them (a CASE runs only the branch it takes).
-- 2. "page" keeps the ids of one page. 3. The names for display are joined for the rows of that page alone.
-- ---------------------------------------------------------------------------------------------------------

-- ---------------------------------------------------------------------------------------------------------
-- Leads (Leads page and Sales pipeline)
-- p_owner: all | unassigned | mine | desk | a profile id.   p_status: '' (open) | all | one status.
-- ---------------------------------------------------------------------------------------------------------
create function academy_v2.lead_list(p_search text, p_owner text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with me as (select (select auth.uid()) as id, coalesce(btrim(p_search), '') <> '' as searching),
  matching as (
    select i.id, i.inquiry_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = i.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = i.owner_id and p.is_active)
        when 'follow_up' then i.follow_up_on::text when 'status' then i.status end as skey
    from academy_v2.inquiries i, me
    where case when not me.searching then true else academy_v2_private.found_in(p_search, academy_v2_private.display_number('INQ', i.inquiry_number),
        (select c.name from academy_v2.customers c where c.id = i.customer_id),
        (select ct.full_name from academy_v2.contacts ct where ct.id = i.contact_id),
        (select co.code || ' · ' || co.title from academy_v2.courses co where co.id = i.course_id),
        i.requirement_summary, i.next_action,
        case i.channel when 'webshop' then 'Webshop' when 'shared_mailbox' then 'Shared mailbox' when 'referral' then 'Personal referral' when 'social_media' then 'Social media' end) end
      and case coalesce(p_owner, 'all')
        when 'all' then true
        when 'unassigned' then i.owner_id is null
        when 'mine' then i.owner_id = me.id
        when 'desk' then i.owner_id = me.id or (i.status = 'new' and i.owner_id is null)
        else i.owner_id::text = p_owner end
      and case coalesce(p_status, '') when '' then i.status not in ('won', 'lost') when 'all' then true else i.status = p_status end
  ),
  page as (
    select m.id, row_number() over (order by
      case when p_dir = 'asc' then m.skey end asc nulls last, case when p_dir <> 'asc' then m.skey end desc nulls last,
      case when p_dir = 'asc' and p_sort not in ('customer', 'owner', 'follow_up', 'status') then m.inquiry_number end asc,
      m.inquiry_number desc) as position
    from matching m
    order by position
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  ),
  shown as (
    select g.position, i.id, i.inquiry_number, i.customer_id, i.contact_id, i.course_id, i.owner_id, i.channel, i.status, i.requirement_summary,
      i.participant_estimate, i.next_action, i.follow_up_on, i.created_at,
      c.name as customer_name, ct.full_name as contact_name,
      case when co.id is not null then co.code || ' · ' || co.title end as course_label,
      p.full_name as owner_name, q.id as quotation_id, q.quotation_number,
      (select m.kind from academy_v2.mailbox_imports m where m.inquiry_id = i.id order by m.id desc limit 1) as import_kind
    from page g
    join academy_v2.inquiries i on i.id = g.id
    left join academy_v2.customers c on c.id = i.customer_id
    left join academy_v2.contacts ct on ct.id = i.contact_id
    left join academy_v2.courses co on co.id = i.course_id
    left join academy_v2.profiles p on p.id = i.owner_id and p.is_active
    left join academy_v2.quotations q on q.inquiry_id = i.id
  )
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'counts', (select jsonb_build_object(
      'desk', count(*) filter (where i.status not in ('won', 'lost') and (i.owner_id = me.id or (i.status = 'new' and i.owner_id is null))),
      'mine', count(*) filter (where i.status not in ('won', 'lost') and i.owner_id = me.id),
      'unassigned', count(*) filter (where i.status = 'new' and i.owner_id is null),
      'open', count(*) filter (where i.status not in ('won', 'lost')),
      'all', count(*)) from academy_v2.inquiries i, me),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) - 'position' order by s.position) from shown s), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Quotations.   p_status: '' (draft, sent) | all | pending (discount approval) | one status.
-- ---------------------------------------------------------------------------------------------------------
create function academy_v2.quotation_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  -- Read once: the list and the counts both use it, and the access rule runs once per record.
  with base as materialized (select q.id, q.quotation_number, q.customer_id, q.owner_id, q.status, q.approval_status, q.discount_percent from academy_v2.quotations q),
  matching as (
    select q.id, q.quotation_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = q.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = q.owner_id and p.is_active)
        when 'approval' then q.approval_status when 'status' then q.status end as skey,
      case p_sort when 'discount' then q.discount_percent when 'customer' then null when 'owner' then null when 'approval' then null when 'status' then null else q.quotation_number end as nkey
    from base q
    where case when coalesce(btrim(p_search), '') = '' then true else academy_v2_private.found_in(p_search, academy_v2_private.display_number('Q', q.quotation_number),
        (select c.name from academy_v2.customers c where c.id = q.customer_id),
        (select p.full_name from academy_v2.profiles p where p.id = q.owner_id and p.is_active)) end
      and case coalesce(p_status, '') when '' then q.status in ('draft', 'sent') when 'all' then true when 'pending' then q.approval_status = 'pending' else q.status = p_status end
  ),
  page as (
    select m.id, row_number() over (order by
      case when p_dir = 'asc' then m.skey end asc nulls last, case when p_dir <> 'asc' then m.skey end desc nulls last,
      case when p_dir = 'asc' then m.nkey end asc nulls last, case when p_dir <> 'asc' then m.nkey end desc nulls last,
      m.quotation_number desc) as position
    from matching m
    order by position
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  ),
  shown as (
    select g.position, q.id, q.quotation_number, q.inquiry_id, q.customer_id, q.owner_id, q.status, q.discount_percent, q.approval_status, q.created_at,
      c.name as customer_name, p.full_name as owner_name
    from page g
    join academy_v2.quotations q on q.id = g.id
    left join academy_v2.customers c on c.id = q.customer_id
    left join academy_v2.profiles p on p.id = q.owner_id and p.is_active
  )
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'counts', (select jsonb_build_object(
      'open', count(*) filter (where q.status in ('draft', 'sent')),
      'pending', count(*) filter (where q.approval_status = 'pending'),
      'accepted', count(*) filter (where q.status = 'accepted'),
      'all', count(*)) from base q),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) - 'position' order by s.position) from shown s), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Orders.   p_status: '' (not completed, not cancelled) | all | one status.
-- ---------------------------------------------------------------------------------------------------------
create function academy_v2.order_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  -- Read once: the list and the counts both use it, and the access rule runs once per record.
  with base as materialized (select o.id, o.order_number, o.customer_id, o.sales_owner_id, o.status, o.requested_start_date from academy_v2.orders o),
  matching as (
    select o.id, o.order_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = o.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = o.sales_owner_id and p.is_active)
        when 'requested' then o.requested_start_date::text when 'status' then o.status end as skey
    from base o
    where case when coalesce(btrim(p_search), '') = '' then true else academy_v2_private.found_in(p_search, academy_v2_private.display_number('ORD', o.order_number),
        (select c.name from academy_v2.customers c where c.id = o.customer_id),
        (select p.full_name from academy_v2.profiles p where p.id = o.sales_owner_id and p.is_active)) end
      and case coalesce(p_status, '') when '' then o.status not in ('completed', 'cancelled') when 'all' then true else o.status = p_status end
  ),
  page as (
    select m.id, row_number() over (order by
      case when p_dir = 'asc' then m.skey end asc nulls last, case when p_dir <> 'asc' then m.skey end desc nulls last,
      case when p_dir = 'asc' and p_sort not in ('customer', 'owner', 'requested', 'status') then m.order_number end asc,
      m.order_number desc) as position
    from matching m
    order by position
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  ),
  shown as (
    select g.position, o.id, o.order_number, o.customer_id, o.sales_owner_id, o.status, o.requested_start_date, o.created_at,
      c.name as customer_name, p.full_name as owner_name
    from page g
    join academy_v2.orders o on o.id = g.id
    left join academy_v2.customers c on c.id = o.customer_id
    left join academy_v2.profiles p on p.id = o.sales_owner_id and p.is_active
  )
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'counts', (select jsonb_build_object(
      'active', count(*) filter (where o.status not in ('completed', 'cancelled')),
      'draft', count(*) filter (where o.status = 'draft'),
      'returned', count(*) filter (where o.status = 'returned'),
      'all', count(*)) from base o),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) - 'position' order by s.position) from shown s), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Customer Directory.   p_stage: '' (not archived) | all | prospect | customer | archived.
-- A company with at least one order is a customer. The search also reads the names and emails of its contacts.
-- ---------------------------------------------------------------------------------------------------------
create function academy_v2.customer_directory(p_search text, p_stage text, p_industry text, p_missing_sap boolean, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with ordered as (select distinct r.customer_id from academy_v2.orders r),
  base as (
    select c.id, c.name, c.email_domain, c.industry, c.sap_customer_number,
      case when c.status = 'archived' then 'archived' when o.customer_id is not null then 'customer' else 'prospect' end as stage
    from academy_v2.customers c left join ordered o on o.customer_id = c.id
  ),
  matching as (
    select b.id, b.name,
      case p_sort when 'sap' then nullif(lower(b.sap_customer_number), '') when 'industry' then nullif(lower(b.industry), '')
        when 'status' then b.stage when 'contacts' then null when 'leads' then null when 'orders' then null else lower(b.name) end as skey,
      case p_sort when 'contacts' then (select count(*) from academy_v2.contacts t where t.customer_id = b.id and t.is_active)
        when 'leads' then (select count(*) from academy_v2.inquiries i where i.customer_id = b.id and i.status not in ('won', 'lost'))
        when 'orders' then (select count(*) from academy_v2.orders r where r.customer_id = b.id) end as nkey
    from base b
    where case when coalesce(btrim(p_search), '') = '' then true
        else academy_v2_private.found_in(p_search, b.name, b.sap_customer_number, b.email_domain, b.industry)
          or exists (select 1 from academy_v2.contacts t where t.customer_id = b.id and academy_v2_private.found_in(p_search, t.full_name, t.email)) end
      and case coalesce(p_stage, '') when '' then b.stage <> 'archived' when 'all' then true else b.stage = p_stage end
      and (coalesce(p_industry, '') = '' or btrim(b.industry) = p_industry)
      and (not coalesce(p_missing_sap, false) or b.sap_customer_number is null or b.sap_customer_number = '')
  ),
  page as (
    select m.id, row_number() over (order by
      case when p_dir <> 'desc' then m.skey end asc nulls last, case when p_dir = 'desc' then m.skey end desc nulls last,
      case when p_dir <> 'desc' then m.nkey end asc nulls last, case when p_dir = 'desc' then m.nkey end desc nulls last,
      lower(m.name), m.id) as position
    from matching m
    order by position
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  ),
  shown as (
    select g.position, c.id, c.name, c.email_domain, c.industry, c.address, c.sap_customer_number, c.status,
      coalesce(k.active_contacts, 0) as active_contacts, k.first_contact,
      coalesce(l.open_leads, 0) as open_leads, l.first_open_lead, coalesce(o.orders, 0) as orders,
      case when c.status = 'archived' then 'archived' when coalesce(o.orders, 0) > 0 then 'customer' else 'prospect' end as stage
    from page g
    join academy_v2.customers c on c.id = g.id
    left join lateral (
      select count(*) as active_contacts, (array_agg(t.full_name order by t.full_name, t.id))[1] as first_contact
      from academy_v2.contacts t where t.customer_id = c.id and t.is_active) k on true
    left join lateral (
      select count(*) as open_leads, (array_agg(i.id order by i.created_at desc, i.id))[1] as first_open_lead
      from academy_v2.inquiries i where i.customer_id = c.id and i.status not in ('won', 'lost')) l on true
    left join lateral (select count(*) as orders from academy_v2.orders r where r.customer_id = c.id) o on true
  )
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'counts', (select jsonb_build_object(
      'companies', count(*) filter (where b.stage <> 'archived'),
      'customers', count(*) filter (where b.stage = 'customer'),
      'prospects', count(*) filter (where b.stage = 'prospect'),
      'without_sap', count(*) filter (where b.stage <> 'archived' and (b.sap_customer_number is null or b.sap_customer_number = '')),
      'archived', count(*) filter (where b.stage = 'archived'),
      'all', count(*)) from base b),
    'industries', coalesce((select jsonb_agg(x.industry order by lower(x.industry)) from (select distinct btrim(c.industry) as industry from academy_v2.customers c where btrim(coalesce(c.industry, '')) <> '') x), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) - 'position' order by s.position) from shown s), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The participant read every page goes through. Same rows and the same hidden contact details as before.
-- Before: the role and the session rule were worked out again for every participant (0.7 s at 25,000 participants).
-- Now: the signed-in person is read once and the session rule runs once per session.
-- ---------------------------------------------------------------------------------------------------------
create or replace function academy_v2_private.list_participants()
returns table(id uuid, participant_number bigint, session_id uuid, customer_id uuid, order_line_id uuid, full_name text, email text, phone text, employee_reference text, status text, attendance_status text, attended_minutes integer, assessment_status text, assessment_score numeric, certificate_status text, certificate_number text, certificate_issued_at timestamp with time zone, certificate_note text, created_at timestamp with time zone)
language sql stable security definer set search_path = ''
as $$
  with me as materialized (
    select p.id, p.role, coalesce(p.is_sales_supervisor, false) as supervisor
    from academy_v2.profiles p where p.id = (select auth.uid()) and p.is_active
  ),
  seen as materialized (select s.id, s.order_id from academy_v2.sessions s where academy_v2_private.can_view_session(s.id))
  select p.id, p.participant_number, p.session_id, p.customer_id, p.order_line_id, p.full_name,
    case when d.shown then p.email end, case when d.shown then p.phone end, case when d.shown then p.employee_reference end,
    p.status, p.attendance_status, p.attended_minutes, p.assessment_status, p.assessment_score, p.certificate_status, p.certificate_number, p.certificate_issued_at,
    case when d.shown then p.certificate_note end, p.created_at
  from academy_v2.participants p
  join seen s on s.id = p.session_id
  left join academy_v2.orders session_order on session_order.id = s.order_id
  left join academy_v2.order_lines reservation_line on reservation_line.id = p.order_line_id
  left join academy_v2.orders reservation_order on reservation_order.id = reservation_line.order_id
  left join me on true
  -- Contact details: administrator and operations always, a sales rep for their own order, a sales supervisor for every order.
  cross join lateral (select coalesce(me.role in ('administrator', 'operations')
    or (me.role = 'sales' and (me.supervisor or me.id = coalesce(reservation_order.sales_owner_id, session_order.sales_owner_id))), false) as shown) d;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Participants.   p_status: '' (all) | active (registered, confirmed) | a registration status | a certificate status.
-- Every read goes through list_participants(), so contact details stay hidden from the same people as before.
-- ---------------------------------------------------------------------------------------------------------
create function academy_v2.participant_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with base as materialized (
    select t.id, t.participant_number, t.session_id, t.customer_id, t.full_name, t.email, t.employee_reference, t.status, t.attendance_status,
      t.assessment_status, t.certificate_status, t.certificate_number
    from academy_v2.list_participants() t
  ),
  matching as (
    select b.id, b.participant_number, b.full_name,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = b.customer_id)
        when 'session' then (select to_char(s.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') from academy_v2.sessions s where s.id = b.session_id)
        when 'status' then b.status when 'outcome' then b.attendance_status when 'certificate' then lower(coalesce(b.certificate_number, b.certificate_status)) else lower(b.full_name) end as skey
    from base b
    where case when coalesce(btrim(p_search), '') = '' then true else academy_v2_private.found_in(p_search, b.full_name, b.email, b.employee_reference, b.certificate_number,
        (select c.name from academy_v2.customers c where c.id = b.customer_id),
        (select concat_ws(chr(31), co.title, co.code, academy_v2_private.display_number('SES', s.session_number)) from academy_v2.sessions s left join academy_v2.courses co on co.id = s.course_id where s.id = b.session_id)) end
      and case coalesce(p_status, '') when '' then true when 'active' then b.status in ('registered', 'confirmed') else b.status = p_status or b.certificate_status = p_status end
  ),
  page as (
    select m.id, row_number() over (order by
      case when p_dir <> 'desc' then m.skey end asc nulls last, case when p_dir = 'desc' then m.skey end desc nulls last,
      lower(m.full_name), m.participant_number) as position
    from matching m
    order by position
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  ),
  shown as (
    select g.position, b.*, c.name as customer_name, s.session_number, s.starts_at as session_starts_at, co.title as course_title, co.code as course_code
    from page g
    join base b on b.id = g.id
    left join academy_v2.customers c on c.id = b.customer_id
    left join academy_v2.sessions s on s.id = b.session_id
    left join academy_v2.courses co on co.id = s.course_id
  )
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'counts', (select jsonb_build_object(
      'all', count(*),
      'active', count(*) filter (where t.status in ('registered', 'confirmed')),
      'waitlisted', count(*) filter (where t.status = 'waitlisted'),
      'completed', count(*) filter (where t.status = 'completed'),
      'issued', count(*) filter (where t.certificate_status = 'issued')) from base t),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) - 'position' order by s.position) from shown s), '[]'::jsonb));
$$;

-- Counts for the tabs of the Sales page.
create function academy_v2.sales_counts()
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'pipeline', (select count(*) from academy_v2.inquiries i where i.status not in ('won', 'lost')),
    'quotations', (select count(*) from academy_v2.quotations q where q.status in ('draft', 'sent')),
    'orders', (select count(*) from academy_v2.orders o where o.status not in ('completed', 'cancelled')));
$$;

revoke all on function academy_v2.lead_list(text, text, text, text, text, integer, integer) from public, anon;
revoke all on function academy_v2.quotation_list(text, text, text, text, integer, integer) from public, anon;
revoke all on function academy_v2.order_list(text, text, text, text, integer, integer) from public, anon;
revoke all on function academy_v2.customer_directory(text, text, text, boolean, text, text, integer, integer) from public, anon;
revoke all on function academy_v2.participant_list(text, text, text, text, integer, integer) from public, anon;
revoke all on function academy_v2.sales_counts() from public, anon;
revoke all on function academy_v2_private.display_number(text, bigint) from public, anon;
revoke all on function academy_v2_private.found_in(text, text[]) from public, anon;
grant execute on function academy_v2.lead_list(text, text, text, text, text, integer, integer) to authenticated;
grant execute on function academy_v2.quotation_list(text, text, text, text, integer, integer) to authenticated;
grant execute on function academy_v2.order_list(text, text, text, text, integer, integer) to authenticated;
grant execute on function academy_v2.customer_directory(text, text, text, boolean, text, text, integer, integer) to authenticated;
grant execute on function academy_v2.participant_list(text, text, text, text, integer, integer) to authenticated;
grant execute on function academy_v2.sales_counts() to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Campaigns with their results. Each lead counts for its first recorded campaign. A committed order counts once.
-- p_id: one campaign only, for the campaign page.   p_status: '' | open | one status.   p_when: '' | running | upcoming | ended, against p_today (Manila date).
-- ---------------------------------------------------------------------------------------------------------
create function academy_v2.campaign_list(p_search text, p_status text, p_channel text, p_owner uuid, p_when text, p_today date, p_sort text, p_dir text, p_limit integer, p_offset integer, p_id uuid default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with visible as (
    select c.*, case when c.starts_on is null and c.ends_on is null then null when c.ends_on < p_today then 'ended' when c.starts_on > p_today then 'upcoming' else 'running' end as timing
    from academy_v2.campaigns c
  ),
  prim as (select t.inquiry_id, t.campaign_id from academy_v2.lead_campaign_touches t join visible v on v.id = t.campaign_id where t.touch_type = 'primary'),
  committed as (select o.id, o.inquiry_id from academy_v2.orders o where o.status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')),
  lead_side as (
    select p.campaign_id, count(*) as leads, count(*) filter (where i.status in ('qualified', 'quoted', 'won')) as qualified,
      count(*) filter (where exists (select 1 from committed c where c.inquiry_id = i.id)) as converted
    from academy_v2.inquiries i left join prim p on p.inquiry_id = i.id group by p.campaign_id
  ),
  quote_side as (select p.campaign_id, count(*) as quotations from academy_v2.quotations q left join prim p on p.inquiry_id = q.inquiry_id where q.status <> 'draft' group by p.campaign_id),
  order_side as (select p.campaign_id, count(*) as orders from committed c left join prim p on p.inquiry_id = c.inquiry_id group by p.campaign_id),
  value_side as (
    select x.campaign_id, jsonb_object_agg(x.currency, x.value) as booking
    from (select p.campaign_id, l.currency, sum(l.participant_count * l.unit_price) as value
          from academy_v2.order_lines l join committed c on c.id = l.order_id left join prim p on p.inquiry_id = c.inquiry_id group by p.campaign_id, l.currency) x
    group by x.campaign_id
  ),
  influence as (
    select d.campaign_id, count(*) as leads, coalesce(sum(d.orders), 0) as orders
    from (select t.campaign_id, t.inquiry_id, (select count(*) from committed c where c.inquiry_id = t.inquiry_id) as orders
          from academy_v2.lead_campaign_touches t join visible v on v.id = t.campaign_id join academy_v2.inquiries i on i.id = t.inquiry_id
          left join prim p on p.inquiry_id = t.inquiry_id
          where t.touch_type <> 'primary' and p.campaign_id is distinct from t.campaign_id) d
    group by d.campaign_id
  ),
  keys as (select v.id as campaign_id from visible v union all select null::uuid),
  results as (
    select k.campaign_id, coalesce(ls.leads, 0) as leads, coalesce(os.orders, 0) as orders,
      jsonb_build_object('campaignId', k.campaign_id, 'leads', coalesce(ls.leads, 0), 'qualifiedLeads', coalesce(ls.qualified, 0), 'quotations', coalesce(qs.quotations, 0),
        'orders', coalesce(os.orders, 0), 'convertedLeads', coalesce(ls.converted, 0), 'bookingValue', coalesce(vs.booking, '{}'::jsonb),
        'influencedLeads', coalesce(inf.leads, 0), 'influencedOrders', coalesce(inf.orders, 0)) as result
    from keys k
    left join lead_side ls on ls.campaign_id is not distinct from k.campaign_id
    left join quote_side qs on qs.campaign_id is not distinct from k.campaign_id
    left join order_side os on os.campaign_id is not distinct from k.campaign_id
    left join value_side vs on vs.campaign_id is not distinct from k.campaign_id
    left join influence inf on inf.campaign_id = k.campaign_id
  ),
  matching as (
    select v.*, r.result, r.leads as result_leads, r.orders as result_orders,
      case p_sort when 'campaign' then lower(v.name) when 'channel' then v.channel when 'starts' then v.starts_on::text when 'status' then null when 'budget' then null when 'leads' then null when 'orders' then null else v.starts_on::text end as skey,
      case p_sort when 'status' then array_position(array['draft', 'planned', 'scheduled', 'active', 'paused', 'completed', 'cancelled', 'archived'], v.status)::numeric
        when 'budget' then coalesce(v.planned_budget, -1) when 'leads' then r.leads when 'orders' then r.orders end as nkey
    from visible v join results r on r.campaign_id = v.id
    where academy_v2_private.found_in(p_search, academy_v2_private.display_number('CMP', v.campaign_number), v.code, v.name, v.objective, v.eloqua_ref, v.salesforce_ref, v.external_ref)
      and case coalesce(p_status, '') when '' then true when 'open' then v.status in ('draft', 'planned', 'scheduled', 'active', 'paused') else v.status = p_status end
      and (coalesce(p_channel, '') = '' or v.channel = p_channel)
      and (p_owner is null or v.owner_id = p_owner)
      and (coalesce(p_when, '') = '' or v.timing = p_when)
      and (p_id is null or v.id = p_id)
  ),
  page as (
    select m.*, row_number() over (order by
      case when p_dir = 'asc' then m.skey end asc nulls last, case when p_dir <> 'asc' then m.skey end desc nulls last,
      case when p_dir = 'asc' then m.nkey end asc nulls last, case when p_dir <> 'asc' then m.nkey end desc nulls last,
      m.campaign_number desc) as position
    from matching m
    order by position
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  )
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'counts', (select jsonb_build_object(
      'all', count(*), 'active', count(*) filter (where v.status = 'active'), 'draft', count(*) filter (where v.status = 'draft'),
      'running', count(*) filter (where v.timing = 'running' and v.status in ('draft', 'planned', 'scheduled', 'active', 'paused')),
      'upcoming', count(*) filter (where v.timing = 'upcoming' and v.status in ('draft', 'planned', 'scheduled', 'active', 'paused'))) from visible v),
    'unattributed', (select r.result from results r where r.campaign_id is null),
    'total_orders', (select count(*) from committed),
    'rows', coalesce((select jsonb_agg(to_jsonb(p) - 'skey' - 'nkey' - 'position' - 'result_leads' - 'result_orders' order by p.position) from page p), '[]'::jsonb));
$$;
revoke all on function academy_v2.campaign_list(text, text, text, uuid, text, date, text, text, integer, integer, uuid) from public, anon;
grant execute on function academy_v2.campaign_list(text, text, text, uuid, text, date, text, text, integer, integer, uuid) to authenticated;
