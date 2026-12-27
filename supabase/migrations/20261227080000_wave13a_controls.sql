-- Wave 13A. Additive only: new columns, new functions, replaced function bodies. No row is deleted.
-- 1. Administrator governance (W13-004, W13-018)
-- 2. Effective discount approval and price history (W13-002, W13-017)
-- 3. Session cancellation releases participants and opens follow-ups (W13-003)

-- ---------------------------------------------------------------------------------------------
-- 1. Administrator governance
-- ---------------------------------------------------------------------------------------------
create function academy_v2_private.guard_profile_access()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  other_administrators integer;
begin
  if tg_op = 'UPDATE' then
    if actor is not null and actor = old.id
      and (old.role is distinct from new.role or old.is_active is distinct from new.is_active) then
      raise exception 'You cannot change your own role or switch your own account off. Ask another Administrator.' using errcode = '42501';
    end if;
    if not (old.role = 'administrator' and old.is_active and (new.role <> 'administrator' or not new.is_active)) then
      return new;
    end if;
  elsif not (old.role = 'administrator' and old.is_active) then
    return old;
  end if;

  -- One change at a time, so two Administrators cannot remove each other in the same moment.
  perform pg_advisory_xact_lock(hashtext('academy_v2.last_administrator'));
  select count(*)::integer into other_administrators
  from academy_v2.profiles p
  where p.role = 'administrator' and p.is_active and p.id <> old.id;
  if other_administrators = 0 then
    raise exception 'The portal needs one active Administrator. Appoint a second Administrator first.' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.guard_profile_access() from public, anon, authenticated;
create trigger profiles_guard_access before update of role, is_active or delete on academy_v2.profiles
for each row execute function academy_v2_private.guard_profile_access();

-- ---------------------------------------------------------------------------------------------
-- 2. Effective discount
-- ---------------------------------------------------------------------------------------------
alter table academy_v2.quotation_lines
  add column list_price numeric(14,2) check (list_price is null or list_price >= 0),
  add column list_price_id uuid references academy_v2.course_prices(id) on delete restrict;
comment on column academy_v2.quotation_lines.list_price is 'Approved list price of the course, modality and currency when the quotation was priced. Null: no approved price existed.';
create index quotation_lines_list_price_id_idx on academy_v2.quotation_lines(list_price_id);

alter table academy_v2.quotations
  add column complimentary_reason text check (complimentary_reason is null or char_length(btrim(complimentary_reason)) between 10 and 500),
  add column effective_discount_percent numeric(7,2),
  add column approval_basis text check (approval_basis is null or approval_basis in ('within_limit', 'discount_above_limit', 'no_list_price', 'complimentary'));
comment on column academy_v2.quotations.effective_discount_percent is 'Largest line discount: net selling price against the approved list price. Set by the database.';

-- Sales writes the reason on a draft. Row rules stay as they are.
grant update (complimentary_reason) on academy_v2.quotations to authenticated;

-- The price facts of a quotation for a given quotation-level discount.
create function academy_v2_private.quotation_pricing(p_quotation_id uuid, p_discount numeric,
  out effective numeric, out missing_reference boolean, out complimentary boolean, out basis text)
language sql stable security definer set search_path = ''
as $$
  with priced as (
    select l.list_price,
      round(l.unit_price * (1 - coalesce(p_discount, 0) / 100), 2) as net
    from academy_v2.quotation_lines l
    where l.quotation_id = p_quotation_id
  ), facts as (
    select
      greatest(coalesce(max(case when list_price is null then null when list_price = 0 then 0 else round((1 - net / list_price) * 100, 2) end), 0), 0) as effective,
      -- Decided on the exact amounts: one cent under 90% of the list price is already above the limit.
      coalesce(bool_or(list_price > 0 and net < list_price * 0.9), false) as above_limit,
      coalesce(bool_or(list_price is null), false) as missing_reference,
      coalesce(bool_or(net = 0 and coalesce(list_price, 1) > 0), false) as complimentary
    from priced
  )
  select effective, missing_reference, complimentary,
    case when complimentary then 'complimentary'
         when above_limit then 'discount_above_limit'
         when missing_reference then 'no_list_price'
         else 'within_limit' end
  from facts;
