-- RFQ and RFP tracking. A request belongs to one inquiry, which supplies its customer
-- and Sales owner. A Manager approves the response before Sales submits it.

create table academy_v2.bid_requests (
  id uuid primary key default gen_random_uuid(),
  request_number bigint generated always as identity unique,
  inquiry_id uuid not null unique references academy_v2.inquiries(id) on delete restrict,
  kind text not null check (kind in ('rfq', 'rfp')),
  customer_reference text check (customer_reference is null or char_length(btrim(customer_reference)) between 2 and 100),
  scope text not null check (char_length(btrim(scope)) between 5 and 2000),
  due_on date not null,
  currency text not null default 'PHP' check (currency = 'PHP'),
  response_amount numeric(14,2) check (response_amount > 0),
  document_url text check (document_url is null or (document_url ~ '^https://[^[:space:]]+$' and char_length(document_url) <= 1000)),
  status text not null default 'received' check (status in
    ('received', 'drafting', 'pending_approval', 'approved', 'submitted', 'won', 'lost', 'no_bid')),
  decided_by uuid references academy_v2.profiles(id) on delete restrict,
  decided_at timestamptz,
  return_reason text,
  submitted_at timestamptz,
  outcome_reason text,
  -- Increases on every change so nobody decides on figures they have not seen.
  version integer not null default 1,
  created_by uuid not null references academy_v2.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((decided_by is null) = (decided_at is null)),
  check (status not in ('pending_approval', 'approved', 'submitted', 'won', 'lost') or response_amount is not null),
  check (status not in ('approved', 'submitted', 'won', 'lost') or decided_at is not null),
  check (status not in ('submitted', 'won', 'lost') or submitted_at is not null),
  check (status not in ('lost', 'no_bid') or outcome_reason is not null)
);

create index bid_requests_status_due_idx on academy_v2.bid_requests(status, due_on);
create index bid_requests_decided_by_idx on academy_v2.bid_requests(decided_by);
create index bid_requests_created_by_idx on academy_v2.bid_requests(created_by);
create trigger bid_requests_set_updated_at before update on academy_v2.bid_requests
for each row execute function academy_v2_private.set_updated_at();

alter table academy_v2.bid_requests enable row level security;
alter table academy_v2.bid_requests force row level security;
revoke all on table academy_v2.bid_requests from public, anon, authenticated;
grant select on table academy_v2.bid_requests to authenticated;

create policy bid_requests_scoped_read on academy_v2.bid_requests
for select to authenticated
using (exists (
  select 1 from academy_v2.inquiries i
  where i.id = inquiry_id
    and (
      (select academy_v2_private.can_manage_sales(i.owner_id))
      or (select academy_v2_private.has_role(array['manager', 'auditor']::text[]))
    )
));

create function academy_v2_private.create_bid_request(
  p_inquiry_id uuid, p_kind text, p_scope text, p_due_on date, p_customer_reference text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  inquiry_row academy_v2.inquiries%rowtype;
  request_id uuid;
begin
  select * into inquiry_row from academy_v2.inquiries where id = p_inquiry_id for update;
  if actor is null or not found or not academy_v2_private.can_manage_sales(inquiry_row.owner_id) then
    raise exception 'Inquiry not found or access denied' using errcode = '42501';
  end if;
  if inquiry_row.owner_id is null then
    raise exception 'Assign a Sales owner to this inquiry first' using errcode = '23514';
  end if;
  if inquiry_row.status in ('won', 'lost') then
    raise exception 'This inquiry is closed' using errcode = '23514';
  end if;
  if exists (select 1 from academy_v2.bid_requests b where b.inquiry_id = p_inquiry_id) then
    raise exception 'This inquiry already has a request' using errcode = '23514';
  end if;
  insert into academy_v2.bid_requests(inquiry_id, kind, scope, due_on, customer_reference, created_by)
  values (p_inquiry_id, p_kind, btrim(p_scope), p_due_on, nullif(btrim(p_customer_reference), ''), actor)
  returning id into request_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'bid_request.created', 'bid_request', request_id::text,
    jsonb_build_object('inquiry_id', p_inquiry_id, 'kind', p_kind, 'due_on', p_due_on));
  return request_id;
end;
$$;

