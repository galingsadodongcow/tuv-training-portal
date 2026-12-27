-- Wave 13B (W13-010). Final PnL sign-off needs completed delivery and a revenue figure
-- that is compared with the order value of the session. Additive: new columns, replaced
-- function bodies. No row is changed. SAP remains the financial system of record.

alter table academy_v2.session_pnl
  add column revenue_basis text check (revenue_basis is null or revenue_basis in ('forecast', 'actual')),
  add column costs_basis text check (costs_basis is null or costs_basis in ('forecast', 'actual')),
  add column order_value numeric(14,2) check (order_value is null or order_value >= 0),
  add column revenue_difference_reason text
    check (revenue_difference_reason is null or char_length(btrim(revenue_difference_reason)) between 5 and 1000);
comment on column academy_v2.session_pnl.revenue_basis is 'forecast: confirmed before the session was completed. actual: confirmed after delivery. Only actual figures go to sign-off.';
comment on column academy_v2.session_pnl.order_value is 'Order value of the session when Sales confirmed revenue: confirmed seats and private order lines at their net price.';

-- Order value of a session in PHP. Cancelled orders do not count.
create function academy_v2_private.session_order_value(p_session_id uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select sum(r.confirmed_seats * l.unit_price)
    from academy_v2.session_reservations r
    join academy_v2.order_lines l on l.id = r.order_line_id
    join academy_v2.orders o on o.id = l.order_id
    where r.session_id = p_session_id and r.status <> 'released'
      and l.currency = 'PHP' and o.status <> 'cancelled'
  ), 0) + coalesce((
    select l.participant_count * l.unit_price
    from academy_v2.sessions s
    join academy_v2.order_lines l on l.id = s.order_line_id
    join academy_v2.orders o on o.id = l.order_id
    where s.id = p_session_id and l.currency = 'PHP' and o.status <> 'cancelled'
      and not exists (
        select 1 from academy_v2.session_reservations r
        where r.session_id = s.id and r.order_line_id = s.order_line_id and r.status <> 'released')
  ), 0);
$$;
revoke all on function academy_v2_private.session_order_value(uuid) from public, anon, authenticated;

-- The same figure for the people who read the PnL.
create function academy_v2_private.read_session_order_value(p_session_id uuid)
returns numeric language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (
    academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[])
    or academy_v2_private.is_sales_supervisor()) then
    raise exception 'PnL access required' using errcode = '42501';
  end if;
  return academy_v2_private.session_order_value(p_session_id);
end;
$$;
create function academy_v2.session_order_value(p_session_id uuid)
returns numeric language sql stable security invoker set search_path = ''
as $$ select academy_v2_private.read_session_order_value(p_session_id); $$;
revoke all on function academy_v2_private.read_session_order_value(uuid) from public, anon;
revoke all on function academy_v2.session_order_value(uuid) from public, anon;
grant execute on function academy_v2_private.read_session_order_value(uuid) to authenticated;
grant execute on function academy_v2.session_order_value(uuid) to authenticated;

-- Revenue. The third argument is new and optional, so the earlier call still works.
drop function academy_v2.confirm_session_revenue(uuid, numeric);
drop function academy_v2_private.confirm_session_revenue(uuid, numeric);
create function academy_v2_private.confirm_session_revenue(p_session_id uuid, p_revenue numeric, p_reason text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  next_status text;
  delivered boolean;
  eligible numeric;
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if actor is null or not (academy_v2_private.is_sales_supervisor()
    or academy_v2_private.has_role(array['administrator']::text[])) then
    raise exception 'Sales Supervisor access required' using errcode = '42501';
  end if;
  if p_revenue is null or p_revenue < 0 then
    raise exception 'Enter a revenue of zero or more' using errcode = '23514';
  end if;
  perform academy_v2_private.lock_editable_pnl(p_session_id);
  select s.status = 'completed' into delivered from academy_v2.sessions s where s.id = p_session_id;
  eligible := academy_v2_private.session_order_value(p_session_id);
  if delivered and p_revenue <> eligible and char_length(coalesce(reason, '')) < 5 then
    raise exception 'The revenue differs from the order value of this session (PHP %). State the reason for the difference', to_char(eligible, 'FM999,999,999,990.00') using errcode = '23514';
  end if;
  update academy_v2.session_pnl
  set revenue = p_revenue, revenue_confirmed_by = actor, revenue_confirmed_at = now(),
      revenue_basis = case when delivered then 'actual' else 'forecast' end,
      order_value = eligible,
      revenue_difference_reason = case when p_revenue <> eligible then reason end,
      status = case when delivered and costs_confirmed_at is not null and costs_basis = 'actual' then 'pending_approval'
                    when status = 'pending_approval' then 'draft' else status end,
      version = version + 1
  where session_id = p_session_id
  returning status into next_status;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'pnl.revenue_confirmed', 'session_pnl', p_session_id::text,
    case when p_revenue <> eligible then reason end,
    jsonb_build_object('status', next_status, 'basis', case when delivered then 'actual' else 'forecast' end,
      'revenue', p_revenue, 'order_value', eligible, 'difference', p_revenue - eligible));
  return next_status;
end;
$$;