$$;
revoke all on function academy_v2_private.quotation_pricing(uuid, numeric) from public, anon, authenticated;

-- Each draft line carries the approved list price of that moment.
create function academy_v2_private.stamp_quotation_line_price()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  quotation_status text;
  price_row record;
begin
  select q.status into quotation_status from academy_v2.quotations q where q.id = new.quotation_id;
  if quotation_status = 'draft' then
    select p.id, p.amount into price_row
    from academy_v2.course_prices p
    where p.course_id = new.course_id and p.learning_type = new.learning_type and p.currency = new.currency and p.is_active;
    new.list_price := price_row.amount;
    new.list_price_id := price_row.id;
  elsif tg_op = 'UPDATE' then
    -- An issued quotation keeps the reference it was priced against.
    new.list_price := old.list_price;
    new.list_price_id := old.list_price_id;
  end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.stamp_quotation_line_price() from public, anon, authenticated;
create trigger quotation_lines_stamp_price before insert or update on academy_v2.quotation_lines
for each row execute function academy_v2_private.stamp_quotation_line_price();

-- Price history and approval state follow every change of a draft line.
create function academy_v2_private.follow_quotation_line_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  target_quotation uuid := case when tg_op = 'DELETE' then old.quotation_id else new.quotation_id end;
  quotation_row academy_v2.quotations%rowtype;
  pricing record;
begin
  if tg_op = 'UPDATE'
    and old.unit_price = new.unit_price and old.participant_count = new.participant_count
    and old.course_id = new.course_id and old.learning_type = new.learning_type and old.currency = new.currency
    and old.list_price is not distinct from new.list_price then
    return null;
  end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()),
    case tg_op when 'INSERT' then 'quotation.line_added' when 'UPDATE' then 'quotation.line_changed' else 'quotation.line_removed' end,
    'quotation', target_quotation::text,
    jsonb_strip_nulls(jsonb_build_object(
      'line_id', case when tg_op = 'DELETE' then old.id else new.id end,
      'course_id', case when tg_op = 'DELETE' then old.course_id else new.course_id end,
      'unit_price_before', case when tg_op <> 'INSERT' then old.unit_price end,
      'unit_price_after', case when tg_op <> 'DELETE' then new.unit_price end,
      'participants_before', case when tg_op <> 'INSERT' then old.participant_count end,
      'participants_after', case when tg_op <> 'DELETE' then new.participant_count end,
      'list_price', case when tg_op = 'DELETE' then old.list_price else new.list_price end)));

  select * into quotation_row from academy_v2.quotations q where q.id = target_quotation;
  if quotation_row.status = 'draft' then
    select * into pricing from academy_v2_private.quotation_pricing(target_quotation, quotation_row.discount_percent);
    update academy_v2.quotations
    set effective_discount_percent = pricing.effective,
        approval_basis = pricing.basis,
        approval_status = case when pricing.basis = 'within_limit' then 'not_required' else 'pending' end,
        approved_by = null, approved_at = null
    where id = target_quotation;
  end if;
  return null;
end;
$$;
revoke all on function academy_v2_private.follow_quotation_line_change() from public, anon, authenticated;
create trigger quotation_lines_follow_change after insert or update or delete on academy_v2.quotation_lines
for each row execute function academy_v2_private.follow_quotation_line_change();

-- A change of the quotation discount or of the complimentary reason sets the approval state again.
create or replace function academy_v2_private.reset_quote_approval()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  pricing record;
begin
  if old.status <> 'draft' then
    raise exception 'Only a draft quotation can be repriced' using errcode = '23514';
  end if;
  select * into pricing from academy_v2_private.quotation_pricing(new.id, new.discount_percent);
  new.effective_discount_percent := pricing.effective;
  new.approval_basis := pricing.basis;
  new.approval_status := case when pricing.basis = 'within_limit' then 'not_required' else 'pending' end;
  new.approved_by := null;
  new.approved_at := null;
  if old.discount_percent is distinct from new.discount_percent then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values ((select auth.uid()), 'quotation.discount_changed', 'quotation', new.id::text,
      jsonb_build_object('discount_before', old.discount_percent, 'discount_after', new.discount_percent,
        'effective_discount', pricing.effective, 'approval_basis', pricing.basis));
  end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.reset_quote_approval() from public, anon, authenticated;
