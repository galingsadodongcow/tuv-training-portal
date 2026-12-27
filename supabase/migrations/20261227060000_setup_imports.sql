-- Setup imports: trainer qualifications, course prices and customer SAP numbers from a file, with a preview, a choice of
-- rows, and a rollback. Additive: two tables and three functions. No existing table changes.
--
-- Rules that hold whatever the app sends:
--   * a row is recorded only after a person chose it, and only while the portal record still is what the preview showed
--   * a SAP number is recorded only for a customer without one. A different number on file is never replaced
--   * a qualification is added or its end date changed. A file never switches a qualification off
--   * a new price ends the active price of the same course, delivery type and currency and keeps it as history
--   * a rollback restores the earlier value only where nobody changed the record after the import

create table academy_v2.setup_import_batches (
  id uuid primary key default gen_random_uuid(),
  batch_number bigint generated always as identity unique,
  kind text not null check (kind in ('trainer_qualifications', 'course_prices', 'customer_sap_numbers')),
  file_name text not null check (char_length(file_name) between 1 and 200),
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  row_count integer not null check (row_count between 1 and 5000),
  status text not null default 'preview' check (status in ('preview', 'applied', 'rolled_back', 'discarded')),
  created_by uuid not null references academy_v2.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  applied_by uuid references academy_v2.profiles(id) on delete set null,
  applied_at timestamptz,
  rolled_back_by uuid references academy_v2.profiles(id) on delete set null,
  rolled_back_at timestamptz
);
create index setup_import_batches_kind_idx on academy_v2.setup_import_batches(kind, created_at desc);

create table academy_v2.setup_import_rows (
  id bigint generated always as identity primary key,
  batch_id uuid not null references academy_v2.setup_import_batches(id) on delete cascade,
  row_number integer not null check (row_number >= 1),
  status text not null check (status in ('new', 'change', 'unchanged', 'review', 'invalid', 'duplicate', 'unmatched')),
  -- The portal records the row is about: trainer_id and course_id, or course_id, learning_type and currency, or customer_id.
  target jsonb not null default '{}'::jsonb,
  -- The values of the file, cleaned: qualified_until, or amount and effective_from, or sap_customer_number.
  value jsonb not null default '{}'::jsonb,
  -- The portal value when the preview was made. A row is refused when the record changed since.
  expected jsonb not null default '{}'::jsonb,
  source jsonb not null default '{}'::jsonb,
  message text check (message is null or char_length(message) <= 500),
  decision text not null default 'pending' check (decision in ('pending', 'applied', 'stale', 'rolled_back', 'kept')),
  -- What the import replaced and what it wrote, for the rollback.
  before jsonb,
  written jsonb,
  unique (batch_id, row_number)
);
create index setup_import_rows_batch_idx on academy_v2.setup_import_rows(batch_id, row_number);

alter table academy_v2.setup_import_batches enable row level security;
alter table academy_v2.setup_import_batches force row level security;
alter table academy_v2.setup_import_rows enable row level security;
alter table academy_v2.setup_import_rows force row level security;
revoke all on table academy_v2.setup_import_batches, academy_v2.setup_import_rows from public, anon, authenticated;
grant select on table academy_v2.setup_import_batches, academy_v2.setup_import_rows to authenticated;

