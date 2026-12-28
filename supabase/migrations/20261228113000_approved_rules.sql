-- Six rules Alan approved on 28 December 2026. Additive only: three new columns, new functions,
-- two new triggers, replaced function bodies. No row changes.

-- 1. A lost lead and a declined quotation keep the reason (Q4, L2).
alter table academy_v2.inquiries add column if not exists closed_reason text
  constraint inquiries_closed_reason_check check (closed_reason is null or char_length(closed_reason) between 5 and 1000);
alter table academy_v2.quotations add column if not exists closed_reason text
  constraint quotations_closed_reason_check check (closed_reason is null or char_length(closed_reason) between 5 and 1000);
grant select (closed_reason) on academy_v2.inquiries to authenticated;
grant select (closed_reason) on academy_v2.quotations to authenticated;

-- A lead turns lost only through a function that records the reason. A load without a signed-in
-- person (sample data, a restore) is not touched.
create or replace function academy_v2_private.guard_lost_inquiry()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.status = 'lost' or new.closed_reason is not null then
      raise exception 'Record the lead first, then close it with a reason' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.status = 'lost' and old.status <> 'lost' and new.closed_reason is null then
    raise exception 'Close the lead with a reason' using errcode = '23514';
  end if;
  if new.status <> 'lost' then new.closed_reason := null; end if;
  return new;
end;
$function$;
revoke all on function academy_v2_private.guard_lost_inquiry() from public, anon, authenticated;
drop trigger if exists inquiries_guard_lost on academy_v2.inquiries;
create trigger inquiries_guard_lost before insert or update of status on academy_v2.inquiries
  for each row execute function academy_v2_private.guard_lost_inquiry();

-- 2. The lead owner, a colleague who covers, the Sales Supervisor or the Administrator closes a lead.
create or replace function academy_v2_private.close_inquiry_lost(p_inquiry_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  actor uuid := (select auth.uid());
  inquiry_row academy_v2.inquiries%rowtype;
  quotation_row academy_v2.quotations%rowtype;
  clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- Quotation first, then lead: the same order as an acceptance, so two people never block each other.
  select * into quotation_row from academy_v2.quotations where inquiry_id = p_inquiry_id for update;
  select * into inquiry_row from academy_v2.inquiries where id = p_inquiry_id for update;
  if inquiry_row.id is null then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not academy_v2_private.can_manage_sales(inquiry_row.owner_id) then
    raise exception 'Lead access denied' using errcode = '42501';
  end if;
  if clean_reason is null or char_length(clean_reason) not between 5 and 1000 then
    raise exception 'Give a reason of 5 to 1000 characters' using errcode = '23514';
  end if;
  if inquiry_row.owner_id is null then
    raise exception 'Assign a Sales owner first' using errcode = '23514';
  end if;
  if inquiry_row.status = 'lost' then raise exception 'This lead is already closed as lost' using errcode = '23514'; end if;
  if inquiry_row.status = 'won' or quotation_row.status = 'accepted' then
    raise exception 'The customer accepted a quotation of this lead. A won lead cannot be closed as lost' using errcode = '23514';
  end if;
  if exists (select 1 from academy_v2.bid_requests b where b.inquiry_id = p_inquiry_id and b.status not in ('won', 'lost', 'no_bid')) then
    raise exception 'This lead has an open RFQ or RFP. Record its result there, and the lead closes with it' using errcode = '23514';
  end if;

  if quotation_row.status in ('draft', 'sent') then
    update academy_v2.quotations
    set status = 'declined', closed_reason = clean_reason,
        approval_status = case when approval_status = 'pending' then 'not_required' else approval_status end
    where id = quotation_row.id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'quotation.declined', 'quotation', quotation_row.id::text, clean_reason,
      jsonb_build_object('from_status', quotation_row.status, 'approval_status', quotation_row.approval_status, 'valid_until', quotation_row.valid_until));
  end if;
  update academy_v2.inquiries set status = 'lost', closed_reason = clean_reason where id = p_inquiry_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'inquiry.closed_lost', 'inquiry', p_inquiry_id::text, clean_reason, jsonb_build_object('from_status', inquiry_row.status));
  return p_inquiry_id;
end;
$function$;
create or replace function academy_v2.close_inquiry_lost(p_inquiry_id uuid, p_reason text)
returns uuid language sql set search_path to ''
as $function$ select academy_v2_private.close_inquiry_lost(p_inquiry_id, p_reason); $function$;
revoke all on function academy_v2_private.close_inquiry_lost(uuid, text) from public, anon;
revoke all on function academy_v2.close_inquiry_lost(uuid, text) from public, anon;
grant execute on function academy_v2_private.close_inquiry_lost(uuid, text) to authenticated;
grant execute on function academy_v2.close_inquiry_lost(uuid, text) to authenticated;