drop trigger quotations_reset_approval on academy_v2.quotations;
create trigger quotations_reset_approval before update of discount_percent, complimentary_reason on academy_v2.quotations
for each row when (old.discount_percent is distinct from new.discount_percent or old.complimentary_reason is distinct from new.complimentary_reason)
execute function academy_v2_private.reset_quote_approval();

create or replace function academy_v2_private.transition_quotation(p_quotation_id uuid, p_action text, p_reason text default null)
returns text language plpgsql security definer set search_path = ''
as $$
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

  if p_action in ('submit', 'accept') and not academy_v2_private.can_manage_sales(quotation_row.owner_id) then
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
  else
    raise exception 'Unsupported quotation action' using errcode = '22023';
  end if;
  return next_status;
end;
$$;

-- No order from a quotation whose price cut never had its approval.
create function academy_v2_private.guard_order_from_quotation()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  quotation_row academy_v2.quotations%rowtype;
  pricing record;
begin
  select * into quotation_row from academy_v2.quotations q where q.id = new.quotation_id;
  if quotation_row.id is null or quotation_row.approval_status = 'approved' then return new; end if;
  -- Lines priced before this rule existed carry no reference and are left as they were issued.
  if not exists (select 1 from academy_v2.quotation_lines l where l.quotation_id = new.quotation_id and l.list_price is not null) then
    return new;
  end if;
  select * into pricing from academy_v2_private.quotation_pricing(new.quotation_id, quotation_row.discount_percent);
  if pricing.basis = 'discount_above_limit' or pricing.complimentary then
    raise exception 'This quotation sells below the approved price by more than 10%% and has no Manager approval' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.guard_order_from_quotation() from public, anon, authenticated;
create trigger orders_guard_quotation_approval before insert on academy_v2.orders
for each row execute function academy_v2_private.guard_order_from_quotation();

-- ---------------------------------------------------------------------------------------------
-- 3. Session cancellation
-- ---------------------------------------------------------------------------------------------
alter table academy_v2.participants
  add column release_reason text check (release_reason is null or release_reason in ('session_cancelled')),
  add column status_before_release text,
  add column followup_status text check (followup_status is null or followup_status in ('open', 'rebooked', 'customer_declined', 'not_required')),
  add column followup_note text check (followup_note is null or char_length(followup_note) <= 500),
  add column followup_by uuid references academy_v2.profiles(id) on delete restrict,
  add column followup_at timestamptz;
comment on column academy_v2.participants.followup_status is 'Set when a session is cancelled under a participant. Open until Operations records what happened with the person.';
create index participants_followup_open_idx on academy_v2.participants(session_id) where followup_status = 'open';
create index participants_followup_by_idx on academy_v2.participants(followup_by);

