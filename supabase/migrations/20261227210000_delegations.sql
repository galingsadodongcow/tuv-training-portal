-- Wave 14B: absence and cover. A person names a colleague for a period and a scope of work.
-- Additive: one table, three functions, and one replaced function body (can_manage_sales). No existing row changes.
--
-- A cover never widens authority: the colleague must already hold the role that does this work.
--   sales       a Sales member works on the leads, quotations and orders of the absent colleague
--   operations, approvals, marketing
--               these roles already share the work. The cover says who watches it.
-- Approvals stay with the manager role. Revenue confirmation, lead assignment and team scope stay with the supervisor.
-- The reason is a fixed list without a sickness entry, so that no health detail is stored.
--
-- Rollback: restore can_manage_sales from the end of this comment, then drop the functions and the table.
--   select exists (select 1 from academy_v2.profiles p where p.id = (select auth.uid()) and p.is_active
--     and (p.role = 'administrator' or (p.role = 'sales' and (p.id = record_owner_id or p.is_sales_supervisor))));

create table academy_v2.delegations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references academy_v2.profiles(id),
  delegate_id uuid not null references academy_v2.profiles(id),
  scope text not null check (scope in ('sales', 'operations', 'approvals', 'marketing')),
  starts_on date not null,
  ends_on date not null,
  reason text not null check (reason in ('leave', 'travel', 'training', 'other')),
  created_by uuid not null references academy_v2.profiles(id),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by uuid references academy_v2.profiles(id),
  constraint delegations_two_people check (owner_id <> delegate_id),
  constraint delegations_period check (ends_on >= starts_on and ends_on - starts_on <= 92)
);
create index delegations_delegate_idx on academy_v2.delegations(delegate_id, owner_id) where ended_at is null;
create index delegations_owner_idx on academy_v2.delegations(owner_id, scope) where ended_at is null;

alter table academy_v2.delegations enable row level security;
alter table academy_v2.delegations force row level security;
revoke all on academy_v2.delegations from public, anon, authenticated;
grant select on academy_v2.delegations to authenticated;

create or replace function academy_v2_private.manila_today() returns date language sql stable set search_path to '' as $$
  select (now() at time zone 'Asia/Manila')::date;
$$;

-- Does this person do this kind of work with the role alone?
create or replace function academy_v2_private.holds_scope(p_person uuid, p_scope text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from academy_v2.profiles p where p.id = p_person and p.is_active and case p_scope
    when 'sales' then p.role = 'sales'
    when 'operations' then p.role = 'operations'
    when 'approvals' then p.role = 'manager'
    when 'marketing' then p.role = 'administrator' or (p.is_marketing and p.role <> 'auditor')
    else false end);
$$;

-- Everybody reads who covers for whom while the cover is planned or running. Ended covers: the people in it and oversight.
create policy delegations_read on academy_v2.delegations for select to authenticated using (
  (select academy_v2_private.has_role(array['administrator', 'manager', 'auditor']::text[]))
  or owner_id = (select auth.uid()) or delegate_id = (select auth.uid()) or created_by = (select auth.uid())
  or (ended_at is null and ends_on >= (select academy_v2_private.manila_today())
    and (select academy_v2_private.has_role(array['operations', 'sales']::text[])))
);

create or replace function academy_v2_private.can_manage_sales(record_owner_id uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1
    from academy_v2.profiles p
    where p.id = (select auth.uid())
      and p.is_active
      and (
        p.role = 'administrator'
        or (p.role = 'sales' and (p.id = record_owner_id or p.is_sales_supervisor
          -- Cover for an absent colleague: that colleague's own records, on the days of the cover. It does not pass on.
          or exists (
            select 1 from academy_v2.delegations d
            where d.delegate_id = p.id and d.owner_id = record_owner_id and d.scope = 'sales' and d.ended_at is null
              and (now() at time zone 'Asia/Manila')::date between d.starts_on and d.ends_on
          )))
      )
  );
$$;

create or replace function academy_v2_private.create_delegation(p_owner uuid, p_delegate uuid, p_scope text, p_starts date, p_ends date, p_reason text)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  today date := academy_v2_private.manila_today();
  new_id uuid;