-- Locks the request, then checks Sales scope and the version the caller opened.
create function academy_v2_private.lock_bid_request(p_request_id uuid, p_version integer, p_manager boolean)
returns academy_v2.bid_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_row academy_v2.bid_requests%rowtype;
  request_owner uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into request_row from academy_v2.bid_requests where id = p_request_id for update;
  if p_manager then
    if not academy_v2_private.has_role(array['manager']::text[]) then
      raise exception 'Manager access required' using errcode = '42501';
    end if;
  else
    select i.owner_id into request_owner from academy_v2.inquiries i where i.id = request_row.inquiry_id;
    if not academy_v2_private.can_manage_sales(request_owner) then
      raise exception 'Request not found or access denied' using errcode = '42501';
    end if;
  end if;
  if request_row.id is null then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if request_row.version is distinct from p_version then
    raise exception 'This request changed after you opened the page. Review it again' using errcode = '23514';
  end if;
  return request_row;
end;
$$;
revoke all on function academy_v2_private.lock_bid_request(uuid, integer, boolean) from public, anon, authenticated;

create function academy_v2_private.save_bid_response(
  p_request_id uuid, p_version integer, p_scope text, p_due_on date,
  p_customer_reference text, p_response_amount numeric, p_document_url text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_row academy_v2.bid_requests%rowtype;
begin
  request_row := academy_v2_private.lock_bid_request(p_request_id, p_version, false);
  if request_row.status not in ('received', 'drafting') then
    raise exception 'Reopen this response before you change it' using errcode = '23514';
  end if;
  update academy_v2.bid_requests
  set scope = btrim(p_scope), due_on = p_due_on, customer_reference = nullif(btrim(p_customer_reference), ''),
      response_amount = p_response_amount, document_url = nullif(btrim(p_document_url), ''),
      status = 'drafting', version = version + 1
  where id = p_request_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'bid_request.response_saved', 'bid_request', p_request_id::text,
    jsonb_build_object('response_amount', p_response_amount, 'due_on', p_due_on));
end;
$$;

create function academy_v2_private.transition_bid_request(
  p_request_id uuid, p_action text, p_version integer, p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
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
    update academy_v2.inquiries set status = 'lost' where id = request_row.inquiry_id and status <> 'lost';
  end if;

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'bid_request.' || p_action, 'bid_request', p_request_id::text, clean_reason,
    jsonb_build_object('from_status', request_row.status, 'to_status', next_status, 'response_amount', request_row.response_amount));
  return next_status;
end;
$$;

revoke all on function academy_v2_private.create_bid_request(uuid, text, text, date, text) from public, anon;
revoke all on function academy_v2_private.save_bid_response(uuid, integer, text, date, text, numeric, text) from public, anon;
revoke all on function academy_v2_private.transition_bid_request(uuid, text, integer, text) from public, anon;
grant execute on function academy_v2_private.create_bid_request(uuid, text, text, date, text) to authenticated;
grant execute on function academy_v2_private.save_bid_response(uuid, integer, text, date, text, numeric, text) to authenticated;
grant execute on function academy_v2_private.transition_bid_request(uuid, text, integer, text) to authenticated;

create function academy_v2.create_bid_request(
  p_inquiry_id uuid, p_kind text, p_scope text, p_due_on date, p_customer_reference text default null
)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.create_bid_request(p_inquiry_id, p_kind, p_scope, p_due_on, p_customer_reference); $$;
create function academy_v2.save_bid_response(
  p_request_id uuid, p_version integer, p_scope text, p_due_on date,
  p_customer_reference text, p_response_amount numeric, p_document_url text
)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.save_bid_response(p_request_id, p_version, p_scope, p_due_on, p_customer_reference, p_response_amount, p_document_url); $$;
create function academy_v2.transition_bid_request(
  p_request_id uuid, p_action text, p_version integer, p_reason text default null
)
returns text language sql security invoker set search_path = ''
as $$ select academy_v2_private.transition_bid_request(p_request_id, p_action, p_version, p_reason); $$;
revoke all on function academy_v2.create_bid_request(uuid, text, text, date, text) from public, anon;
revoke all on function academy_v2.save_bid_response(uuid, integer, text, date, text, numeric, text) from public, anon;
revoke all on function academy_v2.transition_bid_request(uuid, text, integer, text) from public, anon;
grant execute on function academy_v2.create_bid_request(uuid, text, text, date, text) to authenticated;
grant execute on function academy_v2.save_bid_response(uuid, integer, text, date, text, numeric, text) to authenticated;
grant execute on function academy_v2.transition_bid_request(uuid, text, integer, text) to authenticated;

comment on table academy_v2.bid_requests is 'Customer RFQ and RFP requests, the priced response, and Manager approval before submission';