-- 3. A quotation gets the step 'decline'. The rest of the function is unchanged.
create or replace function academy_v2_private.transition_quotation(p_quotation_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  quotation_row academy_v2.quotations%rowtype;
  actor uuid := (select auth.uid());
  next_status text;
  pricing record;
  facts jsonb;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into quotation_row from academy_v2.quotations where id = p_quotation_id for update;
  if not found then raise exception 'Quotation not found' using errcode = 'P0002'; end if;

  if p_action in ('submit', 'accept', 'decline') and not academy_v2_private.can_manage_sales(quotation_row.owner_id) then
    raise exception 'Quotation access denied' using errcode = '42501';
  end if;

  if p_action = 'submit' then
    if quotation_row.status <> 'draft' then raise exception 'Only a draft quotation can be submitted' using errcode = '23514'; end if;
    if not exists (select 1 from academy_v2.quotation_lines l where l.quotation_id = p_quotation_id) then
      raise exception 'Add at least one quotation line before submitting' using errcode = '23514';
    end if;
    -- Take the approved list prices of this moment as the reference of the offer.
    update academy_v2.quotation_lines set updated_at = now() where quotation_id = p_quotation_id;
    select * into pricing from academy_v2_private.quotation_pricing(p_quotation_id, quotation_row.discount_percent);
    if pricing.complimentary and quotation_row.complimentary_reason is null then
      raise exception 'State the reason for complimentary training before submitting a zero price' using errcode = '23514';
    end if;
    facts := jsonb_build_object('discount_percent', quotation_row.discount_percent,
      'effective_discount', pricing.effective, 'approval_basis', pricing.basis);
    if pricing.basis <> 'within_limit' then
      update academy_v2.quotations
      set approval_status = 'pending', approved_by = null, approved_at = null,
          effective_discount_percent = pricing.effective, approval_basis = pricing.basis
      where id = p_quotation_id;
      next_status := 'draft';
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
      values (actor, 'quotation.approval_requested', 'quotation', p_quotation_id::text,
        case when pricing.complimentary then quotation_row.complimentary_reason end, facts);
    else
      update academy_v2.quotations
      set status = 'sent', approval_status = 'not_required', issued_at = now(),
          effective_discount_percent = pricing.effective, approval_basis = pricing.basis
      where id = p_quotation_id;
      next_status := 'sent';
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'quotation.sent', 'quotation', p_quotation_id::text, facts);
    end if;
  elsif p_action in ('approve', 'reject') then
    if not academy_v2_private.has_role(array['manager']::text[]) then
      raise exception 'Manager approval required' using errcode = '42501';
    end if;
    if quotation_row.owner_id = actor then
      raise exception 'A quotation owner cannot approve their own discount' using errcode = '42501';
    end if;
    if quotation_row.approval_status <> 'pending' then
      raise exception 'This quotation is not pending approval' using errcode = '23514';
    end if;
    if p_action = 'reject' and char_length(btrim(coalesce(p_reason, ''))) < 5 then
      raise exception 'A rejection reason is required' using errcode = '23514';
    end if;
    if quotation_row.status = 'draft' then
      update academy_v2.quotation_lines set updated_at = now() where quotation_id = p_quotation_id;
    end if;
    select * into pricing from academy_v2_private.quotation_pricing(p_quotation_id, quotation_row.discount_percent);
    if p_action = 'approve' and pricing.complimentary and quotation_row.complimentary_reason is null then
      raise exception 'Complimentary training needs a stated reason before approval' using errcode = '23514';
    end if;
    facts := jsonb_build_object('discount_percent', quotation_row.discount_percent,
      'effective_discount', pricing.effective, 'approval_basis', pricing.basis);
    if p_action = 'approve' then
      -- A draft is issued by the approval. An issued quotation that waited for a late approval keeps its status.
      update academy_v2.quotations
      set status = case when status = 'draft' then 'sent' else status end,
          approval_status = 'approved', approved_by = actor, approved_at = now(),
          issued_at = coalesce(issued_at, now()),
          effective_discount_percent = pricing.effective, approval_basis = pricing.basis
      where id = p_quotation_id
      returning status into next_status;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
      values (actor, 'quotation.approved', 'quotation', p_quotation_id::text,
        case when pricing.complimentary then quotation_row.complimentary_reason end, facts);
    else
      update academy_v2.quotations
      set approval_status = 'rejected', approved_by = null, approved_at = null
      where id = p_quotation_id;
      next_status := quotation_row.status;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
      values (actor, 'quotation.rejected', 'quotation', p_quotation_id::text, btrim(p_reason), facts);
    end if;
  elsif p_action = 'accept' then
    if quotation_row.status <> 'sent' then raise exception 'Only a sent quotation can be accepted' using errcode = '23514'; end if;
    update academy_v2.quotations set status = 'accepted' where id = p_quotation_id;
    update academy_v2.inquiries set status = 'won' where id = quotation_row.inquiry_id;
    next_status := 'accepted';
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'quotation.accepted', 'quotation', p_quotation_id::text, '{}'::jsonb);
  elsif p_action = 'decline' then
    -- The customer said no. The lead ends with the same reason.
    if quotation_row.status <> 'sent' then raise exception 'Only a sent quotation can be recorded as declined' using errcode = '23514'; end if;
    perform academy_v2_private.close_inquiry_lost(quotation_row.inquiry_id, p_reason);
    next_status := 'declined';
  else
    raise exception 'Unsupported quotation action' using errcode = '22023';
  end if;
  return next_status;
