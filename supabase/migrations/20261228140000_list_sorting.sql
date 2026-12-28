-- Lists sort by age and by urgency.
-- Additive only: the same five list functions with one more sort key each. Rows, counts, filters, arguments and access stay as they are.
-- "priority" puts the open record with the earliest date first: follow-up of a lead, end date of a quotation, requested start of an order.
-- A closed record has no urgency and stands last. "created" sorts customers by the day they were added, "registered" participants by their number.

create or replace function academy_v2.lead_list(p_search text, p_owner text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (select (select auth.uid()) as id, coalesce(btrim(p_search), '') <> '' as searching),
  matching as (
    select i.id, i.inquiry_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = i.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = i.owner_id and p.is_active)
        when 'follow_up' then i.follow_up_on::text when 'status' then i.status
        when 'priority' then case when i.status not in ('won', 'lost') then i.follow_up_on::text end end as skey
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
      case when p_dir = 'asc' and p_sort not in ('customer', 'owner', 'follow_up', 'status', 'priority') then m.inquiry_number end asc,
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

create or replace function academy_v2.quotation_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  -- Read once: the list and the counts both use it, and the access rule runs once per record.
  with base as materialized (select q.id, q.quotation_number, q.customer_id, q.owner_id, q.status, case when q.status = 'sent' and q.valid_until < academy_v2_private.manila_today() then 'expired' else q.status end as shown_status, q.approval_status, q.valid_until, coalesce(q.effective_discount_percent, q.discount_percent) as discount_percent from academy_v2.quotations q),
  matching as (
    select q.id, q.quotation_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = q.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = q.owner_id and p.is_active)
        when 'approval' then q.approval_status when 'status' then q.shown_status
        when 'priority' then case when q.status in ('draft', 'sent') then q.valid_until::text end end as skey,
      case p_sort when 'discount' then q.discount_percent when 'customer' then null when 'owner' then null when 'approval' then null when 'status' then null when 'priority' then null else q.quotation_number end as nkey
    from base q
    where case when coalesce(btrim(p_search), '') = '' then true else academy_v2_private.found_in(p_search, academy_v2_private.display_number('Q', q.quotation_number),
        (select c.name from academy_v2.customers c where c.id = q.customer_id),
        (select p.full_name from academy_v2.profiles p where p.id = q.owner_id and p.is_active)) end
      and case coalesce(p_status, '') when '' then q.status in ('draft', 'sent') when 'all' then true when 'pending' then q.approval_status = 'pending' else q.shown_status = p_status end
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
    select g.position, q.id, q.quotation_number, q.inquiry_id, q.customer_id, q.owner_id, case when q.status = 'sent' and q.valid_until < academy_v2_private.manila_today() then 'expired' else q.status end as status, q.valid_until, q.discount_percent, q.effective_discount_percent, q.approval_status, q.created_at,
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

create or replace function academy_v2.order_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  -- Read once: the list and the counts both use it, and the access rule runs once per record.
  with base as materialized (select o.id, o.order_number, o.customer_id, o.sales_owner_id, o.status, o.requested_start_date from academy_v2.orders o),
  matching as (
    select o.id, o.order_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = o.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = o.sales_owner_id and p.is_active)
        when 'requested' then o.requested_start_date::text when 'status' then o.status
        when 'priority' then case when o.status not in ('completed', 'cancelled') then o.requested_start_date::text end end as skey
    from base o
    where case when coalesce(btrim(p_search), '') = '' then true else academy_v2_private.found_in(p_search, academy_v2_private.display_number('ORD', o.order_number),
        (select c.name from academy_v2.customers c where c.id = o.customer_id),
        (select p.full_name from academy_v2.profiles p where p.id = o.sales_owner_id and p.is_active)) end
      and case coalesce(p_status, '') when '' then o.status not in ('completed', 'cancelled') when 'all' then true else o.status = p_status end
  ),
  page as (
    select m.id, row_number() over (order by
      case when p_dir = 'asc' then m.skey end asc nulls last, case when p_dir <> 'asc' then m.skey end desc nulls last,
      case when p_dir = 'asc' and p_sort not in ('customer', 'owner', 'requested', 'status', 'priority') then m.order_number end asc,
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

create or replace function academy_v2.customer_directory(p_search text, p_stage text, p_industry text, p_missing_sap boolean, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with ordered as (select distinct r.customer_id from academy_v2.orders r),
  base as (
    select c.id, c.name, c.email_domain, c.industry, c.sap_customer_number, c.is_own_company, c.created_at,
      case when c.status = 'archived' then 'archived' when o.customer_id is not null then 'customer' else 'prospect' end as stage
    from academy_v2.customers c left join ordered o on o.customer_id = c.id
  ),
  matching as (
    select b.id, b.name,
      case p_sort when 'sap' then nullif(lower(b.sap_customer_number), '') when 'industry' then nullif(lower(b.industry), '')
        when 'status' then b.stage when 'contacts' then null when 'leads' then null when 'orders' then null when 'created' then null else lower(b.name) end as skey,
      case p_sort when 'contacts' then (select count(*) from academy_v2.contacts t where t.customer_id = b.id and t.is_active)
        when 'leads' then (select count(*) from academy_v2.inquiries i where i.customer_id = b.id and i.status not in ('won', 'lost'))
        when 'orders' then (select count(*) from academy_v2.orders r where r.customer_id = b.id)
        when 'created' then extract(epoch from b.created_at) end as nkey
    from base b
    where case when coalesce(btrim(p_search), '') = '' then true
        else academy_v2_private.found_in(p_search, b.name, b.sap_customer_number, b.email_domain, b.industry)
          or exists (select 1 from academy_v2.contacts t where t.customer_id = b.id and academy_v2_private.found_in(p_search, t.full_name, t.email)) end
      and case coalesce(p_stage, '') when '' then b.stage <> 'archived' when 'all' then true else b.stage = p_stage end
      and (coalesce(p_industry, '') = '' or btrim(b.industry) = p_industry)
      and (not coalesce(p_missing_sap, false) or (not b.is_own_company and (b.sap_customer_number is null or b.sap_customer_number = '')))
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
    select g.position, c.id, c.name, c.email_domain, c.industry, c.address, c.sap_customer_number, c.status, c.is_own_company,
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
      'without_sap', count(*) filter (where b.stage <> 'archived' and not b.is_own_company and (b.sap_customer_number is null or b.sap_customer_number = '')),
      'archived', count(*) filter (where b.stage = 'archived'),
      'all', count(*)) from base b),
    'industries', coalesce((select jsonb_agg(x.industry order by lower(x.industry)) from (select distinct btrim(c.industry) as industry from academy_v2.customers c where btrim(coalesce(c.industry, '')) <> '') x), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(s) - 'position' order by s.position) from shown s), '[]'::jsonb));
$$;

create or replace function academy_v2.participant_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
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
        when 'status' then b.status when 'outcome' then b.attendance_status when 'certificate' then lower(coalesce(b.certificate_number, b.certificate_status))
        when 'registered' then lpad(b.participant_number::text, 12, '0') else lower(b.full_name) end as skey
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
