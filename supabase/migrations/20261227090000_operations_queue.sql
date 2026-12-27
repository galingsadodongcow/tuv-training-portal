-- Wave 13B, W13-013: shared Operations queue.
--
-- Before: Sales had to name one Operations person, and only that person (or the Administrator)
-- accepted or returned the handoff. One absence blocked the order.
-- Now: the named person is optional. Every Operations person sees and decides every pending handoff.
-- Taking a handoff addressed to a colleague needs a stated reason. An accepted order moves to a
-- colleague with a reason. Each change of responsibility is an audit event. The row lock and the
-- status check keep a second acceptance out.
--
-- Additive: two function bodies are replaced, one function is new. No row changes.

CREATE OR REPLACE FUNCTION academy_v2_private.transition_order(p_order_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  order_row academy_v2.orders%rowtype;
  actor uuid := (select auth.uid());
  actor_is_operations boolean;
  next_status text;
  affected_session uuid;
  promoted_participant uuid;
  taken_over boolean := false;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into order_row from academy_v2.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  actor_is_operations := academy_v2_private.has_role(array['administrator', 'operations']::text[]);

  if p_action = 'send' then
    if not academy_v2_private.can_manage_sales(order_row.sales_owner_id) then raise exception 'Order access denied' using errcode = '42501'; end if;
    if order_row.status not in ('draft', 'returned') then raise exception 'Only a draft or returned order can be sent' using errcode = '23514'; end if;
    if order_row.contact_id is null or order_row.requested_start_date is null
      or char_length(btrim(coalesce(order_row.delivery_notes, ''))) < 10 then
      raise exception 'Customer contact, requested date and delivery notes are required' using errcode = '23514';
    end if;
    -- A named person is optional. Without one the order waits in the shared Operations queue.
    if order_row.operations_target_id is not null and not exists (
      select 1 from academy_v2.profiles p
      where p.id = order_row.operations_target_id and p.is_active and p.role in ('administrator', 'operations')
    ) then
      update academy_v2.orders set operations_target_id = null where id = p_order_id;
      order_row.operations_target_id := null;
    end if;
    if not exists (select 1 from academy_v2.order_lines l where l.order_id = p_order_id) then
      raise exception 'At least one order line is required' using errcode = '23514';
    end if;
    if exists (
      select 1 from academy_v2.order_lines l
      where l.order_id = p_order_id
        and l.delivery_intent = 'existing_session'
        and not exists (
          select 1 from academy_v2.session_reservations r
          where r.order_line_id = l.id and r.session_id = l.session_id and r.status <> 'released'
        )
    ) then
      raise exception 'Every existing-session line must have an active seat reservation' using errcode = '23514';
    end if;
    update academy_v2.orders
    set status = 'pending_operations', handoff_sent_at = now(), reviewed_at = null,
        operations_owner_id = null, operations_note = null
    where id = p_order_id;
    next_status := 'pending_operations';
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'order.sent_to_operations', 'order', p_order_id::text,
      jsonb_build_object('operations_target_id', order_row.operations_target_id));
  elsif p_action = 'accept' then
    if not actor_is_operations then raise exception 'Operations access required' using errcode = '42501'; end if;
    if order_row.status <> 'pending_operations' then raise exception 'This order is not pending Operations review' using errcode = '23514'; end if;
    taken_over := order_row.operations_target_id is not null and order_row.operations_target_id <> actor;
    if taken_over and char_length(btrim(coalesce(p_reason, ''))) < 5 then
      raise exception 'This handoff is addressed to a colleague. State why you take it over' using errcode = '23514';
    end if;
    update academy_v2.orders
    set status = 'with_operations', operations_owner_id = actor, operations_note = null, reviewed_at = now()
    where id = p_order_id;
    next_status := 'with_operations';
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, case when taken_over then 'order.handoff_taken_over' else 'order.handoff_accepted' end, 'order', p_order_id::text,
      case when taken_over then btrim(p_reason) end,
      jsonb_build_object('target_id', order_row.operations_target_id, 'accepted_by', actor,
        'from_shared_queue', order_row.operations_target_id is null));
  elsif p_action = 'return' then
    if not actor_is_operations then raise exception 'Operations access required' using errcode = '42501'; end if;
    if order_row.status <> 'pending_operations' then raise exception 'This order is not pending Operations review' using errcode = '23514'; end if;
    if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'A correction reason is required' using errcode = '23514'; end if;
    update academy_v2.orders
    set status = 'returned', operations_owner_id = null, operations_note = btrim(p_reason), reviewed_at = now()
    where id = p_order_id;
    next_status := 'returned';
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'order.handoff_returned', 'order', p_order_id::text, btrim(p_reason),
      jsonb_build_object('target_id', order_row.operations_target_id));
  elsif p_action in ('start', 'complete') then
    if not actor_is_operations then raise exception 'Operations access required' using errcode = '42501'; end if;
    if p_action = 'start' and order_row.status = 'with_operations' then
      next_status := 'fulfillment';
      update academy_v2.orders set status = next_status where id = p_order_id;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'order.fulfillment_started', 'order', p_order_id::text, '{}'::jsonb);
    elsif p_action = 'complete' and order_row.status = 'fulfillment' then
      next_status := 'completed';
      update academy_v2.orders set status = next_status where id = p_order_id;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'order.completed', 'order', p_order_id::text, '{}'::jsonb);
    else
      raise exception 'The requested order transition is invalid' using errcode = '23514';
    end if;
  elsif p_action = 'cancel' then
    if not (
      academy_v2_private.can_manage_sales(order_row.sales_owner_id)
      or actor_is_operations
    ) then raise exception 'Order cancellation access denied' using errcode = '42501'; end if;
    if order_row.status in ('completed', 'cancelled') then raise exception 'This order can no longer be cancelled' using errcode = '23514'; end if;
    if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'A cancellation reason is required' using errcode = '23514'; end if;
    update academy_v2.orders set status = 'cancelled', operations_note = btrim(p_reason) where id = p_order_id;
    for affected_session in
      select distinct r.session_id
      from academy_v2.session_reservations r
      join academy_v2.order_lines l on l.id = r.order_line_id
      where l.order_id = p_order_id and r.status <> 'released'
    loop
      update academy_v2.participants p
      set status = 'cancelled'
      from academy_v2.order_lines l
      where p.order_line_id = l.id
        and l.order_id = p_order_id
        and p.session_id = affected_session
        and p.status in ('registered', 'confirmed', 'waitlisted');
      update academy_v2.session_reservations r
      set confirmed_seats = 0, waitlisted_seats = 0, status = 'released', released_at = now()
      from academy_v2.order_lines l
      where r.order_line_id = l.id and l.order_id = p_order_id and r.session_id = affected_session;
      perform academy_v2_private.rebalance_session_reservations(affected_session);
      loop
        promoted_participant := academy_v2_private.promote_waitlist(affected_session, actor);
        exit when promoted_participant is null;
      end loop;
    end loop;
    next_status := 'cancelled';
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'order.cancelled', 'order', p_order_id::text, btrim(p_reason),
      jsonb_build_object('reservations_released', true));
  else
    raise exception 'Unsupported order action' using errcode = '22023';
  end if;
  return next_status;