end;
$function$
;

-- 4. A lost RFQ or RFP, or a no bid, closes its lead with the reason of the request.
create or replace function academy_v2_private.transition_bid_request(p_request_id uuid, p_action text, p_version integer, p_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.bid_requests%rowtype;
  inquiry_status text;
  allowed_from text[];
  next_status text;
  clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  case p_action
    when 'request_approval' then allowed_from := array['drafting']; next_status := 'pending_approval';
    when 'approve' then allowed_from := array['pending_approval']; next_status := 'approved';
    when 'return' then allowed_from := array['pending_approval', 'approved']; next_status := 'drafting';
    when 'reopen' then allowed_from := array['pending_approval', 'approved']; next_status := 'drafting';
    when 'submit' then allowed_from := array['approved']; next_status := 'submitted';
    when 'won' then allowed_from := array['submitted']; next_status := 'won';
    when 'lost' then allowed_from := array['submitted']; next_status := 'lost';
    when 'no_bid' then allowed_from := array['received', 'drafting', 'approved']; next_status := 'no_bid';
    else raise exception 'Unsupported request action' using errcode = '23514';
  end case;

  request_row := academy_v2_private.lock_bid_request(p_request_id, p_version, p_action in ('approve', 'return'));
  if not request_row.status = any(allowed_from) then
    raise exception 'This request is not ready for that step' using errcode = '23514';
  end if;
  if p_action = 'request_approval' and request_row.response_amount is null then
    raise exception 'Enter the response amount first' using errcode = '23514';
  end if;
  if p_action in ('return', 'lost', 'no_bid') and (clean_reason is null or char_length(clean_reason) not between 5 and 1000) then
    raise exception 'Give a reason of 5 to 1000 characters' using errcode = '23514';
  end if;

  select i.status into inquiry_status from academy_v2.inquiries i where i.id = request_row.inquiry_id for update;
  if p_action in ('lost', 'no_bid') and inquiry_status = 'won' then
    raise exception 'The customer accepted a quotation for this inquiry. Record the request as won' using errcode = '23514';
  end if;

  update academy_v2.bid_requests
  set status = next_status,
      decided_by = case when p_action = 'approve' then actor when next_status in ('drafting', 'pending_approval') then null else decided_by end,
      decided_at = case when p_action = 'approve' then now() when next_status in ('drafting', 'pending_approval') then null else decided_at end,
      return_reason = case when p_action = 'return' then clean_reason when p_action in ('request_approval', 'reopen') then null else return_reason end,
      submitted_at = case when p_action = 'submit' then now() else submitted_at end,
      outcome_reason = case when p_action in ('lost', 'no_bid') then clean_reason else outcome_reason end,
      version = version + 1
  where id = p_request_id;

  -- Keep the pipeline in step: a won request is ready to quote, a closed one leaves the pipeline.
  if p_action = 'won' then
    update academy_v2.inquiries set status = 'qualified' where id = request_row.inquiry_id and status = 'new';
  elsif p_action in ('lost', 'no_bid') then
    update academy_v2.inquiries set status = 'lost', closed_reason = clean_reason where id = request_row.inquiry_id and status <> 'lost';
  end if;

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'bid_request.' || p_action, 'bid_request', p_request_id::text, clean_reason,
    jsonb_build_object('from_status', request_row.status, 'to_status', next_status, 'response_amount', request_row.response_amount));
  return next_status;
end;
$function$
;