-- Who may import a kind is who may change those records by hand today.
create function academy_v2_private.can_import_setup(p_kind text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case when p_kind = 'customer_sap_numbers' then academy_v2_private.has_role(array['administrator'])
    else academy_v2_private.has_role(array['administrator', 'operations']) end;
$$;
revoke all on function academy_v2_private.can_import_setup(text) from public, anon;
grant execute on function academy_v2_private.can_import_setup(text) to authenticated;

create policy setup_import_batches_read on academy_v2.setup_import_batches for select to authenticated using ((select academy_v2_private.can_import_setup(kind)));
create policy setup_import_rows_read on academy_v2.setup_import_rows for select to authenticated
  using (exists (select 1 from academy_v2.setup_import_batches b where b.id = batch_id and (select academy_v2_private.can_import_setup(b.kind))));

-- The portal value a row is about, in the shape of "expected".
create function academy_v2_private.setup_import_current(p_kind text, p_target jsonb)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  found jsonb;
begin
  if p_kind = 'trainer_qualifications' then
    select jsonb_build_object('exists', true, 'is_active', q.is_active, 'qualified_until', q.qualified_until) into found
    from academy_v2.trainer_courses q where q.trainer_id = (p_target ->> 'trainer_id')::uuid and q.course_id = (p_target ->> 'course_id')::uuid;
  elsif p_kind = 'course_prices' then
    select jsonb_build_object('exists', true, 'amount', p.amount, 'effective_from', p.effective_from) into found
    from academy_v2.course_prices p where p.course_id = (p_target ->> 'course_id')::uuid and p.learning_type = p_target ->> 'learning_type' and p.currency = p_target ->> 'currency' and p.is_active;
  else
    select jsonb_build_object('exists', true, 'sap_customer_number', c.sap_customer_number) into found
    from academy_v2.customers c where c.id = (p_target ->> 'customer_id')::uuid;
  end if;
  return coalesce(found, jsonb_build_object('exists', false));
end;
$$;
revoke all on function academy_v2_private.setup_import_current(text, jsonb) from public, anon, authenticated;

-- Stores a preview. Nothing in the portal changes. The database takes the "expected" value itself.
create function academy_v2_private.create_setup_import(p_kind text, p_file_name text, p_file_hash text, p_rows jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch uuid;
  entry jsonb;
  state text;
begin
  if actor is null or p_kind not in ('trainer_qualifications', 'course_prices', 'customer_sap_numbers') or not academy_v2_private.can_import_setup(p_kind) then
    raise exception 'Your access does not allow this import' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 5000 then
    raise exception 'A file holds between 1 and 5,000 rows' using errcode = '23514';
  end if;
  insert into academy_v2.setup_import_batches(kind, file_name, file_hash, row_count, created_by)
  values (p_kind, left(p_file_name, 200), p_file_hash, jsonb_array_length(p_rows), actor) returning id into batch;
  for entry in select * from jsonb_array_elements(p_rows) loop
    state := entry ->> 'status';
    insert into academy_v2.setup_import_rows(batch_id, row_number, status, target, value, expected, source, message)
    values (batch, (entry ->> 'row_number')::integer, state, coalesce(entry -> 'target', '{}'::jsonb), coalesce(entry -> 'value', '{}'::jsonb),
      case when state in ('new', 'change') then academy_v2_private.setup_import_current(p_kind, entry -> 'target') else '{}'::jsonb end,
      coalesce(entry -> 'source', '{}'::jsonb), left(entry ->> 'message', 500));
  end loop;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'setup_import.previewed', 'setup_import', batch::text, jsonb_build_object('kind', p_kind, 'rows', jsonb_array_length(p_rows)));
  return batch;
end;
$$;

-- Records the chosen rows of a preview.
create function academy_v2_private.apply_setup_import(p_batch uuid, p_rows bigint[])
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch academy_v2.setup_import_batches%rowtype;
  line academy_v2.setup_import_rows%rowtype;
  now_value jsonb;
  old_id uuid;
  new_id uuid;
  applied integer := 0;
  stale integer := 0;
begin
  select * into batch from academy_v2.setup_import_batches where id = p_batch for update;
  if batch.id is null then raise exception 'Import not found' using errcode = 'P0002'; end if;
  if actor is null or not academy_v2_private.can_import_setup(batch.kind) then raise exception 'Your access does not allow this import' using errcode = '42501'; end if;
  if batch.status <> 'preview' then raise exception 'This import is already recorded or closed' using errcode = '23514'; end if;
  if p_rows is null or cardinality(p_rows) = 0 then raise exception 'Choose at least one row' using errcode = '23514'; end if;

  for line in select * from academy_v2.setup_import_rows where batch_id = p_batch and id = any(p_rows) and status in ('new', 'change') and decision = 'pending' order by row_number for update loop
    now_value := academy_v2_private.setup_import_current(batch.kind, line.target);
    if now_value is distinct from line.expected then
      update academy_v2.setup_import_rows set decision = 'stale', message = 'The portal record changed after the preview. Upload the file again.' where id = line.id;
      stale := stale + 1;
      continue;
    end if;
    if batch.kind = 'trainer_qualifications' then
      insert into academy_v2.trainer_courses(trainer_id, course_id, qualified_until, is_active)
      values ((line.target ->> 'trainer_id')::uuid, (line.target ->> 'course_id')::uuid, (line.value ->> 'qualified_until')::date, true)
      on conflict (trainer_id, course_id) do update set qualified_until = excluded.qualified_until, is_active = true
      returning id into new_id;
      update academy_v2.setup_import_rows set decision = 'applied', before = now_value, written = jsonb_build_object('id', new_id, 'qualified_until', line.value -> 'qualified_until') where id = line.id;
    elsif batch.kind = 'course_prices' then
      old_id := null;
      update academy_v2.course_prices set is_active = false
      where course_id = (line.target ->> 'course_id')::uuid and learning_type = line.target ->> 'learning_type' and currency = line.target ->> 'currency' and is_active
      returning id into old_id;
      insert into academy_v2.course_prices(course_id, learning_type, amount, currency, effective_from, is_active)
      values ((line.target ->> 'course_id')::uuid, line.target ->> 'learning_type', (line.value ->> 'amount')::numeric, line.target ->> 'currency', coalesce((line.value ->> 'effective_from')::date, current_date), true)
      returning id into new_id;
      update academy_v2.setup_import_rows set decision = 'applied', before = now_value || jsonb_build_object('id', old_id), written = jsonb_build_object('id', new_id) where id = line.id;
    else
      -- Only a customer without a number. The preview marks any other case for review, and this is the second lock.
      if now_value ->> 'sap_customer_number' is not null or not coalesce((now_value ->> 'exists')::boolean, false) then
        update academy_v2.setup_import_rows set decision = 'stale', message = 'The customer has a SAP number now. Nothing was replaced.' where id = line.id;
        stale := stale + 1;
        continue;
      end if;
      update academy_v2.customers set sap_customer_number = line.value ->> 'sap_customer_number' where id = (line.target ->> 'customer_id')::uuid and sap_customer_number is null;
      update academy_v2.setup_import_rows set decision = 'applied', before = now_value, written = jsonb_build_object('sap_customer_number', line.value ->> 'sap_customer_number') where id = line.id;
    end if;
    applied := applied + 1;
  end loop;

  if applied > 0 then
    update academy_v2.setup_import_batches set status = 'applied', applied_by = actor, applied_at = now() where id = p_batch;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'setup_import.applied', 'setup_import', p_batch::text, jsonb_build_object('kind', batch.kind, 'applied', applied, 'stale', stale));
  end if;
  return jsonb_build_object('applied', applied, 'stale', stale);
