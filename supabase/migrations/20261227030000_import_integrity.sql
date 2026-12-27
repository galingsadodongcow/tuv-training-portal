-- Import integrity. Additive: new columns, wider checks, replaced function bodies. No table or column is dropped.
--
-- 1. Publication has three states. A file without a publication value never switches a live record off.
-- 2. A value the file does not hold stays unverified. The portal's own value is never recorded as checked from outside.
-- 3. A row that disagrees with the portal (identifier, date, time, delivery mode) waits for a person's decision.
-- 4. Rows are recorded by selection. A deactivation needs its own confirmation.
-- 5. A row whose portal record changed after the preview is left out. A rollback leaves later changes alone.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Webshop records: publication state and the fields a check covered
-- ---------------------------------------------------------------------------------------------------------

alter table academy_v2.course_webshop
  add column publication_state text check (publication_state in ('published', 'unpublished', 'unknown')),
  add column verified_fields text[],
  add column unverified_fields text[],
  add column verification_batch_id uuid references academy_v2.import_batches(id) on delete set null;

alter table academy_v2.session_webshop
  add column publication_state text check (publication_state in ('published', 'unpublished', 'unknown')),
  add column verified_fields text[],
  add column unverified_fields text[],
  add column verification_batch_id uuid references academy_v2.import_batches(id) on delete set null;

-- 'external_partial': read from an export file, with at least one required field missing in the file.
alter table academy_v2.course_webshop drop constraint if exists course_webshop_verification_method_check;
alter table academy_v2.course_webshop add constraint course_webshop_verification_method_check
  check (verification_method in ('manual', 'external', 'external_partial'));
alter table academy_v2.session_webshop drop constraint if exists session_webshop_verification_method_check;
alter table academy_v2.session_webshop add constraint session_webshop_verification_method_check
  check (verification_method in ('manual', 'external', 'external_partial'));

-- Keeps the publication state in step with the live flag for records a person edits by hand,
-- and clears the field lists when a check by hand replaces a check from a file.
create function academy_v2_private.webshop_publication_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_live then
    new.publication_state := 'published';
  elsif tg_op = 'UPDATE' and old.is_live and new.publication_state is not distinct from old.publication_state then
    -- A person switched a live record off: a stated value, not a missing one.
    new.publication_state := 'unpublished';
  end if;
  if tg_op = 'UPDATE' and (new.verification_method is null or new.verification_method = 'manual')
     and (new.verification_method is distinct from old.verification_method or new.last_verified_at is distinct from old.last_verified_at) then
    new.verified_fields := null;
    new.unverified_fields := null;
    new.verification_batch_id := null;
  end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.webshop_publication_state() from public, anon, authenticated;
create trigger course_webshop_publication_state before insert or update on academy_v2.course_webshop
for each row execute function academy_v2_private.webshop_publication_state();
create trigger session_webshop_publication_state before insert or update on academy_v2.session_webshop
for each row execute function academy_v2_private.webshop_publication_state();

-- ---------------------------------------------------------------------------------------------------------
-- 2. Import rows: what each row proposes, what it checked, and a person's decision on a conflict
-- ---------------------------------------------------------------------------------------------------------

alter table academy_v2.import_batches
  add column file_hash text check (file_hash is null or file_hash ~ '^[0-9a-f]{64}$');
create index import_batches_hash_idx on academy_v2.import_batches(kind, file_hash) where file_hash is not null;

alter table academy_v2.import_rows drop constraint if exists import_rows_match_status_check;
alter table academy_v2.import_rows add constraint import_rows_match_status_check
  check (match_status in ('matched', 'unchanged', 'unmatched', 'ambiguous', 'duplicate', 'invalid', 'review', 'deactivation'));

alter table academy_v2.import_rows
  add column action text check (action in ('create', 'update', 'deactivate', 'none')),
  add column flags text[] not null default '{}',
  add column changes jsonb check (changes is null or jsonb_typeof(changes) = 'array'),
  add column verified_fields text[],
  add column unverified_fields text[],
  -- The portal record as the preview saw it. A different record at recording time means the preview is out of date.
  add column expected jsonb,
  add column candidates jsonb check (candidates is null or jsonb_typeof(candidates) = 'array'),
  add column resolution text check (resolution in ('confirm_mapping', 'select_record', 'keep_portal', 'reject_match')),
  add column resolution_reason text check (resolution_reason is null or char_length(btrim(resolution_reason)) between 3 and 500),
  add column resolved_by uuid references academy_v2.profiles(id) on delete set null,
  add column resolved_at timestamptz,
  add column stale boolean not null default false,
  -- The portal record right after this row was recorded, so a rollback sees a later change.
  add column after jsonb,
  add column revert_note text,
  add constraint import_rows_resolved_check check (resolution is null or (resolution_reason is not null and resolved_at is not null));

