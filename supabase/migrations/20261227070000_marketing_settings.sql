-- Marketing settings: promotion thresholds, service levels, the verification window and three value lists, each
-- with history. Additive: three tables and their functions. One existing function is replaced, marketing_due_date,
-- and it returns the same dates as before while no service level was changed (rule check 0011 compares them).
--
-- Rules that hold whatever the app sends:
--   * a setting changes only through set_marketing_setting, with a reason, and every change is kept in the history
--   * without a stored setting the approved values of 27 December 2026 apply
--   * a new service level counts for dates set after the change. Dates already on requests stay, until a person
--     with Marketing access runs recalculate_marketing_due_dates with a reason. Agreed dates never move
--   * a list value is switched off, never deleted, and campaigns keep the text they hold

create table academy_v2.marketing_settings (
  key text primary key check (key in ('promotion_thresholds', 'service_days', 'verification')),
  value jsonb not null,
  version integer not null default 1,
  updated_by uuid references academy_v2.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table academy_v2.marketing_setting_history (
  id bigint generated always as identity primary key,
  key text not null,
  old_value jsonb,
  new_value jsonb not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  changed_by uuid references academy_v2.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index marketing_setting_history_key_idx on academy_v2.marketing_setting_history(key, changed_at desc);

create table academy_v2.marketing_list_values (
  id uuid primary key default gen_random_uuid(),
  list text not null check (list in ('campaign_type', 'market', 'business_stream')),
  label text not null check (char_length(btrim(label)) between 2 and 60),
  is_active boolean not null default true,
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index marketing_list_values_label_idx on academy_v2.marketing_list_values(list, lower(btrim(label)));

alter table academy_v2.marketing_settings enable row level security;
alter table academy_v2.marketing_settings force row level security;
alter table academy_v2.marketing_setting_history enable row level security;
alter table academy_v2.marketing_setting_history force row level security;
alter table academy_v2.marketing_list_values enable row level security;
alter table academy_v2.marketing_list_values force row level security;
revoke all on table academy_v2.marketing_settings, academy_v2.marketing_setting_history, academy_v2.marketing_list_values from public, anon, authenticated;
grant select on table academy_v2.marketing_settings, academy_v2.marketing_setting_history, academy_v2.marketing_list_values to authenticated;

-- Every signed-in role reads the settings, because the calendar pages of each role show the indicators they drive.
create policy marketing_settings_read on academy_v2.marketing_settings for select to authenticated
  using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
create policy marketing_list_values_read on academy_v2.marketing_list_values for select to authenticated
  using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
-- The history names who changed what. Marketing, the manager and the auditor read it.
create policy marketing_setting_history_read on academy_v2.marketing_setting_history for select to authenticated
  using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])));

-- The approved values of 27 December 2026.
create function academy_v2_private.marketing_setting_default(p_key text)
returns jsonb language sql immutable set search_path = ''
as $$
  select case p_key
    when 'promotion_thresholds' then '{"promotionTo": 60, "priorityTo": 30, "criticalTo": 14, "reviewTo": 7, "nearlyFull": 80, "lastSeats": 90}'::jsonb
    when 'service_days' then '{"critical": 0, "high": 1, "normal": 3, "low": 5}'::jsonb
    when 'verification' then '{"soonDays": 14}'::jsonb
  end;
$$;

-- Null when the value is usable, else what is wrong with it.
create function academy_v2_private.marketing_setting_fault(p_key text, p_value jsonb)
returns text language plpgsql immutable set search_path = ''
as $$
declare
  wanted text[];
  name text;
  a integer; b integer; c integer; d integer;
begin
  wanted := case p_key
    when 'promotion_thresholds' then array['promotionTo', 'priorityTo', 'criticalTo', 'reviewTo', 'nearlyFull', 'lastSeats']
    when 'service_days' then array['critical', 'high', 'normal', 'low']
    when 'verification' then array['soonDays'] end;
  if wanted is null then return 'Unknown setting'; end if;
  if jsonb_typeof(p_value) <> 'object' or (select count(*) from jsonb_object_keys(p_value)) <> cardinality(wanted) then return 'The setting is incomplete'; end if;
  foreach name in array wanted loop
    if jsonb_typeof(p_value -> name) is distinct from 'number' or (p_value ->> name) !~ '^[0-9]{1,3}$' then return 'Every value is a whole number from 0 to 999'; end if;
  end loop;
  if p_key = 'promotion_thresholds' then
    a := (p_value ->> 'promotionTo')::integer; b := (p_value ->> 'priorityTo')::integer; c := (p_value ->> 'criticalTo')::integer; d := (p_value ->> 'reviewTo')::integer;
    if not (a > b and b > c and c > d and d >= 1 and a <= 365) then return 'The day limits go down in steps, from at most 365 to at least 1'; end if;
    a := (p_value ->> 'nearlyFull')::integer; b := (p_value ->> 'lastSeats')::integer;
    if not (a >= 1 and a < b and b <= 99) then return 'Nearly full is below Last seats, and both are between 1 and 99 percent'; end if;
  elsif p_key = 'service_days' then
    a := (p_value ->> 'critical')::integer; b := (p_value ->> 'high')::integer; c := (p_value ->> 'normal')::integer; d := (p_value ->> 'low')::integer;
    if not (a <= b and b <= c and c <= d and d <= 30) then return 'A higher priority is never due later than a lower one, and no level is above 30 business days'; end if;
  else
    a := (p_value ->> 'soonDays')::integer;
    if not (a between 1 and 90) then return 'The window is between 1 and 90 days'; end if;
  end if;
  return null;
