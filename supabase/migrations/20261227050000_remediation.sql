-- Data remediation register. Additive: two tables and their functions. Findings stay read only and are still worked out
-- from the records on every visit. This register holds what people decide and do about a finding: owner, target date,
-- status, remarks, evidence, exceptions and the history of each item.
--
-- An item is one record of one finding. Nothing here changes a business record.

create function academy_v2_private.can_read_quality()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from academy_v2.profiles p where p.id = (select auth.uid()) and p.is_active
    and (p.role in ('administrator', 'manager', 'auditor', 'operations') or (p.role = 'sales' and p.is_marketing)));
$$;

-- The auditor reads and does not change.
create function academy_v2_private.can_manage_remediation()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from academy_v2.profiles p where p.id = (select auth.uid()) and p.is_active
    and (p.role in ('administrator', 'manager', 'operations') or (p.role = 'sales' and p.is_marketing)));
$$;
revoke all on function academy_v2_private.can_read_quality() from public, anon;
revoke all on function academy_v2_private.can_manage_remediation() from public, anon;
grant execute on function academy_v2_private.can_read_quality() to authenticated;
grant execute on function academy_v2_private.can_manage_remediation() to authenticated;

create table academy_v2.remediation_items (
  id uuid primary key default gen_random_uuid(),
  item_number bigint generated always as identity unique,
  finding_key text not null check (finding_key ~ '^[a-z0-9-]{3,60}$'),
  record_id text not null check (char_length(record_id) between 1 and 120),
  record_ref text not null check (char_length(record_ref) between 1 and 200),
  record_label text check (record_label is null or char_length(record_label) <= 300),
  record_href text check (record_href is null or (char_length(record_href) <= 400 and record_href ~ '^/[^[:space:]]*$')),
  area text not null check (area in ('catalogue', 'trainers', 'customers', 'commercial', 'marketing')),
  rule_title text not null check (char_length(rule_title) between 3 and 200),
  department text not null check (char_length(department) between 2 and 80),
  severity text not null check (severity in ('high', 'medium', 'low')),
  impact text check (impact is null or char_length(impact) <= 500),
  action text check (action is null or char_length(action) <= 500),
  owner_id uuid references academy_v2.profiles(id) on delete set null,
  target_date date,
  status text not null default 'open' check (status in ('open', 'assigned', 'in_progress', 'awaiting_information', 'pending_validation', 'resolved', 'approved_exception', 'reopened')),
  remarks text check (remarks is null or char_length(remarks) <= 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  exception_reason text check (exception_reason is null or char_length(btrim(exception_reason)) between 5 and 1000),
  exception_approved_by uuid references academy_v2.profiles(id) on delete set null,
  resolved_by uuid references academy_v2.profiles(id) on delete set null,
  resolved_at timestamptz,
  last_validated_at timestamptz,
  last_validation text check (last_validation in ('present', 'cleared', 'unknown')),
  reopen_count integer not null default 0,
  version integer not null default 1,
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references academy_v2.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (finding_key, record_id),
  constraint remediation_exception_reason_check check (status <> 'approved_exception' or exception_reason is not null),
  constraint remediation_assigned_owner_check check (status <> 'assigned' or owner_id is not null),
  constraint remediation_resolved_check check ((status = 'resolved') = (resolved_at is not null))
);
create index remediation_items_status_idx on academy_v2.remediation_items(status, target_date);
create index remediation_items_owner_idx on academy_v2.remediation_items(owner_id, status);
create index remediation_items_department_idx on academy_v2.remediation_items(department, status);

create table academy_v2.remediation_events (
  id bigint generated always as identity primary key,
  item_id uuid not null references academy_v2.remediation_items(id) on delete cascade,
  occurred_at timestamptz not null default now(),
  actor_id uuid references academy_v2.profiles(id) on delete set null,
  kind text not null check (kind in ('opened', 'status', 'assignment', 'target', 'note', 'validation', 'reopened', 'exception')),
  from_status text,
  to_status text,
  note text check (note is null or char_length(note) <= 1000)
);
create index remediation_events_item_idx on academy_v2.remediation_events(item_id, occurred_at desc, id desc);

alter table academy_v2.remediation_items enable row level security;
alter table academy_v2.remediation_items force row level security;
alter table academy_v2.remediation_events enable row level security;
alter table academy_v2.remediation_events force row level security;
revoke all on table academy_v2.remediation_items, academy_v2.remediation_events from public, anon, authenticated;
grant select on table academy_v2.remediation_items, academy_v2.remediation_events to authenticated;
-- Every change goes through the functions below. No policy allows a direct insert, update or delete.
create policy remediation_items_read on academy_v2.remediation_items for select to authenticated using ((select academy_v2_private.can_read_quality()));
create policy remediation_events_read on academy_v2.remediation_events for select to authenticated using ((select academy_v2_private.can_read_quality()));

-- Puts records of a finding on the register. A record already on it is left as it is.
create function academy_v2_private.track_remediation(p_items jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  added integer := 0;
  item jsonb;
  new_id uuid;
begin
  if actor is null or not academy_v2_private.can_manage_remediation() then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 500 then
    raise exception 'Choose between 1 and 500 records' using errcode = '23514';
  end if;
  for item in select * from jsonb_array_elements(p_items) loop
    new_id := null;
    insert into academy_v2.remediation_items(finding_key, record_id, record_ref, record_label, record_href, area, rule_title, department, severity, impact, action, created_by, updated_by, last_validated_at, last_validation)
    values (item ->> 'finding_key', item ->> 'record_id', left(item ->> 'record_ref', 200), nullif(left(item ->> 'record_label', 300), ''), nullif(item ->> 'record_href', ''),
      item ->> 'area', left(item ->> 'rule_title', 200), left(item ->> 'department', 80), item ->> 'severity', nullif(left(item ->> 'impact', 500), ''), nullif(left(item ->> 'action', 500), ''),
      actor, actor, now(), 'present')
    on conflict (finding_key, record_id) do nothing
    returning id into new_id;
    if new_id is not null then
      added := added + 1;
      insert into academy_v2.remediation_events(item_id, actor_id, kind, to_status, note) values (new_id, actor, 'opened', 'open', 'Put on the register from the finding.');
    end if;
  end loop;
  if added > 0 then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'remediation.tracked', 'remediation', coalesce(p_items -> 0 ->> 'finding_key', ''), jsonb_build_object('added', added, 'sent', jsonb_array_length(p_items)));
  end if;
  return added;
end;
$$;

-- One change of an item by a person. p_version is the version the person read: a change by someone else in between is refused.
create function academy_v2_private.update_remediation(p_id uuid, p_version integer, p_status text, p_owner uuid, p_target date, p_remarks text, p_evidence text, p_exception_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  actor_role text;
  item academy_v2.remediation_items%rowtype;
  next_status text := p_status;
  reason text := nullif(btrim(coalesce(p_exception_reason, '')), '');
  new_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  new_evidence text := nullif(btrim(coalesce(p_evidence, '')), '');
begin
  if actor is null or not academy_v2_private.can_manage_remediation() then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  select p.role into actor_role from academy_v2.profiles p where p.id = actor;
  select * into item from academy_v2.remediation_items where id = p_id for update;
  if item.id is null then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if item.version <> p_version then raise exception 'Someone else changed this item. Read the item again.' using errcode = '23514'; end if;
  if next_status not in ('open', 'assigned', 'in_progress', 'awaiting_information', 'pending_validation', 'resolved', 'approved_exception', 'reopened') then
    raise exception 'Unknown status' using errcode = '23514';
  end if;
  if p_owner is not null and not exists (select 1 from academy_v2.profiles p where p.id = p_owner and p.is_active) then
    raise exception 'Choose an active person as owner' using errcode = '23514';
  end if;
  -- An owner on an open item makes the item assigned. An assigned item without an owner is open again.
  if next_status = 'open' and p_owner is not null then next_status := 'assigned'; end if;
  if next_status = 'assigned' and p_owner is null then next_status := 'open'; end if;
  -- A resolved item that a person takes up again counts as reopened.
  if item.status = 'resolved' and next_status not in ('resolved', 'approved_exception') then next_status := 'reopened'; end if;
  if next_status = 'approved_exception' then
    if actor_role not in ('administrator', 'manager') then
      raise exception 'An exception is approved by a manager or the administrator' using errcode = '42501';
    end if;
    if reason is null or char_length(reason) < 5 then raise exception 'Give the reason for the exception' using errcode = '23514'; end if;
  end if;

  update academy_v2.remediation_items
  set status = next_status, owner_id = p_owner, target_date = p_target, remarks = left(new_remarks, 2000), evidence = left(new_evidence, 2000),
      exception_reason = case when next_status = 'approved_exception' then left(reason, 1000) else exception_reason end,
      exception_approved_by = case when next_status = 'approved_exception' and item.status <> 'approved_exception' then actor when next_status = 'approved_exception' then exception_approved_by else null end,
      resolved_by = case when next_status = 'resolved' then coalesce(resolved_by, actor) else null end,
      resolved_at = case when next_status = 'resolved' then coalesce(resolved_at, now()) else null end,
      reopen_count = reopen_count + case when next_status = 'reopened' and item.status <> 'reopened' then 1 else 0 end,
      version = version + 1, updated_by = actor, updated_at = now()
  where id = p_id;

  if next_status <> item.status then
    insert into academy_v2.remediation_events(item_id, actor_id, kind, from_status, to_status, note)
    values (p_id, actor, case when next_status = 'approved_exception' then 'exception' when next_status = 'reopened' then 'reopened' else 'status' end, item.status, next_status,
      case when next_status = 'approved_exception' then left(reason, 1000) end);
  end if;
  if p_owner is distinct from item.owner_id then
    insert into academy_v2.remediation_events(item_id, actor_id, kind, note)
    values (p_id, actor, 'assignment', case when p_owner is null then 'Owner removed.' else 'Owner: ' || (select full_name from academy_v2.profiles where id = p_owner) end);
  end if;
  if p_target is distinct from item.target_date then
    insert into academy_v2.remediation_events(item_id, actor_id, kind, note)
    values (p_id, actor, 'target', case when p_target is null then 'Target date removed.' else 'Target date: ' || p_target::text end);
  end if;
  if new_remarks is distinct from item.remarks or new_evidence is distinct from item.evidence then
    insert into academy_v2.remediation_events(item_id, actor_id, kind, note) values (p_id, actor, 'note', 'Remarks or evidence changed.');
  end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'remediation.updated', 'remediation', p_id::text, case when next_status = 'approved_exception' then left(reason, 500) end,
    jsonb_build_object('item_number', item.item_number, 'from_status', item.status, 'to_status', next_status, 'owner_changed', p_owner is distinct from item.owner_id));
end;
$$;

-- Records what the source records say now. p_results: [{ "id": item id, "result": "present" | "cleared" | "unknown" }].
--   cleared: an item still in work is resolved, because the record no longer shows the defect
--   present: a resolved item, or one waiting for validation, is reopened, because the defect is in the record
--   unknown: the check had no answer. Nothing changes. An approved exception never changes here.
create function academy_v2_private.validate_remediation(p_results jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  entry jsonb;
  item academy_v2.remediation_items%rowtype;
  result text;
  resolved integer := 0;
  reopened integer := 0;
  unchanged integer := 0;
  unknown integer := 0;
begin
  if actor is null or not academy_v2_private.can_manage_remediation() then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) > 5000 then
    raise exception 'Too many items in one validation' using errcode = '23514';
  end if;
  for entry in select * from jsonb_array_elements(p_results) loop
    result := entry ->> 'result';
    if result not in ('present', 'cleared', 'unknown') then continue; end if;
    select * into item from academy_v2.remediation_items where id = (entry ->> 'id')::uuid for update;
    if item.id is null then continue; end if;
    if result = 'unknown' then
      update academy_v2.remediation_items set last_validated_at = now(), last_validation = 'unknown' where id = item.id;
      unknown := unknown + 1;
    elsif result = 'cleared' and item.status in ('open', 'assigned', 'in_progress', 'awaiting_information', 'pending_validation', 'reopened') then
      update academy_v2.remediation_items set status = 'resolved', resolved_by = actor, resolved_at = now(), last_validated_at = now(), last_validation = 'cleared',
        version = version + 1, updated_by = actor, updated_at = now() where id = item.id;
      insert into academy_v2.remediation_events(item_id, actor_id, kind, from_status, to_status, note)
      values (item.id, actor, 'validation', item.status, 'resolved', 'The source record no longer shows the defect.');
      resolved := resolved + 1;
    elsif result = 'present' and item.status in ('resolved', 'pending_validation') then
      update academy_v2.remediation_items set status = 'reopened', resolved_by = null, resolved_at = null, reopen_count = reopen_count + 1, last_validated_at = now(), last_validation = 'present',
        version = version + 1, updated_by = actor, updated_at = now() where id = item.id;
      insert into academy_v2.remediation_events(item_id, actor_id, kind, from_status, to_status, note)
      values (item.id, actor, 'reopened', item.status, 'reopened',
        case when item.status = 'resolved' then 'The defect is in the source record again.' else 'Validation failed: the source record still shows the defect.' end);
      reopened := reopened + 1;
    else
      update academy_v2.remediation_items set last_validated_at = now(), last_validation = result where id = item.id;
      unchanged := unchanged + 1;
    end if;
  end loop;
  if resolved + reopened > 0 then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'remediation.validated', 'remediation', 'register', jsonb_build_object('resolved', resolved, 'reopened', reopened, 'unchanged', unchanged, 'unknown', unknown));
  end if;
  return jsonb_build_object('resolved', resolved, 'reopened', reopened, 'unchanged', unchanged, 'unknown', unknown);