end;
$function$;

CREATE OR REPLACE FUNCTION academy_v2_private.prepare_order_v2(p_order_id uuid, p_requested_start_date date, p_delivery_notes text, p_operations_target_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  order_row academy_v2.orders%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into order_row from academy_v2.orders where id = p_order_id for update;
  if not found or not academy_v2_private.can_manage_sales(order_row.sales_owner_id) then
    raise exception 'Order not found or access denied' using errcode = '42501';
  end if;
  if order_row.status not in ('draft', 'returned') then
    raise exception 'This order can no longer be prepared by Sales' using errcode = '23514';
  end if;
  if p_requested_start_date is null or p_requested_start_date < current_date then
    raise exception 'Requested start date must be today or later' using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p_delivery_notes, ''))) < 10 then
    raise exception 'Delivery notes must contain at least 10 characters' using errcode = '23514';
  end if;
  -- No named person: the order goes to the shared Operations queue.
  if p_operations_target_id is not null and not exists (
    select 1 from academy_v2.profiles p
    where p.id = p_operations_target_id and p.is_active and p.role in ('administrator', 'operations')
  ) then
    raise exception 'Choose an active Operations owner for the handoff' using errcode = '23514';
  end if;
  update academy_v2.orders
  set requested_start_date = p_requested_start_date,
      delivery_notes = btrim(p_delivery_notes),
      operations_target_id = p_operations_target_id
  where id = p_order_id;