end;
$$;

alter table academy_v2.marketing_settings add constraint marketing_settings_value_check check (academy_v2_private.marketing_setting_fault(key, value) is null);

create function academy_v2_private.marketing_setting(p_key text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((select s.value from academy_v2.marketing_settings s where s.key = p_key), academy_v2_private.marketing_setting_default(p_key));
$$;

create function academy_v2_private.set_marketing_setting(p_key text, p_value jsonb, p_version integer, p_reason text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  held academy_v2.marketing_settings%rowtype;
  fault text;
  next_version integer;
begin
  if actor is null or not academy_v2_private.is_marketing() then raise exception 'Your access does not allow this change' using errcode = '42501'; end if;
  fault := academy_v2_private.marketing_setting_fault(p_key, p_value);
  if fault is not null then raise exception '%', fault using errcode = '23514'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then raise exception 'Give a reason for the change' using errcode = '23514'; end if;
  select * into held from academy_v2.marketing_settings where key = p_key for update;
  if coalesce(held.version, 0) <> coalesce(p_version, 0) then raise exception 'Somebody changed this setting. Open the page again' using errcode = '23514'; end if;
  if coalesce(held.value, academy_v2_private.marketing_setting_default(p_key)) = p_value then raise exception 'The values are the ones in use. Nothing changed' using errcode = '23514'; end if;
  next_version := coalesce(held.version, 0) + 1;
  insert into academy_v2.marketing_settings(key, value, version, updated_by, updated_at) values (p_key, p_value, next_version, actor, now())
  on conflict (key) do update set value = excluded.value, version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into academy_v2.marketing_setting_history(key, old_value, new_value, reason, changed_by)
  values (p_key, coalesce(held.value, academy_v2_private.marketing_setting_default(p_key)), p_value, btrim(p_reason), actor);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'marketing_setting.changed', 'marketing_setting', p_key, btrim(p_reason),
    jsonb_build_object('from', coalesce(held.value, academy_v2_private.marketing_setting_default(p_key)), 'to', p_value));
  return next_version;
end;
$$;

-- Same loop as before. The business days per priority now come from the setting.
create or replace function academy_v2_private.marketing_due_date(p_priority text, p_from date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  remaining integer := (academy_v2_private.marketing_setting('service_days') ->> p_priority)::integer;
  current_day date := p_from;
  guard integer := 0;
begin
  if remaining is null or p_priority not in ('critical', 'high', 'normal', 'low') then raise exception 'Unknown priority' using errcode = '22023'; end if;
  loop
    guard := guard + 1;
    if guard > 400 then raise exception 'No working day found' using errcode = '22023'; end if;
    if extract(isodow from current_day) < 6 and not exists (select 1 from academy_v2.non_working_days n where n.day = current_day) then
      exit when remaining = 0;
      remaining := remaining - 1;
    end if;
    current_day := current_day + 1;
  end loop;
  return current_day;
end;
$$;

-- The authorized recalculation. Open requests whose date came from the service level get the date the current
-- service levels and non-working days give. Agreed dates and closed requests stay. Each moved date is in the request history.
create function academy_v2_private.recalculate_marketing_due_dates(p_reason text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  item record;
  next_due date;
  moved integer := 0;
begin
  if actor is null or not academy_v2_private.is_marketing() then raise exception 'Your access does not allow this change' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then raise exception 'Give a reason for the recalculation' using errcode = '23514'; end if;
  for item in select r.id, r.priority, r.needed_by, r.created_at from academy_v2.marketing_requests r
    where r.status in ('new', 'in_progress', 'awaiting_info') and not r.due_agreed order by r.created_at for update loop
    next_due := academy_v2_private.marketing_due_date(item.priority, (item.created_at at time zone 'Asia/Manila')::date);
    if next_due is distinct from item.needed_by then
      update academy_v2.marketing_requests set needed_by = next_due, version = version + 1 where id = item.id;
      insert into academy_v2.marketing_request_activity(request_id, actor_id, action, from_value, to_value, note)
      values (item.id, actor, 'due_recalculated', item.needed_by::text, next_due::text, left(btrim(p_reason), 1000));
      moved := moved + 1;
    end if;
  end loop;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'marketing_due_dates.recalculated', 'marketing_setting', 'service_days', btrim(p_reason), jsonb_build_object('moved', moved));
  return moved;
end;
$$;

create function academy_v2_private.save_marketing_list_value(p_id uuid, p_list text, p_label text, p_is_active boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  held academy_v2.marketing_list_values%rowtype;
  clean text := btrim(regexp_replace(coalesce(p_label, ''), '\s+', ' ', 'g'));
  saved uuid;
begin
  if actor is null or not academy_v2_private.is_marketing() then raise exception 'Your access does not allow this change' using errcode = '42501'; end if;
  if p_id is null then
    if p_list is null or p_list not in ('campaign_type', 'market', 'business_stream') then raise exception 'Unknown list' using errcode = '23514'; end if;
    if char_length(clean) not between 2 and 60 then raise exception 'A value has 2 to 60 characters' using errcode = '23514'; end if;
    if exists (select 1 from academy_v2.marketing_list_values v where v.list = p_list and lower(btrim(v.label)) = lower(clean)) then raise exception 'This value is on the list already' using errcode = '23514'; end if;
    insert into academy_v2.marketing_list_values(list, label, created_by) values (p_list, clean, actor) returning id into saved;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'marketing_list.added', 'marketing_list_value', saved::text, jsonb_build_object('list', p_list, 'label', clean));
    return saved;
  end if;
  select * into held from academy_v2.marketing_list_values where id = p_id for update;
  if held.id is null then raise exception 'Value not found' using errcode = 'P0002'; end if;
  if p_is_active is null or p_is_active = held.is_active then return held.id; end if;
  update academy_v2.marketing_list_values set is_active = p_is_active, updated_at = now() where id = p_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, case when p_is_active then 'marketing_list.switched_on' else 'marketing_list.switched_off' end, 'marketing_list_value', p_id::text, jsonb_build_object('list', held.list, 'label', held.label));
  return held.id;
end;
$$;

revoke all on function academy_v2_private.marketing_setting_default(text) from public, anon;
revoke all on function academy_v2_private.marketing_setting_fault(text, jsonb) from public, anon;
revoke all on function academy_v2_private.marketing_setting(text) from public, anon;
revoke all on function academy_v2_private.set_marketing_setting(text, jsonb, integer, text) from public, anon;
revoke all on function academy_v2_private.recalculate_marketing_due_dates(text) from public, anon;
revoke all on function academy_v2_private.save_marketing_list_value(uuid, text, text, boolean) from public, anon;
grant execute on function academy_v2_private.marketing_setting_default(text) to authenticated;
grant execute on function academy_v2_private.marketing_setting_fault(text, jsonb) to authenticated;
grant execute on function academy_v2_private.marketing_setting(text) to authenticated;
grant execute on function academy_v2_private.set_marketing_setting(text, jsonb, integer, text) to authenticated;
grant execute on function academy_v2_private.recalculate_marketing_due_dates(text) to authenticated;
grant execute on function academy_v2_private.save_marketing_list_value(uuid, text, text, boolean) to authenticated;

create function academy_v2.set_marketing_setting(p_key text, p_value jsonb, p_version integer, p_reason text)
returns integer language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_marketing_setting(p_key, p_value, p_version, p_reason); $$;
create function academy_v2.recalculate_marketing_due_dates(p_reason text)
returns integer language sql security invoker set search_path = ''
as $$ select academy_v2_private.recalculate_marketing_due_dates(p_reason); $$;
create function academy_v2.save_marketing_list_value(p_id uuid, p_list text, p_label text, p_is_active boolean)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.save_marketing_list_value(p_id, p_list, p_label, p_is_active); $$;
revoke all on function academy_v2.set_marketing_setting(text, jsonb, integer, text) from public, anon;
revoke all on function academy_v2.recalculate_marketing_due_dates(text) from public, anon;
revoke all on function academy_v2.save_marketing_list_value(uuid, text, text, boolean) from public, anon;
grant execute on function academy_v2.set_marketing_setting(text, jsonb, integer, text) to authenticated;
grant execute on function academy_v2.recalculate_marketing_due_dates(text) to authenticated;
grant execute on function academy_v2.save_marketing_list_value(uuid, text, text, boolean) to authenticated;

-- Non-working days move due dates, so adding and removing one is audited from now on.
create function academy_v2_private.audit_non_working_day()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), case when tg_op = 'INSERT' then 'non_working_day.added' else 'non_working_day.removed' end, 'non_working_day',
    case when tg_op = 'INSERT' then new.day::text else old.day::text end,
    jsonb_build_object('label', case when tg_op = 'INSERT' then new.label else old.label end));
  return null;
end;
$$;
revoke all on function academy_v2_private.audit_non_working_day() from public, anon, authenticated;
create trigger non_working_days_audit after insert or delete on academy_v2.non_working_days
for each row execute function academy_v2_private.audit_non_working_day();