create function academy_v2_private.create_import_preview(p_kind text, p_file_name text, p_file_hash text, p_rows jsonb, p_summary jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch_id uuid;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 20000 then
    raise exception 'The file holds too many rows' using errcode = '23514';
  end if;
  insert into academy_v2.import_batches(kind, file_name, file_hash, total_rows, summary, created_by)
  values (p_kind, left(btrim(p_file_name), 200), nullif(p_file_hash, ''), jsonb_array_length(p_rows), coalesce(p_summary, '{}'::jsonb), actor)
  returning id into batch_id;
  insert into academy_v2.import_rows(batch_id, row_number, external_id, payload, match_status, course_id, session_id, message,
    action, flags, changes, verified_fields, unverified_fields, expected, candidates)
  select batch_id, (r ->> 'row_number')::integer, nullif(r ->> 'external_id', ''), coalesce(r -> 'payload', '{}'::jsonb), r ->> 'match_status',
    (select c.id from academy_v2.courses c where c.id = nullif(r ->> 'course_id', '')::uuid),
    (select s.id from academy_v2.sessions s where s.id = nullif(r ->> 'session_id', '')::uuid),
    left(r ->> 'message', 500),
    nullif(r ->> 'action', ''),
    coalesce(array(select jsonb_array_elements_text(case when jsonb_typeof(r -> 'flags') = 'array' then r -> 'flags' else '[]'::jsonb end)), '{}'),
    case when jsonb_typeof(r -> 'changes') = 'array' then r -> 'changes' end,
    case when jsonb_typeof(r -> 'verified_fields') = 'array' then array(select jsonb_array_elements_text(r -> 'verified_fields')) end,
    case when jsonb_typeof(r -> 'unverified_fields') = 'array' then array(select jsonb_array_elements_text(r -> 'unverified_fields')) end,
    case when jsonb_typeof(r -> 'expected') = 'object' then r -> 'expected' end,
    case when jsonb_typeof(r -> 'candidates') = 'array' then r -> 'candidates' end
  from jsonb_array_elements(p_rows) r;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'import.previewed', 'import_batch', batch_id::text, jsonb_build_object('kind', p_kind, 'rows', jsonb_array_length(p_rows)));
  return batch_id;
end;
$$;

-- A person's decision on a row that disagrees with the portal or fits several records. Always with a reason, always audited.
create function academy_v2_private.resolve_import_row(p_row_id bigint, p_resolution text, p_reason text, p_target uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  item academy_v2.import_rows%rowtype;
  batch academy_v2.import_batches%rowtype;
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into item from academy_v2.import_rows where id = p_row_id for update;
  if item.id is null then raise exception 'Row not found' using errcode = 'P0002'; end if;
  select * into batch from academy_v2.import_batches where id = item.batch_id;
  if batch.status = 'reverted' then raise exception 'This import was rolled back' using errcode = '23514'; end if;
  if item.applied then raise exception 'This row is already recorded' using errcode = '23514'; end if;
  if item.match_status not in ('review', 'ambiguous') then raise exception 'This row needs no decision' using errcode = '23514'; end if;
  if reason is null or char_length(reason) < 3 then raise exception 'Give the reason for this decision' using errcode = '23514'; end if;
  if p_resolution not in ('confirm_mapping', 'select_record', 'keep_portal', 'reject_match') then
    raise exception 'Unknown decision' using errcode = '23514';
  end if;
  if p_resolution = 'confirm_mapping' and (item.match_status <> 'review' or coalesce(item.course_id, item.session_id) is null) then
    raise exception 'Choose the portal record first' using errcode = '23514';
  end if;
  if p_resolution = 'select_record' then
    if item.match_status <> 'ambiguous' or p_target is null
       or not exists (select 1 from jsonb_array_elements(coalesce(item.candidates, '[]'::jsonb)) c where c ->> 'id' = p_target::text) then
      raise exception 'Choose one of the listed portal records' using errcode = '23514';
    end if;
    if batch.kind = 'pimcore_products' then
      update academy_v2.import_rows set course_id = p_target where id = item.id;
    else
      update academy_v2.import_rows set session_id = p_target, course_id = (select s.course_id from academy_v2.sessions s where s.id = p_target) where id = item.id;
    end if;
  end if;
  update academy_v2.import_rows
  set resolution = p_resolution, resolution_reason = left(reason, 500), resolved_by = actor, resolved_at = now()
  where id = item.id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'import.row_resolved', 'import_batch', item.batch_id::text, left(reason, 500),
    jsonb_build_object('row_number', item.row_number, 'resolution', p_resolution, 'target', p_target));
