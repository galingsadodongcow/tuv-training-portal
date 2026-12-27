-- Wave 13L: Setup, audit trail and notification faults found while the user manuals were written.
-- Additive: one trigger, one new read function, three replaced function bodies. No row is changed or deleted.
-- Rollback: drop trigger categories_audit, drop function academy_v2.audit_references and its private twin, and run the
-- earlier bodies of notify and create_delegation (20261227220000, 20261227210000) and apply_setup_import (20261227060000) again.

-- 1. S15: categories leave an entry in the audit trail, as every other Setup record does.
create trigger categories_audit after insert or update on academy_v2.categories
  for each row execute function academy_v2_private.audit_master_data_change('category');

-- 2. S14: the number and name of records that the audit pages do not read directly. Only for the roles of the audit trail,
-- and a participant only where the role opens the session.
create function academy_v2_private.audit_references(p_ids text[], p_setup_number bigint)
returns table (id text, reference text)
language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not academy_v2_private.has_role(array['administrator', 'auditor']::text[]) then
    raise exception 'Your access does not allow this action' using errcode = '42501';
  end if;
  return query
    select p.id::text, 'PAR-' || lpad(p.participant_number::text, 5, '0') || ' ' || p.full_name
    from academy_v2.participants p
    where p.id::text = any(p_ids[1:500]) and academy_v2_private.can_view_session(p.session_id)
    union all
    select b.id::text, 'SET-' || lpad(b.batch_number::text, 5, '0')
    from academy_v2.setup_import_batches b
    where b.id::text = any(p_ids[1:500]) or b.batch_number = p_setup_number;
end;
$function$;
create function academy_v2.audit_references(p_ids text[], p_setup_number bigint default null)
returns table (id text, reference text)
language sql stable set search_path to ''
as $function$ select * from academy_v2_private.audit_references(p_ids, p_setup_number) $function$;
revoke all on function academy_v2_private.audit_references(text[], bigint) from public, anon;
revoke all on function academy_v2.audit_references(text[], bigint) from public, anon;
grant execute on function academy_v2_private.audit_references(text[], bigint) to authenticated;
grant execute on function academy_v2.audit_references(text[], bigint) to authenticated;

-- 3. H3: a covering colleague reads whose work arrives, not "assigned to you".
CREATE OR REPLACE FUNCTION academy_v2_private.notify(p_recipients uuid[], p_kind text, p_title text, p_detail text, p_href text, p_key text, p_cover text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  with wanted as (
    select unnest(p_recipients) as id, null::text as covers
    union
    select d.delegate_id, (select o.full_name from academy_v2.profiles o where o.id = d.owner_id) from academy_v2.delegations d
    where p_cover is not null and d.scope = p_cover and d.owner_id = any(p_recipients) and d.ended_at is null and today between d.starts_on and d.ends_on
  ), people as (
    -- The own line wins over the line of a cover. A cover for two people names one of them.
    select distinct on (p.id) p.id,
      case when w.covers is null then p_title else replace(p_title, ' to you', ' to ' || w.covers) end as title,
      case when w.covers is null then nullif(btrim(p_detail), '') else concat_ws('. ', 'You cover for ' || w.covers, nullif(btrim(p_detail), '')) end as detail,
      coalesce(s.in_app, true) as in_app, coalesce(s.email, 'off') as email
    from wanted w join academy_v2.profiles p on p.id = w.id and p.is_active and p.id is distinct from actor
    left join academy_v2.notification_preferences s on s.profile_id = p.id and s.kind = p_kind
    order by p.id, w.covers nulls first
  ), written as (
    insert into academy_v2.notifications as n (recipient_id, kind, title, detail, href, dedupe_key)
    select id, p_kind, left(title, 200), left(detail, 500), p_href, p_key from people where in_app
    on conflict (recipient_id, dedupe_key) where closed_at is null
    do update set title = excluded.title, detail = excluded.detail, href = excluded.href, created_at = now(), read_at = null
    returning 1
  )
  insert into academy_v2.email_outbox(recipient_id, mode, subject, body)
  select id, 'each', left(title, 200), concat_ws(E'\n', detail, p_href) from people where email = 'each';
exception when others then
  raise warning 'notification not written: %', sqlerrm;
end;
$function$;

-- 4. H8: a planned cover tells the covering colleague.
CREATE OR REPLACE FUNCTION academy_v2_private.create_delegation(p_owner uuid, p_delegate uuid, p_scope text, p_starts date, p_ends date, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- H8: the covering colleague learns of the plan at once. The absent person hears of it when somebody else planned it.
  perform academy_v2_private.notify(array[p_delegate], case p_scope when 'approvals' then 'approval' when 'marketing' then 'marketing' else 'assignment' end,
    'You cover for ' || (select full_name from academy_v2.profiles where id = p_owner),
    concat_ws('. ', 'Work: ' || p_scope, to_char(p_starts, 'DD Mon YYYY') || ' to ' || to_char(p_ends, 'DD Mon YYYY')), '/absence', 'delegation:' || new_id);
  perform academy_v2_private.notify(array[p_owner], case p_scope when 'approvals' then 'approval' when 'marketing' then 'marketing' else 'assignment' end,
    (select full_name from academy_v2.profiles where id = p_delegate) || ' covers for you',
    concat_ws('. ', 'Work: ' || p_scope, to_char(p_starts, 'DD Mon YYYY') || ' to ' || to_char(p_ends, 'DD Mon YYYY')), '/absence', 'delegation:' || new_id);
  return new_id;
end;
$function$;

-- 5. S2: the second lock against a price that starts later.
CREATE OR REPLACE FUNCTION academy_v2_private.apply_setup_import(p_batch uuid, p_rows bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'Asia/Manila'
AS $function$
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
    -- S2: a recorded price counts at once, so a price of a later day waits for that day.
    if batch.kind = 'course_prices' and (line.value ->> 'effective_from')::date > academy_v2_private.manila_today() then
      update academy_v2.setup_import_rows set decision = 'stale', message = 'This price starts on ' || (line.value ->> 'effective_from') || '. Load the file again on that day.' where id = line.id;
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
$function$;
