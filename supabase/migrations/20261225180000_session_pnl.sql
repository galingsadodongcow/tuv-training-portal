-- Session PnL: Sales confirms revenue, Operations confirms costs, and a Manager
-- (Business Owner or Operations Manager) signs or returns the result.

create table academy_v2.session_pnl (
  session_id uuid primary key references academy_v2.sessions(id) on delete restrict,
  currency text not null default 'PHP' check (currency = 'PHP'),
  status text not null default 'draft'
    check (status in ('draft', 'pending_approval', 'returned', 'signed')),
  revenue numeric(14,2) check (revenue >= 0),
  revenue_confirmed_by uuid references academy_v2.profiles(id) on delete restrict,
  revenue_confirmed_at timestamptz,
  trainer_cost numeric(14,2) check (trainer_cost >= 0),
  venue_cost numeric(14,2) check (venue_cost >= 0),
  materials_cost numeric(14,2) check (materials_cost >= 0),
  other_cost numeric(14,2) check (other_cost >= 0),
  costs_confirmed_by uuid references academy_v2.profiles(id) on delete restrict,
  costs_confirmed_at timestamptz,
  signed_by uuid references academy_v2.profiles(id) on delete restrict,
  signed_at timestamptz,
  return_reason text check (return_reason is null or char_length(btrim(return_reason)) between 5 and 1000),
  -- Increases on every change so an approver never signs figures they have not seen.
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((revenue_confirmed_by is null) = (revenue_confirmed_at is null)),
  check ((costs_confirmed_by is null) = (costs_confirmed_at is null)),
  check (revenue_confirmed_at is null or revenue is not null),
  check (costs_confirmed_at is null
    or num_nonnulls(trainer_cost, venue_cost, materials_cost, other_cost) = 4),
  check (status not in ('pending_approval', 'signed')
    or (revenue_confirmed_at is not null and costs_confirmed_at is not null)),
  check ((status = 'signed') = (signed_by is not null and signed_at is not null)),
  check (status <> 'returned' or return_reason is not null)
);

create index session_pnl_status_idx on academy_v2.session_pnl(status);
create index session_pnl_revenue_confirmed_by_idx on academy_v2.session_pnl(revenue_confirmed_by);
create index session_pnl_costs_confirmed_by_idx on academy_v2.session_pnl(costs_confirmed_by);
create index session_pnl_signed_by_idx on academy_v2.session_pnl(signed_by);
create trigger session_pnl_set_updated_at before update on academy_v2.session_pnl
for each row execute function academy_v2_private.set_updated_at();

alter table academy_v2.session_pnl enable row level security;
alter table academy_v2.session_pnl force row level security;
revoke all on table academy_v2.session_pnl from public, anon, authenticated;
grant select on table academy_v2.session_pnl to authenticated;

-- Individual sales reps do not see costs or margin.
create policy session_pnl_scoped_read on academy_v2.session_pnl
for select to authenticated
using (
  (select academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[]))
  or (select academy_v2_private.is_sales_supervisor())
);

-- Creates the row on first use, locks it, and refuses closed records.
create function academy_v2_private.lock_editable_pnl(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_status text;
  pnl_status text;
begin
  select s.status into session_status from academy_v2.sessions s where s.id = p_session_id;
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;
  if session_status = 'cancelled' then
    raise exception 'A cancelled session has no PnL' using errcode = '23514';
  end if;
  insert into academy_v2.session_pnl(session_id) values (p_session_id) on conflict (session_id) do nothing;
  select p.status into pnl_status from academy_v2.session_pnl p where p.session_id = p_session_id for update;
  if pnl_status = 'signed' then
    raise exception 'This PnL is signed. Ask a manager to return it before you change figures' using errcode = '23514';
  end if;
end;
$$;
revoke all on function academy_v2_private.lock_editable_pnl(uuid) from public, anon, authenticated;

create function academy_v2_private.confirm_session_revenue(p_session_id uuid, p_revenue numeric)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  next_status text;
begin
  if actor is null or not (academy_v2_private.is_sales_supervisor()
    or academy_v2_private.has_role(array['administrator']::text[])) then
    raise exception 'Sales Supervisor access required' using errcode = '42501';
  end if;
  if p_revenue is null or p_revenue < 0 then
    raise exception 'Enter a revenue of zero or more' using errcode = '23514';
  end if;
  perform academy_v2_private.lock_editable_pnl(p_session_id);
  update academy_v2.session_pnl
  set revenue = p_revenue, revenue_confirmed_by = actor, revenue_confirmed_at = now(),
      status = case when costs_confirmed_at is not null then 'pending_approval' else status end,
      version = version + 1
  where session_id = p_session_id
  returning status into next_status;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'pnl.revenue_confirmed', 'session_pnl', p_session_id::text,
    jsonb_build_object('status', next_status));
  return next_status;