end;
$$;

-- Records rows of a batch. p_row_ids null: every row that is ready. Rules the database itself keeps:
--   a row is recorded only when it matched, or a person confirmed its mapping
--   an identifier on record is replaced only after that confirmation
--   a file without a publication value leaves the live flag as it is
--   a live record is switched off only with p_confirm_deactivations
--   the start time is recorded only when the file holds one
--   a portal record that changed after the preview is left out and the row is marked out of date
create function academy_v2_private.apply_import_rows(p_batch_id uuid, p_row_ids bigint[], p_confirm_deactivations boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch academy_v2.import_batches%rowtype;
  item academy_v2.import_rows%rowtype;
  cw academy_v2.course_webshop%rowtype;
  sw academy_v2.session_webshop%rowtype;
  sess record;
  evidence text;
  pub boolean;
  confirmed boolean;
  live boolean;
  state text;
  method text;
  listed timestamptz;
  vf text[];
  uf text[];
  drop_fields text[];
  required text[];
  applied_count integer := 0;
  stale_count integer := 0;
  held_count integer := 0;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into batch from academy_v2.import_batches where id = p_batch_id for update;
  if batch.id is null then raise exception 'Import not found' using errcode = 'P0002'; end if;
  if batch.status = 'reverted' then raise exception 'This import was rolled back' using errcode = '23514'; end if;
  evidence := format('Import %s, file %s', 'IMP-' || lpad(batch.batch_number::text, 5, '0'), batch.file_name);

  for item in
    select * from academy_v2.import_rows
    where batch_id = p_batch_id and not applied and not stale and (p_row_ids is null or id = any(p_row_ids))
    order by row_number
  loop
    confirmed := coalesce(item.resolution in ('confirm_mapping', 'select_record'), false);
    if not (item.match_status in ('matched', 'deactivation') or (item.match_status in ('review', 'ambiguous') and confirmed)) then
      held_count := held_count + 1; continue;
    end if;
    pub := case when jsonb_typeof(item.payload -> 'published') = 'boolean' then (item.payload ->> 'published')::boolean end;
    vf := coalesce(item.verified_fields, '{}');
    uf := coalesce(item.unverified_fields, '{}');
    drop_fields := '{}';

    if batch.kind = 'pimcore_products' and item.course_id is not null and item.external_id is not null then
      cw := null;
      select * into cw from academy_v2.course_webshop where course_id = item.course_id for update;
      if item.expected is not null and (cw.pimcore_id is distinct from (item.expected ->> 'external_id')
         or coalesce(cw.is_live, false) is distinct from coalesce((item.expected ->> 'is_live')::boolean, false)) then
        update academy_v2.import_rows set stale = true, message = left('The portal record changed after this file was read. Read the file again. ' || coalesce(message, ''), 500) where id = item.id;
        stale_count := stale_count + 1; continue;
      end if;
      if not confirmed and ((cw.pimcore_id is not null and cw.pimcore_id <> item.external_id)
         or exists (select 1 from academy_v2.course_webshop o where o.pimcore_id = item.external_id and o.course_id <> item.course_id)) then
        held_count := held_count + 1; continue;
      end if;
      if coalesce(cw.is_live, false) and pub is false and not coalesce(p_confirm_deactivations, false) then
        held_count := held_count + 1; continue;
      end if;
      live := case when pub is null then coalesce(cw.is_live, false) else pub end;
      state := case when pub is null then coalesce(cw.publication_state, case when coalesce(cw.is_live, false) then 'published' else 'unknown' end) when pub then 'published' else 'unpublished' end;
      if pub is null then drop_fields := drop_fields || 'publication_status'::text; end if;
      required := array['course_identity', 'external_product_id', 'publication_status'];
      vf := array(select f from unnest(vf) f where f <> all(drop_fields));
      uf := array(select distinct f from unnest(uf || drop_fields) f);
      method := case when required <@ vf then 'external' else 'external_partial' end;
      update academy_v2.import_rows set applied = true, previous = case when cw.course_id is null then null else to_jsonb(cw) end where id = item.id;
      insert into academy_v2.course_webshop(course_id, pimcore_id, is_live, publication_state, updated_by, last_verified_at, verified_by, verification_method, verification_evidence, verified_fields, unverified_fields, verification_batch_id)
      values (item.course_id, item.external_id, live, state, actor, batch.created_at, actor, method, evidence, vf, uf, batch.id)
      on conflict (course_id) do update
      set pimcore_id = excluded.pimcore_id, is_live = excluded.is_live, publication_state = excluded.publication_state, updated_by = actor, updated_at = now(),
          last_verified_at = excluded.last_verified_at, verified_by = actor, verification_method = excluded.verification_method, verification_evidence = excluded.verification_evidence,
          verified_fields = excluded.verified_fields, unverified_fields = excluded.unverified_fields, verification_batch_id = excluded.verification_batch_id;
      update academy_v2.import_rows set after = (select to_jsonb(w) from academy_v2.course_webshop w where w.course_id = item.course_id) where id = item.id;
      applied_count := applied_count + 1;

    elsif batch.kind = 'docebo_sessions' and item.session_id is not null and item.external_id is not null then
      sw := null;
      select * into sw from academy_v2.session_webshop where session_id = item.session_id for update;
      select s.starts_at into sess from academy_v2.sessions s where s.id = item.session_id;
      if item.expected is not null and (sw.docebo_id is distinct from (item.expected ->> 'external_id')
         or coalesce(sw.is_live, false) is distinct from coalesce((item.expected ->> 'is_live')::boolean, false)
         or sess.starts_at is distinct from (item.expected ->> 'starts_at')::timestamptz) then
        update academy_v2.import_rows set stale = true, message = left('The portal record changed after this file was read. Read the file again. ' || coalesce(message, ''), 500) where id = item.id;
        stale_count := stale_count + 1; continue;
      end if;
      if not confirmed and ((sw.docebo_id is not null and sw.docebo_id <> item.external_id)
         or exists (select 1 from academy_v2.session_webshop o where o.docebo_id = item.external_id and o.session_id <> item.session_id)) then
        held_count := held_count + 1; continue;
      end if;
      if coalesce(sw.is_live, false) and pub is false and not coalesce(p_confirm_deactivations, false) then
        held_count := held_count + 1; continue;
      end if;
      -- The start time comes from the file or stays as it was. The portal's own start is never written here.
      listed := case when nullif(item.payload ->> 'start_time', '') is not null then nullif(item.payload ->> 'starts_at', '')::timestamptz end;
      if listed is null then drop_fields := drop_fields || 'start_time'::text; end if;
      listed := coalesce(listed, sw.listed_starts_at);
      live := case when pub is null then coalesce(sw.is_live, false) when pub then listed is not null else false end;
      state := case when pub is null then coalesce(sw.publication_state, case when coalesce(sw.is_live, false) then 'published' else 'unknown' end) when pub then 'published' else 'unpublished' end;
      if pub is null then drop_fields := drop_fields || 'publication_status'::text; end if;
      required := array['course_identity', 'external_session_id', 'training_date', 'start_time', 'delivery_mode', 'publication_status'];
      vf := array(select f from unnest(vf) f where f <> all(drop_fields));
      uf := array(select distinct f from unnest(uf || drop_fields) f);
      method := case when required <@ vf then 'external' else 'external_partial' end;
      update academy_v2.import_rows set applied = true, previous = case when sw.session_id is null then null else to_jsonb(sw) end where id = item.id;
      insert into academy_v2.session_webshop(session_id, docebo_id, is_live, listed_starts_at, webshop_url, publication_state, updated_by, last_verified_at, verified_by, verification_method, verification_evidence, verified_fields, unverified_fields, verification_batch_id)
      values (item.session_id, item.external_id, live, listed, nullif(item.payload ->> 'url', ''), state, actor, batch.created_at, actor, method, evidence, vf, uf, batch.id)
      on conflict (session_id) do update
      set docebo_id = excluded.docebo_id, is_live = excluded.is_live, listed_starts_at = excluded.listed_starts_at, publication_state = excluded.publication_state,
          webshop_url = coalesce(excluded.webshop_url, academy_v2.session_webshop.webshop_url), updated_by = actor, updated_at = now(),
          last_verified_at = excluded.last_verified_at, verified_by = actor, verification_method = excluded.verification_method, verification_evidence = excluded.verification_evidence,
          verified_fields = excluded.verified_fields, unverified_fields = excluded.unverified_fields, verification_batch_id = excluded.verification_batch_id;
      update academy_v2.import_rows set after = (select to_jsonb(w) from academy_v2.session_webshop w where w.session_id = item.session_id) where id = item.id;
      applied_count := applied_count + 1;
    else
      held_count := held_count + 1;
    end if;
  end loop;

  if applied_count > 0 then
    update academy_v2.import_batches set status = 'applied', applied_by = actor, applied_at = now() where id = p_batch_id;
  end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'import.applied', 'import_batch', p_batch_id::text,
    jsonb_build_object('kind', batch.kind, 'applied_rows', applied_count, 'out_of_date_rows', stale_count, 'held_rows', held_count, 'deactivations_confirmed', coalesce(p_confirm_deactivations, false)));
  return jsonb_build_object('applied', applied_count, 'stale', stale_count, 'held', held_count);
