-- Faults found while the user manuals were written, part 1: Sales. Additive only: two new
-- functions, three replaced function bodies, one replaced trigger. No row changes.

-- 1. A Manager decides the price that was on the screen (Q1). The page sends the moment of the
-- quotation it showed. A later change of a line, a price or the discount is refused.
create or replace function academy_v2_private.decide_quotation(p_quotation_id uuid, p_action text, p_seen timestamptz, p_reason text default null)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  quotation_row academy_v2.quotations%rowtype;
  before_prices jsonb;
  after_prices jsonb;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_action not in ('approve', 'reject') then raise exception 'Unsupported quotation decision' using errcode = '22023'; end if;
  if not academy_v2_private.has_role(array['manager']::text[]) then
    raise exception 'Manager approval required' using errcode = '42501';
  end if;
  select * into quotation_row from academy_v2.quotations where id = p_quotation_id for update;
  if not found then raise exception 'Quotation not found' using errcode = 'P0002'; end if;
  if quotation_row.approval_status <> 'pending' then
    raise exception 'This quotation is not pending approval' using errcode = '23514';
  end if;
  if p_seen is null or quotation_row.updated_at <> p_seen then
    raise exception 'This quotation changed after you opened the page. Review it again' using errcode = '23514';
  end if;
  if p_action = 'approve' and quotation_row.status = 'draft' then
    -- The approved list price itself is able to change while a request waits. The new price is
    -- kept on the lines and the Manager looks again, so this answers instead of raising.
    select jsonb_object_agg(l.id, l.list_price) into before_prices from academy_v2.quotation_lines l where l.quotation_id = p_quotation_id;
    update academy_v2.quotation_lines set updated_at = now() where quotation_id = p_quotation_id;
    select jsonb_object_agg(l.id, l.list_price) into after_prices from academy_v2.quotation_lines l where l.quotation_id = p_quotation_id;
    if before_prices is distinct from after_prices then return 'review_again'; end if;
  end if;
  return academy_v2_private.transition_quotation(p_quotation_id, p_action, p_reason);
end;
$function$;

create or replace function academy_v2.decide_quotation(p_quotation_id uuid, p_action text, p_seen timestamptz, p_reason text default null)
returns text
language sql
set search_path to ''
as $function$ select academy_v2_private.decide_quotation(p_quotation_id, p_action, p_seen, p_reason); $function$;

-- 2. The customer contact of a lead, its quotation and its order (Q3). One contact for the whole
-- chain, open until Operations holds the order.
create or replace function academy_v2_private.set_sales_contact(p_inquiry_id uuid, p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  inquiry_row academy_v2.inquiries%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into inquiry_row from academy_v2.inquiries where id = p_inquiry_id for update;
  if not found or not academy_v2_private.can_manage_sales(inquiry_row.owner_id) then
    raise exception 'Lead not found or access denied' using errcode = '42501';
  end if;
  if not exists (
    select 1 from academy_v2.contacts c
    where c.id = p_contact_id and c.customer_id = inquiry_row.customer_id and c.is_active
  ) then
    raise exception 'Choose an active contact of this customer' using errcode = '23514';
  end if;
  perform 1 from academy_v2.orders o where o.inquiry_id = p_inquiry_id for update;
  if exists (
    select 1 from academy_v2.orders o
    where o.inquiry_id = p_inquiry_id and o.status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')
  ) then
    raise exception 'Operations holds the order. The contact changes only while Sales prepares it' using errcode = '23514';
  end if;
  update academy_v2.inquiries set contact_id = p_contact_id where id = p_inquiry_id and contact_id is distinct from p_contact_id;
  update academy_v2.quotations set contact_id = p_contact_id where inquiry_id = p_inquiry_id and contact_id is distinct from p_contact_id;
  update academy_v2.orders set contact_id = p_contact_id
  where inquiry_id = p_inquiry_id and status in ('draft', 'returned') and contact_id is distinct from p_contact_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'inquiry.contact_changed', 'inquiry', p_inquiry_id::text,
    jsonb_strip_nulls(jsonb_build_object('contact_before', inquiry_row.contact_id, 'contact_after', p_contact_id)));
end;
$function$;

create or replace function academy_v2.set_sales_contact(p_inquiry_id uuid, p_contact_id uuid)
returns void
language sql
set search_path to ''
as $function$ select academy_v2_private.set_sales_contact(p_inquiry_id, p_contact_id); $function$;

revoke all on function academy_v2_private.decide_quotation(uuid, text, timestamptz, text) from public, anon;
revoke all on function academy_v2.decide_quotation(uuid, text, timestamptz, text) from public, anon;
revoke all on function academy_v2_private.set_sales_contact(uuid, uuid) from public, anon;
revoke all on function academy_v2.set_sales_contact(uuid, uuid) from public, anon;
grant execute on function academy_v2_private.decide_quotation(uuid, text, timestamptz, text) to authenticated;
grant execute on function academy_v2.decide_quotation(uuid, text, timestamptz, text) to authenticated;
grant execute on function academy_v2_private.set_sales_contact(uuid, uuid) to authenticated;
grant execute on function academy_v2.set_sales_contact(uuid, uuid) to authenticated;

-- 3. The Manager hears about a discount percent above the limit, and the line closes when the
-- price goes back within it (Q5). "update of approval_status" missed changes made by a trigger.
create or replace trigger quotations_notify
after update on academy_v2.quotations
for each row when (old.approval_status is distinct from new.approval_status)
execute function academy_v2_private.notify_quotation();

-- 4. The discount below the list price, not only the percent field (Q8).
CREATE OR REPLACE FUNCTION academy_v2_private.quotation_rejection(p_quotation_id uuid)
 RETURNS TABLE(reason text, decided_at timestamp with time zone, decided_by text, discount_percent numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.reason, e.occurred_at, p.full_name, coalesce(nullif(e.details ->> 'effective_discount', ''), nullif(e.details ->> 'discount_percent', ''))::numeric
  from academy_v2.audit_events e
  left join academy_v2.profiles p on p.id = e.actor_id
  where e.entity_type = 'quotation' and e.entity_id = p_quotation_id::text and e.action = 'quotation.rejected'
  order by e.occurred_at desc, e.id desc
  limit 1;
$function$

;

CREATE OR REPLACE FUNCTION academy_v2.quotation_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- Read once: the list and the counts both use it, and the access rule runs once per record.
  with base as materialized (select q.id, q.quotation_number, q.customer_id, q.owner_id, q.status, q.approval_status, coalesce(q.effective_discount_percent, q.discount_percent) as discount_percent from academy_v2.quotations q),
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
    select g.position, q.id, q.quotation_number, q.inquiry_id, q.customer_id, q.owner_id, q.status, q.discount_percent, q.effective_discount_percent, q.approval_status, q.created_at,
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
$function$

;
