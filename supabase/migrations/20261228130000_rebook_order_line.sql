-- An order line that lost its seats in a cancelled public session takes seats on another one.
-- Additive only: one private function and its wrapper. No row changes when this file is applied.
-- Price, order and the released reservation of the cancelled session stay as they are.

create or replace function academy_v2_private.rebook_order_line(p_order_line_id uuid, p_session_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  wanted_order uuid;
  order_row academy_v2.orders%rowtype;
  line_row academy_v2.order_lines%rowtype;
  old_session academy_v2.sessions%rowtype;
  new_session academy_v2.sessions%rowtype;
  held academy_v2.session_reservations%rowtype;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  -- The order first, as in transition_order, so two people do not book the same line twice.
  select order_id into wanted_order from academy_v2.order_lines where id = p_order_line_id;
  select * into order_row from academy_v2.orders where id = wanted_order for update;
  if order_row.id is null then raise exception 'Order line not found' using errcode = 'P0002'; end if;
  select * into line_row from academy_v2.order_lines where id = p_order_line_id for update;
  if order_row.status not in ('with_operations', 'fulfillment') then
    raise exception 'Operations books seats after the handoff is accepted and before the order is closed' using errcode = '23514';
  end if;
  select * into old_session from academy_v2.sessions where id = line_row.session_id;
  if line_row.delivery_intent <> 'existing_session' or old_session.status is distinct from 'cancelled'
    or exists (select 1 from academy_v2.session_reservations r where r.order_line_id = line_row.id and r.status <> 'released') then
    raise exception 'This line did not lose its seats in a cancelled session, or it has new seats already' using errcode = '23514';
  end if;
  select * into new_session from academy_v2.sessions where id = p_session_id;
  if new_session.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if new_session.starts_at <= now() then
    raise exception 'This session has started. Choose a later one' using errcode = '23514';
  end if;
  if exists (select 1 from academy_v2.order_lines l where l.order_id = line_row.order_id and l.id <> line_row.id
    and l.course_id = line_row.course_id and l.learning_type = line_row.learning_type and l.session_id = p_session_id) then
    raise exception 'Another line of this order holds seats on this session already. Choose another session' using errcode = '23514';
  end if;

  -- The check on order_lines refuses a session that is not public, published, open, or of another course or modality.
  update academy_v2.order_lines set session_id = p_session_id where id = line_row.id;
  perform academy_v2_private.allocate_session_reservation(p_session_id, line_row.id, line_row.participant_count);
  select * into held from academy_v2.session_reservations where session_id = p_session_id and order_line_id = line_row.id;

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'order.line_rebooked', 'order', order_row.id::text, jsonb_build_object(
    'order_line_id', line_row.id, 'session_before', old_session.id, 'session_after', p_session_id,
    'confirmed_seats', held.confirmed_seats, 'waitlisted_seats', held.waitlisted_seats));
  perform academy_v2_private.notify(array[order_row.sales_owner_id], 'training_change',
    'ORD-' || lpad(order_row.order_number::text, 5, '0') || ' has seats on another session',
    'SES-' || lpad(new_session.session_number::text, 5, '0') || '. Starts ' || to_char(new_session.starts_at at time zone 'Asia/Manila', 'DD Mon YYYY') || '. ' || held.confirmed_seats || ' confirmed, ' || held.waitlisted_seats || ' waiting',
    '/sales/orders/' || order_row.id, 'order-rebooked:' || line_row.id, 'sales');
  return held.status;
end;
$$;

create or replace function academy_v2.rebook_order_line(p_order_line_id uuid, p_session_id uuid)
returns text
language sql
security invoker
set search_path = ''
as $$ select academy_v2_private.rebook_order_line(p_order_line_id, p_session_id) $$;

revoke all on function academy_v2_private.rebook_order_line(uuid, uuid) from public, anon;
revoke all on function academy_v2.rebook_order_line(uuid, uuid) from public, anon;
grant execute on function academy_v2_private.rebook_order_line(uuid, uuid) to authenticated;
grant execute on function academy_v2.rebook_order_line(uuid, uuid) to authenticated;