end;
$$;

-- The earlier entry point now follows the same rules: every ready row, no deactivation.
create or replace function academy_v2_private.apply_import_batch(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  return (academy_v2_private.apply_import_rows(p_batch_id, null, false) ->> 'applied')::integer;
end;
$$;

-- Puts back what each recorded row replaced. A record that changed after the import stays as it is, and the row says so.
create or replace function academy_v2_private.revert_import_batch(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch academy_v2.import_batches%rowtype;
  item academy_v2.import_rows%rowtype;
  cw academy_v2.course_webshop%rowtype;
  sw academy_v2.session_webshop%rowtype;
  evidence text;
  untouched boolean;
  restored integer := 0;
  kept integer := 0;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into batch from academy_v2.import_batches where id = p_batch_id for update;
  if batch.id is null then raise exception 'Import not found' using errcode = 'P0002'; end if;
  if batch.status <> 'applied' then raise exception 'Only an applied import is rolled back' using errcode = '23514'; end if;
  evidence := format('Import %s, file %s', 'IMP-' || lpad(batch.batch_number::text, 5, '0'), batch.file_name);

  for item in select * from academy_v2.import_rows where batch_id = p_batch_id and applied order by row_number loop
    untouched := false;
    if batch.kind = 'pimcore_products' then
      cw := null;
      select * into cw from academy_v2.course_webshop where course_id = item.course_id for update;
      untouched := cw.course_id is not null and cw.verification_evidence = evidence and (item.after is null or (
        cw.pimcore_id is not distinct from (item.after ->> 'pimcore_id') and cw.is_live is not distinct from (item.after ->> 'is_live')::boolean
        and cw.last_verified_at is not distinct from (item.after ->> 'last_verified_at')::timestamptz
        and cw.discrepancy_status is not distinct from (item.after ->> 'discrepancy_status')));
      if untouched and item.previous is null then
        delete from academy_v2.course_webshop where course_id = item.course_id;
      elsif untouched then
        update academy_v2.course_webshop w
        set pimcore_id = item.previous ->> 'pimcore_id', is_live = (item.previous ->> 'is_live')::boolean, publication_state = item.previous ->> 'publication_state',
            last_verified_at = (item.previous ->> 'last_verified_at')::timestamptz, verified_by = (item.previous ->> 'verified_by')::uuid,
            verification_method = item.previous ->> 'verification_method', verification_evidence = item.previous ->> 'verification_evidence',
            verified_fields = case when jsonb_typeof(item.previous -> 'verified_fields') = 'array' then array(select jsonb_array_elements_text(item.previous -> 'verified_fields')) end,
            unverified_fields = case when jsonb_typeof(item.previous -> 'unverified_fields') = 'array' then array(select jsonb_array_elements_text(item.previous -> 'unverified_fields')) end,
            verification_batch_id = (select b.id from academy_v2.import_batches b where b.id = nullif(item.previous ->> 'verification_batch_id', '')::uuid),
            updated_by = actor, updated_at = now()
        where w.course_id = item.course_id;
      end if;
    else
      sw := null;
      select * into sw from academy_v2.session_webshop where session_id = item.session_id for update;
      untouched := sw.session_id is not null and sw.verification_evidence = evidence and (item.after is null or (
        sw.docebo_id is not distinct from (item.after ->> 'docebo_id') and sw.is_live is not distinct from (item.after ->> 'is_live')::boolean
        and sw.listed_starts_at is not distinct from (item.after ->> 'listed_starts_at')::timestamptz
        and sw.webshop_url is not distinct from (item.after ->> 'webshop_url')
        and sw.last_verified_at is not distinct from (item.after ->> 'last_verified_at')::timestamptz
        and sw.discrepancy_status is not distinct from (item.after ->> 'discrepancy_status')));
      if untouched and item.previous is null then
        delete from academy_v2.session_webshop where session_id = item.session_id;
      elsif untouched then
        update academy_v2.session_webshop w
        set docebo_id = item.previous ->> 'docebo_id', is_live = (item.previous ->> 'is_live')::boolean, publication_state = item.previous ->> 'publication_state',
            listed_starts_at = (item.previous ->> 'listed_starts_at')::timestamptz, webshop_url = item.previous ->> 'webshop_url',
            last_verified_at = (item.previous ->> 'last_verified_at')::timestamptz, verified_by = (item.previous ->> 'verified_by')::uuid,
            verification_method = item.previous ->> 'verification_method', verification_evidence = item.previous ->> 'verification_evidence',
            verified_fields = case when jsonb_typeof(item.previous -> 'verified_fields') = 'array' then array(select jsonb_array_elements_text(item.previous -> 'verified_fields')) end,
            unverified_fields = case when jsonb_typeof(item.previous -> 'unverified_fields') = 'array' then array(select jsonb_array_elements_text(item.previous -> 'unverified_fields')) end,
            verification_batch_id = (select b.id from academy_v2.import_batches b where b.id = nullif(item.previous ->> 'verification_batch_id', '')::uuid),
            updated_by = actor, updated_at = now()
        where w.session_id = item.session_id;
      end if;
    end if;
    if untouched then
      restored := restored + 1;
      update academy_v2.import_rows set revert_note = 'Put back.' where id = item.id;
    else
      kept := kept + 1;
      update academy_v2.import_rows set revert_note = 'Changed after the import. Left as it is.' where id = item.id;
    end if;
  end loop;

  update academy_v2.import_batches set status = 'reverted', reverted_by = actor, reverted_at = now() where id = p_batch_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'import.reverted', 'import_batch', p_batch_id::text, jsonb_build_object('kind', batch.kind, 'restored_rows', restored, 'kept_rows', kept));
  return restored;
end;
$$;

revoke all on function academy_v2_private.create_import_preview(text, text, text, jsonb, jsonb) from public, anon;
revoke all on function academy_v2_private.resolve_import_row(bigint, text, text, uuid) from public, anon;
revoke all on function academy_v2_private.apply_import_rows(uuid, bigint[], boolean) from public, anon;
grant execute on function academy_v2_private.create_import_preview(text, text, text, jsonb, jsonb) to authenticated;
grant execute on function academy_v2_private.resolve_import_row(bigint, text, text, uuid) to authenticated;
grant execute on function academy_v2_private.apply_import_rows(uuid, bigint[], boolean) to authenticated;

create function academy_v2.create_import_preview(p_kind text, p_file_name text, p_file_hash text, p_rows jsonb, p_summary jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.create_import_preview(p_kind, p_file_name, p_file_hash, p_rows, p_summary); $$;
create function academy_v2.resolve_import_row(p_row_id bigint, p_resolution text, p_reason text, p_target uuid default null)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.resolve_import_row(p_row_id, p_resolution, p_reason, p_target); $$;
create function academy_v2.apply_import_rows(p_batch_id uuid, p_row_ids bigint[], p_confirm_deactivations boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select academy_v2_private.apply_import_rows(p_batch_id, p_row_ids, p_confirm_deactivations); $$;
revoke all on function academy_v2.create_import_preview(text, text, text, jsonb, jsonb) from public, anon;
revoke all on function academy_v2.resolve_import_row(bigint, text, text, uuid) from public, anon;
revoke all on function academy_v2.apply_import_rows(uuid, bigint[], boolean) from public, anon;
grant execute on function academy_v2.create_import_preview(text, text, text, jsonb, jsonb) to authenticated;
grant execute on function academy_v2.resolve_import_row(bigint, text, text, uuid) to authenticated;
grant execute on function academy_v2.apply_import_rows(uuid, bigint[], boolean) to authenticated;

comment on column academy_v2.session_webshop.publication_state is 'published, unpublished or unknown. Empty on records made before this column: read the live flag';
comment on column academy_v2.session_webshop.unverified_fields is 'Fields the last export file did not hold. They stay unverified';