begin
  if not exists (select 1 from academy_v2.profiles where id = actor and is_active and role <> 'auditor') then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  -- The person plans the own absence. For a colleague: the Administrator, and the Sales Supervisor for Sales work.
  if p_owner is distinct from actor
    and not academy_v2_private.has_role(array['administrator']::text[])
    and not (p_scope = 'sales' and academy_v2_private.is_sales_supervisor()) then
    raise exception 'Only an administrator plans the absence of a colleague' using errcode = '42501';
  end if;
  if p_scope is null or p_scope not in ('sales', 'operations', 'approvals', 'marketing') then raise exception 'Choose the kind of work' using errcode = '23514'; end if;
  if p_reason is null or p_reason not in ('leave', 'travel', 'training', 'other') then raise exception 'Choose a reason' using errcode = '23514'; end if;
  if p_owner is null or p_delegate is null or p_owner = p_delegate then raise exception 'Choose two different people' using errcode = '23514'; end if;
  if p_starts is null or p_ends is null or p_ends < p_starts then raise exception 'The last day is before the first day' using errcode = '23514'; end if;
  if p_starts < today then raise exception 'The first day is in the past' using errcode = '23514'; end if;
  if p_ends - p_starts > 92 then raise exception 'A cover lasts three months at most' using errcode = '23514'; end if;
  -- One plan at a time per absent person, so two requests at once do not both pass the check below.
  perform 1 from academy_v2.profiles where id = p_owner for update;
  if not academy_v2_private.holds_scope(p_owner, p_scope) then raise exception 'The absent person does not hold this work' using errcode = '23514'; end if;
  if not academy_v2_private.holds_scope(p_delegate, p_scope) then raise exception 'The covering person does not hold the role for this work' using errcode = '23514'; end if;
  if exists (select 1 from academy_v2.delegations d where d.owner_id = p_owner and d.scope = p_scope and d.ended_at is null
    and daterange(d.starts_on, d.ends_on, '[]') && daterange(p_starts, p_ends, '[]')) then
    raise exception 'A colleague already covers this work in that period. End that cover first.' using errcode = '23514';
  end if;
  if exists (select 1 from academy_v2.delegations d where d.owner_id = p_delegate and d.scope = p_scope and d.ended_at is null
    and daterange(d.starts_on, d.ends_on, '[]') && daterange(p_starts, p_ends, '[]')) then
    raise exception 'The covering person is absent in that period' using errcode = '23514';
  end if;
  insert into academy_v2.delegations(owner_id, delegate_id, scope, starts_on, ends_on, reason, created_by)
  values (p_owner, p_delegate, p_scope, p_starts, p_ends, p_reason, actor) returning id into new_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'delegation.created', 'delegation', new_id::text, p_reason,
    jsonb_build_object('owner_id', p_owner, 'delegate_id', p_delegate, 'scope', p_scope, 'starts_on', p_starts, 'ends_on', p_ends));
  return new_id;
end;
$$;

create or replace function academy_v2_private.end_delegation(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  item academy_v2.delegations%rowtype;
begin
  if not exists (select 1 from academy_v2.profiles where id = actor and is_active and role <> 'auditor') then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  select * into item from academy_v2.delegations where id = p_id for update;
  if item.id is null then raise exception 'Cover not found' using errcode = 'P0002'; end if;
  if actor not in (item.owner_id, item.delegate_id, item.created_by)
    and not academy_v2_private.has_role(array['administrator']::text[])
    and not (item.scope = 'sales' and academy_v2_private.is_sales_supervisor()) then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  if item.ended_at is not null or item.ends_on < academy_v2_private.manila_today() then
    raise exception 'This cover has ended already' using errcode = '23514';
  end if;
  update academy_v2.delegations set ended_at = now(), ended_by = actor where id = p_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'delegation.ended', 'delegation', p_id::text,
    jsonb_build_object('owner_id', item.owner_id, 'delegate_id', item.delegate_id, 'scope', item.scope, 'starts_on', item.starts_on, 'ends_on', item.ends_on));
end;
$$;

create or replace function academy_v2.create_delegation(p_owner uuid, p_delegate uuid, p_scope text, p_starts date, p_ends date, p_reason text)
returns uuid language sql security invoker set search_path to '' as $$ select academy_v2_private.create_delegation(p_owner, p_delegate, p_scope, p_starts, p_ends, p_reason) $$;
create or replace function academy_v2.end_delegation(p_id uuid)
returns void language sql security invoker set search_path to '' as $$ select academy_v2_private.end_delegation(p_id) $$;

revoke all on function academy_v2_private.manila_today(), academy_v2_private.holds_scope(uuid, text),
  academy_v2_private.create_delegation(uuid, uuid, text, date, date, text), academy_v2_private.end_delegation(uuid),
  academy_v2.create_delegation(uuid, uuid, text, date, date, text), academy_v2.end_delegation(uuid) from public, anon;
grant execute on function academy_v2_private.manila_today(),
  academy_v2_private.create_delegation(uuid, uuid, text, date, date, text), academy_v2_private.end_delegation(uuid),
  academy_v2.create_delegation(uuid, uuid, text, date, date, text), academy_v2.end_delegation(uuid) to authenticated;