end;
$function$;

-- Who holds an order for Operations.
--   pending handoff: sets or clears the named person (null = shared queue). Sales owner, Sales Supervisor, Operations.
--   accepted order:  moves the order to another active Operations person. Operations only.
create function academy_v2_private.set_order_operations_owner(p_order_id uuid, p_owner_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_row academy_v2.orders%rowtype;
  actor uuid := (select auth.uid());
  actor_is_operations boolean;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into order_row from academy_v2.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  actor_is_operations := academy_v2_private.has_role(array['administrator', 'operations']::text[]);
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'State the reason for the change of responsibility' using errcode = '23514';
  end if;
  if p_owner_id is not null and not exists (
    select 1 from academy_v2.profiles p
    where p.id = p_owner_id and p.is_active and p.role in ('administrator', 'operations')
  ) then
    raise exception 'Choose an active Operations person' using errcode = '23514';
  end if;

  if order_row.status = 'pending_operations' then
    if not (actor_is_operations or academy_v2_private.can_manage_sales(order_row.sales_owner_id)) then
      raise exception 'Order access denied' using errcode = '42501';
    end if;
    if order_row.operations_target_id is not distinct from p_owner_id then
      raise exception 'The handoff is already addressed that way' using errcode = '23514';
    end if;
    update academy_v2.orders set operations_target_id = p_owner_id where id = p_order_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'order.handoff_readdressed', 'order', p_order_id::text, btrim(p_reason),
      jsonb_build_object('before', order_row.operations_target_id, 'after', p_owner_id));
  elsif order_row.status in ('with_operations', 'fulfillment') then
    if not actor_is_operations then raise exception 'Operations access required' using errcode = '42501'; end if;
    if p_owner_id is null then raise exception 'An accepted order needs a named Operations person' using errcode = '23514'; end if;
    if order_row.operations_owner_id is not distinct from p_owner_id then
      raise exception 'That person already holds this order' using errcode = '23514';
    end if;
    update academy_v2.orders set operations_owner_id = p_owner_id where id = p_order_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'order.operations_owner_changed', 'order', p_order_id::text, btrim(p_reason),
      jsonb_build_object('before', order_row.operations_owner_id, 'after', p_owner_id));
  else
    raise exception 'Responsibility changes only while an order is with Operations' using errcode = '23514';
  end if;
  return order_row.status;
end;
$$;

create function academy_v2.set_order_operations_owner(p_order_id uuid, p_owner_id uuid, p_reason text)
returns text
language sql
security invoker
set search_path = ''
as $$ select academy_v2_private.set_order_operations_owner(p_order_id, p_owner_id, p_reason) $$;

revoke all on function academy_v2_private.set_order_operations_owner(uuid, uuid, text) from public, anon, authenticated;
revoke all on function academy_v2.set_order_operations_owner(uuid, uuid, text) from public, anon;
grant execute on function academy_v2.set_order_operations_owner(uuid, uuid, text) to authenticated;
grant execute on function academy_v2_private.set_order_operations_owner(uuid, uuid, text) to authenticated;

-- Operations follows an order it returned to Sales, until Sales sends it again.
-- Before, a returned order left the Operations view. Drafts that were never sent stay with Sales.
drop policy orders_scoped_read on academy_v2.orders;
create policy orders_scoped_read on academy_v2.orders for select to authenticated using (
  (select academy_v2_private.can_manage_sales(orders.sales_owner_id))
  or (select academy_v2_private.has_role(array['manager', 'auditor']::text[]))
  or (
    (status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')
      or (status = 'returned' and handoff_sent_at is not null))
    and (select academy_v2_private.has_role(array['operations']::text[]))
  )
);