end;
$$;

-- Takes back what an import recorded, row by row, where the record still is what the import wrote.
create function academy_v2_private.rollback_setup_import(p_batch uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch academy_v2.setup_import_batches%rowtype;
  line academy_v2.setup_import_rows%rowtype;
  restored integer := 0;
  kept integer := 0;
  touched integer;
begin
  select * into batch from academy_v2.setup_import_batches where id = p_batch for update;
  if batch.id is null then raise exception 'Import not found' using errcode = 'P0002'; end if;
  if actor is null or not academy_v2_private.can_import_setup(batch.kind) then raise exception 'Your access does not allow this import' using errcode = '42501'; end if;
  if batch.status <> 'applied' then raise exception 'Only a recorded import is rolled back' using errcode = '23514'; end if;

  for line in select * from academy_v2.setup_import_rows where batch_id = p_batch and decision = 'applied' order by row_number desc for update loop
    touched := 0;
    if batch.kind = 'trainer_qualifications' then
      if coalesce((line.before ->> 'exists')::boolean, false) then
        update academy_v2.trainer_courses set qualified_until = (line.before ->> 'qualified_until')::date, is_active = (line.before ->> 'is_active')::boolean
        where id = (line.written ->> 'id')::uuid and is_active and qualified_until is not distinct from (line.written ->> 'qualified_until')::date;
      else
        -- The qualification did not exist before. It is switched off, not deleted, so the history stays.
        update academy_v2.trainer_courses set is_active = false
        where id = (line.written ->> 'id')::uuid and is_active and qualified_until is not distinct from (line.written ->> 'qualified_until')::date;
      end if;
      get diagnostics touched = row_count;
    elsif batch.kind = 'course_prices' then
      update academy_v2.course_prices set is_active = false where id = (line.written ->> 'id')::uuid and is_active;
      get diagnostics touched = row_count;
      if touched > 0 and line.before ->> 'id' is not null then
        update academy_v2.course_prices set is_active = true where id = (line.before ->> 'id')::uuid;
      end if;
    else
      update academy_v2.customers set sap_customer_number = null
      where id = (line.target ->> 'customer_id')::uuid and sap_customer_number = line.written ->> 'sap_customer_number';
      get diagnostics touched = row_count;
    end if;
    if touched > 0 then
      update academy_v2.setup_import_rows set decision = 'rolled_back' where id = line.id;
      restored := restored + 1;
    else
      update academy_v2.setup_import_rows set decision = 'kept', message = 'Changed after the import. The later value was kept.' where id = line.id;
      kept := kept + 1;
    end if;
  end loop;
  update academy_v2.setup_import_batches set status = 'rolled_back', rolled_back_by = actor, rolled_back_at = now() where id = p_batch;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'setup_import.rolled_back', 'setup_import', p_batch::text, jsonb_build_object('kind', batch.kind, 'restored', restored, 'kept', kept));
  return jsonb_build_object('restored', restored, 'kept', kept);