-- 5. A sent quotation past its validity date reads as expired in the list and in the search.
-- The record keeps the status sent, so a late yes of the customer is still recorded.
create or replace function academy_v2.quotation_list(p_search text, p_status text, p_sort text, p_dir text, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- Read once: the list and the counts both use it, and the access rule runs once per record.
  with base as materialized (select q.id, q.quotation_number, q.customer_id, q.owner_id, q.status, case when q.status = 'sent' and q.valid_until < academy_v2_private.manila_today() then 'expired' else q.status end as shown_status, q.approval_status, coalesce(q.effective_discount_percent, q.discount_percent) as discount_percent from academy_v2.quotations q),
  matching as (
    select q.id, q.quotation_number,
      case p_sort when 'customer' then (select nullif(lower(c.name), '') from academy_v2.customers c where c.id = q.customer_id)
        when 'owner' then (select nullif(lower(p.full_name), '') from academy_v2.profiles p where p.id = q.owner_id and p.is_active)
        when 'approval' then q.approval_status when 'status' then q.shown_status end as skey,
      case p_sort when 'discount' then q.discount_percent when 'customer' then null when 'owner' then null when 'approval' then null when 'status' then null else q.quotation_number end as nkey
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
$function$
;

create or replace function academy_v2.global_search(p_q text, p_limit integer DEFAULT 6)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  typed text := btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g'));
  pattern text;
  prefix text;
  num bigint;
  cap integer := greatest(1, least(coalesce(p_limit, 6), 20));
  answer json;
begin
  if char_length(typed) < 2 and typed !~ '^\d$' then return '[]'::json; end if;
  typed := left(typed, 80);
  pattern := '%' || replace(replace(replace(typed, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- "SES-00012", "ses 12" and "12" all name record number 12. A prefix limits the search to its kind.
  if typed ~* '^(INQ|Q|ORD|SES|P|MKT|CMP|RFQ|RFP)[ -]?0*\d{1,12}$' then
    prefix := upper(substring(typed from '^[A-Za-z]+'));
    num := substring(typed from '\d+$')::bigint;
  elsif typed ~ '^\d{1,12}$' then
    num := typed::bigint;
  end if;

  select coalesce(json_agg(row_to_json(hit) order by hit.place, hit.exact desc, hit.recent desc), '[]'::json) into answer
  from (
    (select 1 as place, 'customer' as kind, c.id, c.name as title, concat_ws(' · ', 'SAP ' || c.sap_customer_number, c.email_domain) as detail, c.status, null::bigint as number, null::text as subkind,
        (lower(c.name) = lower(typed) or c.sap_customer_number = typed) as exact, c.updated_at as recent
      from academy_v2.customers c
      where prefix is null and (c.name ilike pattern or c.sap_customer_number ilike pattern or c.email_domain ilike pattern
        or exists (select 1 from academy_v2.contacts k where k.customer_id = c.id and k.is_active and k.full_name ilike pattern))
      order by exact desc, recent desc limit cap)
    union all
    (select 2, 'session', s.id, t.title, to_char(s.starts_at at time zone 'Asia/Manila', 'DD Mon YYYY'), s.status, s.session_number, null, coalesce(s.session_number = num, false), s.starts_at
      from academy_v2.sessions s join academy_v2.courses t on t.id = s.course_id
      where (num is not null and coalesce(prefix, 'SES') = 'SES' and s.session_number = num)
        or (prefix is null and num is null and (t.title ilike pattern or t.code ilike pattern) and s.starts_at >= now() - interval '1 day' and s.status <> 'cancelled')
      order by 9 desc, case when s.starts_at >= now() then s.starts_at end asc nulls last limit cap)
    union all
    (select 3, 'lead', i.id, c.name, left(i.requirement_summary, 120), i.status, i.inquiry_number, null, coalesce(i.inquiry_number = num, false), i.updated_at
      from academy_v2.inquiries i join academy_v2.customers c on c.id = i.customer_id
      where (num is not null and coalesce(prefix, 'INQ') = 'INQ' and i.inquiry_number = num)
        or (prefix is null and num is null and (c.name ilike pattern or i.requirement_summary ilike pattern))
      order by 9 desc, i.updated_at desc limit cap)
    union all
    (select 4, 'quotation', q.id, c.name, null, case when q.status = 'sent' and q.valid_until < academy_v2_private.manila_today() then 'expired' else q.status end, q.quotation_number, null, coalesce(q.quotation_number = num, false), q.updated_at
      from academy_v2.quotations q join academy_v2.customers c on c.id = q.customer_id
      where (num is not null and coalesce(prefix, 'Q') = 'Q' and q.quotation_number = num) or (prefix is null and num is null and c.name ilike pattern)
      order by 9 desc, q.updated_at desc limit cap)
    union all
    (select 5, 'order', o.id, c.name, 'Start ' || to_char(o.requested_start_date, 'DD Mon YYYY'), o.status, o.order_number, null, coalesce(o.order_number = num, false), o.updated_at
      from academy_v2.orders o join academy_v2.customers c on c.id = o.customer_id
      where (num is not null and coalesce(prefix, 'ORD') = 'ORD' and o.order_number = num) or (prefix is null and num is null and c.name ilike pattern)
      order by 9 desc, o.updated_at desc limit cap)
    union all
    (select 6, 'participant', p.session_id, p.full_name, format('SES-%s', lpad(p.session_number::text, 5, '0')), p.status, p.participant_number, null, coalesce(p.participant_number = num, false), p.updated_at
      from academy_v2_private.search_participants(pattern, num, cap) p
      where coalesce(prefix, 'P') = 'P')
    union all
    (select 7, 'bid', b.id, c.name, coalesce(b.customer_reference, left(b.scope, 120)), b.status, b.request_number, b.kind, coalesce(b.request_number = num, false), b.updated_at
      from academy_v2.bid_requests b join academy_v2.inquiries i on i.id = b.inquiry_id join academy_v2.customers c on c.id = i.customer_id
      where (num is not null and coalesce(prefix, upper(b.kind)) = upper(b.kind) and b.request_number = num)
        or (prefix is null and num is null and (c.name ilike pattern or b.customer_reference ilike pattern or b.scope ilike pattern))
      order by 9 desc, b.updated_at desc limit cap)
    union all
    (select 8, 'campaign', m.id, m.name, m.code, m.status, m.campaign_number, null, coalesce(m.campaign_number = num, false), m.updated_at
      from academy_v2.campaigns m
      where (num is not null and coalesce(prefix, 'CMP') = 'CMP' and m.campaign_number = num) or (prefix is null and num is null and (m.name ilike pattern or m.code ilike pattern))
      order by 9 desc, m.updated_at desc limit cap)
    union all
    (select 9, 'marketing_request', r.id, r.title, 'Needed ' || to_char(r.needed_by, 'DD Mon YYYY'), r.status, r.request_number, null, coalesce(r.request_number = num, false), r.updated_at
      from academy_v2.marketing_requests r
      where (num is not null and coalesce(prefix, 'MKT') = 'MKT' and r.request_number = num) or (prefix is null and num is null and r.title ilike pattern)
      order by 9 desc, r.updated_at desc limit cap)
  ) hit;
  return answer;
end;
$function$
;

-- 6. Sales corrects companies and contacts. The Sales Supervisor and the Administrator archive them (L10).
-- 7. One customer record stands for TÜV Rheinland itself (W6).
alter table academy_v2.customers add column if not exists is_own_company boolean not null default false;
create unique index if not exists customers_own_company_key on academy_v2.customers (is_own_company) where is_own_company;

create or replace function academy_v2_private.guard_customer_archive()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  open_leads integer;
  open_orders integer;
begin
  if (select auth.uid()) is null then return new; end if;
  -- current_user is the person's own role here, and the owner of the function inside a portal function.
  if new.is_own_company and (tg_op = 'INSERT' or not old.is_own_company) and current_user in ('authenticated', 'anon') then
    raise exception 'The portal marks its own company itself' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' or new.status = old.status then return new; end if;
  if not academy_v2_private.can_manage_sales(null::uuid) then
    raise exception 'A Sales Supervisor or an Administrator archives and restores a company' using errcode = '23514';
  end if;
  if new.status = 'archived' then
    if new.is_own_company then
      raise exception 'Internal training uses this company. It stays active' using errcode = '23514';
    end if;
    select count(*) into open_leads from academy_v2.inquiries i where i.customer_id = new.id and i.status not in ('won', 'lost');
    select count(*) into open_orders from academy_v2.orders o where o.customer_id = new.id and o.status not in ('completed', 'cancelled');
    if open_leads > 0 or open_orders > 0 then
      raise exception 'This company still has % open leads and % open orders. Close them first', open_leads, open_orders using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function academy_v2_private.guard_customer_archive() from public, anon, authenticated;
drop trigger if exists customers_guard_archive on academy_v2.customers;
create trigger customers_guard_archive before insert or update on academy_v2.customers
  for each row execute function academy_v2_private.guard_customer_archive();

create or replace function academy_v2_private.guard_contact_archive()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if (select auth.uid()) is not null and new.is_active <> old.is_active and not academy_v2_private.can_manage_sales(null::uuid) then
    raise exception 'A Sales Supervisor or an Administrator archives and restores a contact' using errcode = '23514';
  end if;
  return new;
end;
$function$;
revoke all on function academy_v2_private.guard_contact_archive() from public, anon, authenticated;
drop trigger if exists contacts_guard_archive on academy_v2.contacts;
create trigger contacts_guard_archive before update of is_active on academy_v2.contacts
  for each row execute function academy_v2_private.guard_contact_archive();

-- The record of TÜV Rheinland: the marked one, else the company of that name, else a new one.
create or replace function academy_v2_private.own_company(p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  company_id uuid;
begin
  select c.id into company_id from academy_v2.customers c where c.is_own_company;
  if company_id is not null then return company_id; end if;
  -- One at a time: two first registrations at once end on the same record.
  perform pg_advisory_xact_lock(hashtext('academy_v2.own_company'));
  select c.id into company_id from academy_v2.customers c where c.is_own_company;
  if company_id is not null then return company_id; end if;
  if exists (select 1 from academy_v2.customers c where lower(btrim(c.name)) = lower('TÜV Rheinland') and c.status = 'archived') then
    raise exception 'The company TÜV Rheinland is archived. A Sales Supervisor or an Administrator restores it first' using errcode = '23514';
  end if;
  update academy_v2.customers c set is_own_company = true
  where lower(btrim(c.name)) = lower('TÜV Rheinland')
  returning c.id into company_id;
  if company_id is null then
    insert into academy_v2.customers(name, created_by, is_own_company) values ('TÜV Rheinland', p_actor, true) returning id into company_id;
  end if;
  return company_id;
end;
$function$;
revoke all on function academy_v2_private.own_company(uuid) from public, anon, authenticated;

create or replace function academy_v2.customer_directory(p_search text, p_stage text, p_industry text, p_missing_sap boolean, p_sort text, p_dir text, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with ordered as (select distinct r.customer_id from academy_v2.orders r),
  base as (
    select c.id, c.name, c.email_domain, c.industry, c.sap_customer_number, c.is_own_company,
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
$function$
;

create or replace function academy_v2.commercial_list(p_part text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case p_part
    when 'customers' then (select coalesce(json_agg(row_to_json(x) order by x.name, x.id), '[]'::json) from (
      select id, name, email_domain, industry, address, sap_customer_number, status, is_own_company from academy_v2.customers) x)
    when 'inquiries' then (select coalesce(json_agg(row_to_json(x) order by x.created_at desc, x.id), '[]'::json) from (
      select id, inquiry_number, customer_id, contact_id, course_id, owner_id, channel, status, requirement_summary, participant_estimate, next_action, follow_up_on, created_at, closed_reason from academy_v2.inquiries) x)
    when 'quotations' then (select coalesce(json_agg(row_to_json(x) order by x.created_at desc, x.id), '[]'::json) from (
      select id, quotation_number, inquiry_id, customer_id, contact_id, owner_id, status, discount_percent, approval_status, approved_by, approved_at, issued_at, valid_until, created_at, effective_discount_percent, approval_basis, complimentary_reason, closed_reason from academy_v2.quotations) x)
    when 'quotationLines' then (select coalesce(json_agg(row_to_json(x) order by x.id), '[]'::json) from (
      select id, quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id, list_price from academy_v2.quotation_lines) x)
    when 'orders' then (select coalesce(json_agg(row_to_json(x) order by x.created_at desc, x.id), '[]'::json) from (
      select id, order_number, quotation_id, inquiry_id, customer_id, contact_id, sales_owner_id, operations_owner_id, operations_target_id, status, requested_start_date, delivery_notes, operations_note, handoff_sent_at, reviewed_at, created_at from academy_v2.orders) x)
    when 'orderLines' then (select coalesce(json_agg(row_to_json(x) order by x.id), '[]'::json) from (
      select id, order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id from academy_v2.order_lines) x)
  end;
$function$
;

-- 8. A person on an internal session without a customer belongs to TÜV Rheinland.
create or replace function academy_v2_private.register_participant_v2(p_session_id uuid, p_customer_id uuid, p_order_line_id uuid, p_full_name text, p_email text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_employee_reference text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  session_row academy_v2.sessions%rowtype;
  reservation_row academy_v2.session_reservations%rowtype;
  customer_id uuid;
  occupied integer;
  initial_status text;
  participant_id uuid;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if session_row.status not in ('scheduled', 'open') then raise exception 'Registration is closed for this session' using errcode = '23514'; end if;
  if char_length(btrim(coalesce(p_full_name, ''))) < 2 then raise exception 'Participant name is required' using errcode = '23514'; end if;

  if p_order_line_id is not null then
    select * into reservation_row
    from academy_v2.session_reservations
    where session_id = p_session_id and order_line_id = p_order_line_id and status <> 'released'
    for update;
    if reservation_row.id is null then
      raise exception 'Choose a valid commercial seat reservation for this session' using errcode = '23514';
    end if;
    select o.customer_id into customer_id
    from academy_v2.order_lines l join academy_v2.orders o on o.id = l.order_id
    where l.id = p_order_line_id;
    select count(*)::integer into occupied
    from academy_v2.participants
    where session_id = p_session_id and order_line_id = p_order_line_id
      and status in ('registered', 'confirmed');
    initial_status := case when occupied < reservation_row.confirmed_seats then 'registered' else 'waitlisted' end;
  else
    customer_id := p_customer_id;
    if customer_id is null and session_row.offering_type = 'internal' then
      customer_id := academy_v2_private.own_company(actor);
    end if;
    if customer_id is null or not exists (select 1 from academy_v2.customers where id = customer_id and status = 'active') then
      raise exception 'Choose an active customer for an unreserved public registration' using errcode = '23514';
    end if;
    occupied := academy_v2_private.session_confirmed_seats(p_session_id);
    initial_status := case when occupied < session_row.capacity then 'registered' else 'waitlisted' end;
  end if;

  insert into academy_v2.participants(
    session_id, customer_id, order_line_id, full_name, email, phone, employee_reference, status, created_by
  ) values (
    p_session_id, customer_id, p_order_line_id, btrim(p_full_name),
    nullif(lower(btrim(coalesce(p_email, ''))), ''), nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(btrim(coalesce(p_employee_reference, '')), ''), initial_status, actor
  ) returning id into participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'participant.' || initial_status, 'participant', participant_id::text,
    jsonb_build_object('session_id', p_session_id, 'order_line_id', p_order_line_id));
  return participant_id;
end;
$function$
;

-- 9. Marketing reads the order totals of a campaign (M6): committed orders with their value per
-- currency, for Marketing, Manager, Auditor and Administrator. No customer, no order number.
create or replace function academy_v2_private.campaign_orders()
returns table(order_id uuid, inquiry_id uuid, currency text, value numeric)
language sql
stable security definer
set search_path to ''
as $function$
  select o.id, o.inquiry_id, l.currency, sum(l.participant_count * l.unit_price)
  from academy_v2.orders o left join academy_v2.order_lines l on l.order_id = o.id
  where o.status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')
    and ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])))
  group by o.id, o.inquiry_id, l.currency;
$function$;
revoke all on function academy_v2_private.campaign_orders() from public, anon;
grant execute on function academy_v2_private.campaign_orders() to authenticated;

create or replace function academy_v2.campaign_list(p_search text, p_status text, p_channel text, p_owner uuid, p_when text, p_today date, p_sort text, p_dir text, p_limit integer, p_offset integer, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with visible as (
    select c.*, case when c.starts_on is null and c.ends_on is null then null when c.ends_on < p_today then 'ended' when c.starts_on > p_today then 'upcoming' else 'running' end as timing
    from academy_v2.campaigns c
  ),
  prim as (select t.inquiry_id, t.campaign_id from academy_v2.lead_campaign_touches t join visible v on v.id = t.campaign_id where t.touch_type = 'primary'),
  order_values as materialized (select v.order_id, v.inquiry_id, v.currency, v.value from academy_v2_private.campaign_orders() v),
  committed as (select distinct v.order_id as id, v.inquiry_id from order_values v),
  lead_side as (
    select p.campaign_id, count(*) as leads, count(*) filter (where i.status in ('qualified', 'quoted', 'won')) as qualified,
      count(*) filter (where exists (select 1 from committed c where c.inquiry_id = i.id)) as converted
    from academy_v2.inquiries i left join prim p on p.inquiry_id = i.id group by p.campaign_id
  ),
  quote_side as (select p.campaign_id, count(*) as quotations from academy_v2.quotations q left join prim p on p.inquiry_id = q.inquiry_id where q.status <> 'draft' group by p.campaign_id),
  order_side as (select p.campaign_id, count(*) as orders from committed c left join prim p on p.inquiry_id = c.inquiry_id group by p.campaign_id),
  value_side as (
    select x.campaign_id, jsonb_object_agg(x.currency, x.value) as booking
    from (select p.campaign_id, v.currency, sum(v.value) as value
          from order_values v left join prim p on p.inquiry_id = v.inquiry_id where v.currency is not null group by p.campaign_id, v.currency) x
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
$function$
;

-- 10. Operations corrects the name, email or phone of a participant with a reason (D10). The certificate
-- prints the name, so a new name replaces an issued certificate: the old number is revoked and a new one issued.
create or replace function academy_v2_private.correct_participant(p_participant_id uuid, p_changes jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  actor uuid := (select auth.uid());
  person academy_v2.participants%rowtype;
  course_percent integer;
  clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  new_name text;
  new_email text;
  new_phone text;
  facts jsonb := '{}'::jsonb;
  old_number text;
  new_number text;
  outcome text := 'none';
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  select * into person from academy_v2.participants where id = p_participant_id for update;
  if person.id is null then raise exception 'Participant not found' using errcode = 'P0002'; end if;
  if person.status in ('cancelled', 'transferred') then
    raise exception 'This registration is closed. Correct the active registration of the person' using errcode = '23514';
  end if;
  if clean_reason is null or char_length(clean_reason) not between 5 and 500 then
    raise exception 'Give a reason of 5 to 500 characters' using errcode = '23514';
  end if;

  -- A field that is not sent stays as it is, so the change of a colleague is not reverted.
  new_name := case when p_changes ? 'full_name' then btrim(coalesce(p_changes ->> 'full_name', '')) else person.full_name end;
  new_email := case when p_changes ? 'email' then nullif(lower(btrim(coalesce(p_changes ->> 'email', ''))), '') else person.email end;
  new_phone := case when p_changes ? 'phone' then nullif(btrim(coalesce(p_changes ->> 'phone', '')), '') else person.phone end;
  if char_length(new_name) not between 2 and 160 then raise exception 'The name needs 2 to 160 characters' using errcode = '23514'; end if;
  if new_email is not null and (char_length(new_email) > 254 or new_email !~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then
    raise exception 'Enter a complete email address' using errcode = '23514';
  end if;
  if new_phone is not null and char_length(new_phone) not between 5 and 40 then
    raise exception 'The phone number needs 5 to 40 characters' using errcode = '23514';
  end if;
  if new_name is distinct from person.full_name then facts := facts || jsonb_build_object('full_name_before', person.full_name, 'full_name_after', new_name); end if;
  if new_email is distinct from person.email then facts := facts || jsonb_build_object('email', 'changed'); end if;
  if new_phone is distinct from person.phone then facts := facts || jsonb_build_object('phone', 'changed'); end if;
  if facts = '{}'::jsonb then raise exception 'Nothing is different. Change the name, the email or the phone' using errcode = '23514'; end if;
  if new_email is distinct from person.email and exists (
    select 1 from academy_v2.participants p where p.session_id = person.session_id and p.id <> person.id
      and lower(p.email) = new_email and p.status not in ('cancelled', 'transferred')) then
    raise exception 'Another person on this session has this email address' using errcode = '23505';
  end if;

  update academy_v2.participants set full_name = new_name, email = new_email, phone = new_phone where id = person.id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'participant.corrected', 'participant', person.id::text, clean_reason, facts || jsonb_build_object('session_id', person.session_id));

  if facts ? 'full_name_after' and person.certificate_status = 'issued' then
    select c.minimum_attendance_percent into course_percent
    from academy_v2.sessions s join academy_v2.courses c on c.id = s.course_id where s.id = person.session_id;
    -- An outcome that was corrected downwards later gets no new certificate.
    if not exists (select 1 from academy_v2.participant_certificate_decisions d where d.participant_id = person.id)
      and (person.assessment_status not in ('not_required', 'passed') or person.attendance_status in ('absent', 'pending')
        or (person.required_minutes is not null and coalesce(person.attended_minutes, 0) * 100 < person.required_minutes * coalesce(course_percent, 100))
        or (person.required_minutes is null and person.attendance_status <> 'present')) then
      raise exception 'The recorded result no longer meets the course rule, so no new certificate is issued. An Administrator revokes the certificate first' using errcode = '23514';
    end if;
    old_number := person.certificate_number;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'participant.certificate_revoked', 'participant', person.id::text, clean_reason,
      jsonb_build_object('certificate_number', old_number, 'by', 'name corrected'));
    update academy_v2.participants set certificate_status = 'eligible', certificate_number = null,
      certificate_issued_at = null, certificate_issued_by = null where id = person.id;
    if exists (select 1 from academy_v2.session_certificate_signoffs s where s.session_id = person.session_id and s.signed_at is not null) then
      new_number := academy_v2_private.issue_certificate(person.id);
      outcome := 'reissued';
    else
      outcome := 'waiting_for_signoff';
    end if;
    update academy_v2.participants set certificate_note = 'Replaces ' || old_number || '. The name was corrected.' where id = person.id;
  end if;
  return jsonb_build_object('certificate', outcome, 'old_number', old_number, 'new_number', new_number);
end;
$function$;
create or replace function academy_v2.correct_participant(p_participant_id uuid, p_changes jsonb, p_reason text)
returns jsonb language sql set search_path to ''
as $function$ select academy_v2_private.correct_participant(p_participant_id, p_changes, p_reason); $function$;
revoke all on function academy_v2_private.correct_participant(uuid, jsonb, text) from public, anon;
revoke all on function academy_v2.correct_participant(uuid, jsonb, text) from public, anon;
grant execute on function academy_v2_private.correct_participant(uuid, jsonb, text) to authenticated;
grant execute on function academy_v2.correct_participant(uuid, jsonb, text) to authenticated;