create or replace function academy_v2_private.confirm_session_costs(
  p_session_id uuid, p_trainer numeric, p_venue numeric, p_materials numeric, p_other numeric
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  next_status text;
  delivered boolean;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if num_nonnulls(p_trainer, p_venue, p_materials, p_other) < 4
    or least(p_trainer, p_venue, p_materials, p_other) < 0 then
    raise exception 'Enter every cost as zero or more' using errcode = '23514';
  end if;
  perform academy_v2_private.lock_editable_pnl(p_session_id);
  select s.status = 'completed' into delivered from academy_v2.sessions s where s.id = p_session_id;
  update academy_v2.session_pnl
  set trainer_cost = p_trainer, venue_cost = p_venue, materials_cost = p_materials, other_cost = p_other,
      costs_confirmed_by = actor, costs_confirmed_at = now(),
      costs_basis = case when delivered then 'actual' else 'forecast' end,
      status = case when delivered and revenue_confirmed_at is not null and revenue_basis = 'actual' then 'pending_approval'
                    when status = 'pending_approval' then 'draft' else status end,
      version = version + 1
  where session_id = p_session_id
  returning status into next_status;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'pnl.costs_confirmed', 'session_pnl', p_session_id::text,
    jsonb_build_object('status', next_status, 'basis', case when delivered then 'actual' else 'forecast' end,
      'total_cost', p_trainer + p_venue + p_materials + p_other));
  return next_status;
end;
$$;

create or replace function academy_v2_private.decide_session_pnl(
  p_session_id uuid, p_decision text, p_version integer, p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  pnl academy_v2.session_pnl%rowtype;
  session_status text;
  eligible numeric;
begin
  if actor is null or not academy_v2_private.has_role(array['manager']::text[]) then
    raise exception 'Manager access required' using errcode = '42501';
  end if;
  select * into pnl from academy_v2.session_pnl where session_id = p_session_id for update;
  if not found then
    raise exception 'PnL not found' using errcode = 'P0002';
  end if;
  if pnl.version is distinct from p_version then
    raise exception 'The figures changed after you opened this page. Review them again' using errcode = '23514';
  end if;

  if p_decision = 'sign' then
    if pnl.status <> 'pending_approval' then
      raise exception 'Sales and Operations must confirm the figures first' using errcode = '23514';
    end if;
    select s.status into session_status from academy_v2.sessions s where s.id = p_session_id;
    if session_status <> 'completed' then
      raise exception 'Final sign-off opens after the session is completed' using errcode = '23514';
    end if;
    if pnl.revenue_basis is distinct from 'actual' or pnl.costs_basis is distinct from 'actual' then
      raise exception 'These figures were confirmed before delivery. Sales and Operations confirm the actual figures first' using errcode = '23514';
    end if;
    eligible := academy_v2_private.session_order_value(p_session_id);
    if eligible is distinct from pnl.order_value then
      raise exception 'The order value of this session changed after Sales confirmed revenue. Return the PnL so Sales confirms again' using errcode = '23514';
    end if;
    if pnl.revenue <> eligible and pnl.revenue_difference_reason is null then
      raise exception 'The revenue differs from the order value and has no stated reason. Return the PnL' using errcode = '23514';
    end if;
    if actor in (pnl.revenue_confirmed_by, pnl.costs_confirmed_by) then
      raise exception 'You confirmed these figures. Another manager must sign' using errcode = '23514';
    end if;
    update academy_v2.session_pnl
    set status = 'signed', signed_by = actor, signed_at = now(), return_reason = null, version = version + 1
    where session_id = p_session_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'pnl.signed', 'session_pnl', p_session_id::text, pnl.revenue_difference_reason,
      jsonb_build_object('revenue', pnl.revenue, 'order_value', eligible, 'difference', pnl.revenue - eligible,
        'total_cost', pnl.trainer_cost + pnl.venue_cost + pnl.materials_cost + pnl.other_cost,
        'revenue_confirmed_by', pnl.revenue_confirmed_by, 'costs_confirmed_by', pnl.costs_confirmed_by));
    return 'signed';
  elsif p_decision = 'return' then
    if pnl.status not in ('pending_approval', 'signed') then
      raise exception 'Only a submitted or signed PnL can be returned' using errcode = '23514';
    end if;
    if char_length(btrim(coalesce(p_reason, ''))) < 5 then
      raise exception 'Explain what needs to change' using errcode = '23514';
    end if;
    update academy_v2.session_pnl
    set status = 'returned', return_reason = btrim(p_reason), signed_by = null, signed_at = null,
        revenue_confirmed_by = null, revenue_confirmed_at = null, revenue_basis = null,
        costs_confirmed_by = null, costs_confirmed_at = null, costs_basis = null, version = version + 1
    where session_id = p_session_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'pnl.returned', 'session_pnl', p_session_id::text, btrim(p_reason),
      jsonb_build_object('from_status', pnl.status));
    return 'returned';
  end if;
  raise exception 'Unsupported PnL decision' using errcode = '23514';
end;
$$;

revoke all on function academy_v2_private.confirm_session_revenue(uuid, numeric, text) from public, anon;
grant execute on function academy_v2_private.confirm_session_revenue(uuid, numeric, text) to authenticated;
create function academy_v2.confirm_session_revenue(p_session_id uuid, p_revenue numeric, p_reason text default null)
returns text language sql security invoker set search_path = ''
as $$ select academy_v2_private.confirm_session_revenue(p_session_id, p_revenue, p_reason); $$;
revoke all on function academy_v2.confirm_session_revenue(uuid, numeric, text) from public, anon;
grant execute on function academy_v2.confirm_session_revenue(uuid, numeric, text) to authenticated;