end;
$$;

revoke all on function academy_v2_private.create_setup_import(text, text, text, jsonb) from public, anon;
revoke all on function academy_v2_private.apply_setup_import(uuid, bigint[]) from public, anon;
revoke all on function academy_v2_private.rollback_setup_import(uuid) from public, anon;
grant execute on function academy_v2_private.create_setup_import(text, text, text, jsonb) to authenticated;
grant execute on function academy_v2_private.apply_setup_import(uuid, bigint[]) to authenticated;
grant execute on function academy_v2_private.rollback_setup_import(uuid) to authenticated;

create function academy_v2.create_setup_import(p_kind text, p_file_name text, p_file_hash text, p_rows jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.create_setup_import(p_kind, p_file_name, p_file_hash, p_rows); $$;
create function academy_v2.apply_setup_import(p_batch uuid, p_rows bigint[])
returns jsonb language sql security invoker set search_path = ''
as $$ select academy_v2_private.apply_setup_import(p_batch, p_rows); $$;
create function academy_v2.rollback_setup_import(p_batch uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select academy_v2_private.rollback_setup_import(p_batch); $$;
revoke all on function academy_v2.create_setup_import(text, text, text, jsonb) from public, anon;
revoke all on function academy_v2.apply_setup_import(uuid, bigint[]) from public, anon;
revoke all on function academy_v2.rollback_setup_import(uuid) from public, anon;
grant execute on function academy_v2.create_setup_import(text, text, text, jsonb) to authenticated;
grant execute on function academy_v2.apply_setup_import(uuid, bigint[]) to authenticated;
grant execute on function academy_v2.rollback_setup_import(uuid) to authenticated;