create function academy_v2_private.release_cancelled_session(p_session_id uuid, p_actor uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  released integer;
  reservations jsonb;
begin
  with moved as (
    update academy_v2.participants p
    set status_before_release = p.status,
        status = 'cancelled',
        release_reason = 'session_cancelled',
        followup_status = 'open'
    where p.session_id = p_session_id and p.status in ('registered', 'confirmed', 'waitlisted')
    returning p.id
  )
  select count(*)::integer into released from moved;

  select coalesce(jsonb_agg(jsonb_build_object('order_line_id', r.order_line_id, 'requested', r.requested_seats,
    'confirmed', r.confirmed_seats, 'waitlisted', r.waitlisted_seats)), '[]'::jsonb) into reservations
  from academy_v2.session_reservations r
  where r.session_id = p_session_id and r.status <> 'released';
  update academy_v2.session_reservations
  set status = 'released', confirmed_seats = 0, waitlisted_seats = 0, released_at = now()
  where session_id = p_session_id and status <> 'released';

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (p_actor, 'session.participants_released', 'session', p_session_id::text,
    jsonb_build_object('participants_released', released, 'reservations_before', reservations));
  return released;
end;
$$;
revoke all on function academy_v2_private.release_cancelled_session(uuid, uuid) from public, anon, authenticated;

create function academy_v2_private.follow_session_cancellation()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform academy_v2_private.release_cancelled_session(new.id, (select auth.uid()));
  return null;
end;
$$;
revoke all on function academy_v2_private.follow_session_cancellation() from public, anon, authenticated;
create trigger sessions_release_on_cancel after update of status on academy_v2.sessions
for each row when (old.status <> 'cancelled' and new.status = 'cancelled')
execute function academy_v2_private.follow_session_cancellation();

create function academy_v2_private.resolve_participant_followup(p_participant_id uuid, p_outcome text, p_note text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  participant_row academy_v2.participants%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if p_outcome not in ('rebooked', 'customer_declined', 'not_required') then
    raise exception 'Unknown follow-up outcome' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'A note on the follow-up is required' using errcode = '23514';
  end if;
  select * into participant_row from academy_v2.participants where id = p_participant_id for update;
  if participant_row.id is null then raise exception 'Participant not found' using errcode = 'P0002'; end if;
  if participant_row.followup_status is distinct from 'open' then
    raise exception 'This participant has no open follow-up' using errcode = '23514';
  end if;
  update academy_v2.participants
  set followup_status = p_outcome, followup_note = btrim(p_note), followup_by = actor, followup_at = now()
  where id = p_participant_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'participant.followup_' || p_outcome, 'participant', p_participant_id::text, btrim(p_note),
    jsonb_build_object('session_id', participant_row.session_id));
  return p_outcome;
end;
$$;
revoke all on function academy_v2_private.resolve_participant_followup(uuid, text, text) from public, anon, authenticated;
create function academy_v2.resolve_participant_followup(p_participant_id uuid, p_outcome text, p_note text)
returns text language sql security invoker set search_path = ''
as $$ select academy_v2_private.resolve_participant_followup(p_participant_id, p_outcome, p_note); $$;
revoke all on function academy_v2.resolve_participant_followup(uuid, text, text) from public, anon;
grant execute on function academy_v2.resolve_participant_followup(uuid, text, text) to authenticated;
grant execute on function academy_v2_private.resolve_participant_followup(uuid, text, text) to authenticated;

-- People released by a cancelled session, with the customer, order and Sales owner
-- who must hear about it. Operations and management see all. A Sales user sees the
-- people on their own orders. The Sales Supervisor sees the team.
create or replace function academy_v2_private.cancellation_followups()
returns table (
  participant_id uuid, participant_number bigint, full_name text, status_before_release text,
  followup_status text, followup_note text, followup_at timestamptz,
  session_id uuid, session_number bigint, course_name text, starts_at timestamptz, cancellation_reason text, released_at timestamptz,
  customer_id uuid, customer_name text, order_id uuid, order_number bigint, sales_owner_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.participant_number, p.full_name, p.status_before_release,
         p.followup_status, p.followup_note, p.followup_at,
         s.id, s.session_number, c.title, s.starts_at, s.cancellation_reason, p.updated_at,
         p.customer_id, cu.name, o.id, o.order_number, o.sales_owner_id
  from academy_v2.participants p
  join academy_v2.sessions s on s.id = p.session_id
  join academy_v2.courses c on c.id = s.course_id
  left join academy_v2.customers cu on cu.id = p.customer_id
  left join academy_v2.order_lines ol on ol.id = p.order_line_id
  left join academy_v2.orders o on o.id = ol.order_id
  where p.release_reason = 'session_cancelled'
    and (
      academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[])
      or (academy_v2_private.has_role(array['sales']::text[])
          and (academy_v2_private.is_sales_supervisor() or o.sales_owner_id = (select auth.uid())))
    )
$$;

create or replace function academy_v2.cancellation_followups()
returns table (
  participant_id uuid, participant_number bigint, full_name text, status_before_release text,
  followup_status text, followup_note text, followup_at timestamptz,
  session_id uuid, session_number bigint, course_name text, starts_at timestamptz, cancellation_reason text, released_at timestamptz,
  customer_id uuid, customer_name text, order_id uuid, order_number bigint, sales_owner_id uuid
)
language sql
stable
security invoker
set search_path = ''
as $$ select * from academy_v2_private.cancellation_followups() $$;

revoke all on function academy_v2_private.cancellation_followups() from public, anon, authenticated;
revoke all on function academy_v2.cancellation_followups() from public, anon;
grant execute on function academy_v2.cancellation_followups() to authenticated;
grant execute on function academy_v2_private.cancellation_followups() to authenticated;