end;
$$;

revoke all on function academy_v2_private.track_remediation(jsonb) from public, anon;
revoke all on function academy_v2_private.update_remediation(uuid, integer, text, uuid, date, text, text, text) from public, anon;
revoke all on function academy_v2_private.validate_remediation(jsonb) from public, anon;
grant execute on function academy_v2_private.track_remediation(jsonb) to authenticated;
grant execute on function academy_v2_private.update_remediation(uuid, integer, text, uuid, date, text, text, text) to authenticated;
grant execute on function academy_v2_private.validate_remediation(jsonb) to authenticated;

create function academy_v2.track_remediation(p_items jsonb)
returns integer language sql security invoker set search_path = ''
as $$ select academy_v2_private.track_remediation(p_items); $$;
create function academy_v2.update_remediation(p_id uuid, p_version integer, p_status text, p_owner uuid, p_target date, p_remarks text, p_evidence text, p_exception_reason text)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.update_remediation(p_id, p_version, p_status, p_owner, p_target, p_remarks, p_evidence, p_exception_reason); $$;
create function academy_v2.validate_remediation(p_results jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select academy_v2_private.validate_remediation(p_results); $$;
revoke all on function academy_v2.track_remediation(jsonb) from public, anon;
revoke all on function academy_v2.update_remediation(uuid, integer, text, uuid, date, text, text, text) from public, anon;
revoke all on function academy_v2.validate_remediation(jsonb) from public, anon;
grant execute on function academy_v2.track_remediation(jsonb) to authenticated;
grant execute on function academy_v2.update_remediation(uuid, integer, text, uuid, date, text, text, text) to authenticated;
grant execute on function academy_v2.validate_remediation(jsonb) to authenticated;