end;
$$;

create function academy_v2_private.confirm_session_costs(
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
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if num_nonnulls(p_trainer, p_venue, p_materials, p_other) < 4
    or least(p_trainer, p_venue, p_materials, p_other) < 0 then
    raise exception 'Enter every cost as zero or more' using errcode = '23514';
  end if;
  perform academy_v2_private.lock_editable_pnl(p_session_id);
  update academy_v2.session_pnl
  set trainer_cost = p_trainer, venue_cost = p_venue, materials_cost = p_materials, other_cost = p_other,
      costs_confirmed_by = actor, costs_confirmed_at = now(),
      status = case when revenue_confirmed_at is not null then 'pending_approval' else status end,
      version = version + 1
  where session_id = p_session_id
  returning status into next_status;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'pnl.costs_confirmed', 'session_pnl', p_session_id::text,
    jsonb_build_object('status', next_status));
  return next_status;
end;
$$;

create function academy_v2_private.decide_session_pnl(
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
    if actor in (pnl.revenue_confirmed_by, pnl.costs_confirmed_by) then
      raise exception 'You confirmed these figures. Another manager must sign' using errcode = '23514';
    end if;
    update academy_v2.session_pnl
    set status = 'signed', signed_by = actor, signed_at = now(), return_reason = null, version = version + 1
    where session_id = p_session_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'pnl.signed', 'session_pnl', p_session_id::text, '{}'::jsonb);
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
        revenue_confirmed_by = null, revenue_confirmed_at = null,
        costs_confirmed_by = null, costs_confirmed_at = null, version = version + 1
    where session_id = p_session_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
    values (actor, 'pnl.returned', 'session_pnl', p_session_id::text, btrim(p_reason),
      jsonb_build_object('from_status', pnl.status));
    return 'returned';
  end if;
  raise exception 'Unsupported PnL decision' using errcode = '23514';
end;
$$;

revoke all on function academy_v2_private.confirm_session_revenue(uuid, numeric) from public, anon;
revoke all on function academy_v2_private.confirm_session_costs(uuid, numeric, numeric, numeric, numeric) from public, anon;
revoke all on function academy_v2_private.decide_session_pnl(uuid, text, integer, text) from public, anon;
grant execute on function academy_v2_private.confirm_session_revenue(uuid, numeric) to authenticated;
grant execute on function academy_v2_private.confirm_session_costs(uuid, numeric, numeric, numeric, numeric) to authenticated;
grant execute on function academy_v2_private.decide_session_pnl(uuid, text, integer, text) to authenticated;

create function academy_v2.confirm_session_revenue(p_session_id uuid, p_revenue numeric)
returns text language sql security invoker set search_path = ''
as $$ select academy_v2_private.confirm_session_revenue(p_session_id, p_revenue); $$;
create function academy_v2.confirm_session_costs(
  p_session_id uuid, p_trainer numeric, p_venue numeric, p_materials numeric, p_other numeric
)
returns text language sql security invoker set search_path = ''
as $$ select academy_v2_private.confirm_session_costs(p_session_id, p_trainer, p_venue, p_materials, p_other); $$;
create function academy_v2.decide_session_pnl(
  p_session_id uuid, p_decision text, p_version integer, p_reason text default null
)
returns text language sql security invoker set search_path = ''
as $$ select academy_v2_private.decide_session_pnl(p_session_id, p_decision, p_version, p_reason); $$;
revoke all on function academy_v2.confirm_session_revenue(uuid, numeric) from public, anon;
revoke all on function academy_v2.confirm_session_costs(uuid, numeric, numeric, numeric, numeric) from public, anon;
revoke all on function academy_v2.decide_session_pnl(uuid, text, integer, text) from public, anon;
grant execute on function academy_v2.confirm_session_revenue(uuid, numeric) to authenticated;
grant execute on function academy_v2.confirm_session_costs(uuid, numeric, numeric, numeric, numeric) to authenticated;
grant execute on function academy_v2.decide_session_pnl(uuid, text, integer, text) to authenticated;

comment on table academy_v2.session_pnl is 'Session revenue, costs, and Manager sign-off; SAP remains the financial system of record';
