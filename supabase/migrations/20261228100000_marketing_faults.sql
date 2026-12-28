-- Wave 13K: Marketing faults found while the user manuals were written. Additive.
-- One read rule, one generated column and one function are new. Two function bodies are replaced.
-- No existing record changes its content.

-- 1. M1: a session that is recorded live stays visible to Marketing after Operations withdraws it from sale.
-- Without this the listing stays on the webshop and nobody in Marketing sees it. Read only, public sessions only,
-- and only while the listing is recorded live.
create policy sessions_marketing_live_read on academy_v2.sessions
for select to authenticated
using (
  offering_type = 'public'
  and (select academy_v2_private.is_marketing())
  and id in (select w.session_id from academy_v2.session_webshop w where w.is_live)
);

-- 2. M21: priority in its order of urgency, for sorting.
alter table academy_v2.marketing_requests
  add column priority_rank smallint generated always as (
    case priority when 'critical' then 1 when 'high' then 2 when 'normal' then 3 else 4 end
  ) stored;
comment on column academy_v2.marketing_requests.priority_rank is 'Order of the priority, 1 is the most urgent. Computed.';

-- 3. M11: the person who asked answers the open question. The work goes back to Marketing.
create function academy_v2_private.answer_marketing_request(p_request_id uuid, p_version integer, p_answer text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.marketing_requests%rowtype;
  answer text := nullif(btrim(p_answer), '');
  next_status text;
  marketers uuid[];
begin
  select * into request_row from academy_v2.marketing_requests where id = p_request_id for update;
  if actor is null or request_row.id is null or request_row.requested_by is distinct from actor or request_row.origin <> 'person'
    or not exists (select 1 from academy_v2.profiles p where p.id = actor and p.is_active and p.role <> 'auditor') then
    raise exception 'Request not found or access denied' using errcode = '42501';
  end if;
  if request_row.version is distinct from p_version then
    raise exception 'This request changed after you opened the page. Review it again' using errcode = '23514';
  end if;
  if request_row.status <> 'awaiting_info' then
    raise exception 'Marketing does not wait for information on this request' using errcode = '23514';
  end if;
  if answer is null or char_length(answer) < 5 or char_length(answer) > 1000 then
    raise exception 'Write the answer in 5 to 1000 characters' using errcode = '23514';
  end if;
  next_status := case when request_row.assigned_to is null then 'new' else 'in_progress' end;
  update academy_v2.marketing_requests set status = next_status, version = version + 1 where id = p_request_id;
  insert into academy_v2.marketing_request_activity(request_id, actor_id, action, from_value, to_value, note)
  values (p_request_id, actor, 'answer', request_row.status, next_status, answer);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'marketing_request.answered', 'marketing_request', p_request_id::text, answer,
    jsonb_build_object('from_status', request_row.status, 'to_status', next_status));
  -- A notification that fails never blocks the answer.
  begin
    perform academy_v2_private.notify_close('marketing-answer:' || p_request_id);
    marketers := case when request_row.assigned_to is null then academy_v2_private.notify_marketing() else array[request_row.assigned_to] end;
    perform academy_v2_private.notify(marketers, 'marketing', 'MKT-' || lpad(request_row.request_number::text, 5, '0') || ' has an answer',
      left(concat_ws('. ', request_row.title, answer), 400), '/marketing/requests/' || p_request_id, 'marketing-request:' || p_request_id);
  exception when others then raise warning 'notification not written: %', sqlerrm;
  end;
end;
$$;

create function academy_v2.answer_marketing_request(p_request_id uuid, p_version integer, p_answer text)
returns void
language sql
set search_path = ''
as $$ select academy_v2_private.answer_marketing_request(p_request_id, p_version, p_answer); $$;

revoke all on function academy_v2_private.answer_marketing_request(uuid, integer, text) from public, anon;
revoke all on function academy_v2.answer_marketing_request(uuid, integer, text) from public, anon;
grant execute on function academy_v2_private.answer_marketing_request(uuid, integer, text) to authenticated;
grant execute on function academy_v2.answer_marketing_request(uuid, integer, text) to authenticated;

-- 4. M2: a withdrawn session that is recorded live says that the listing must come off.
CREATE OR REPLACE FUNCTION academy_v2_private.session_change_marketing_work()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.marketing_requests%rowtype;
  before jsonb;
  changes text[] := '{}';
  stamp constant text := 'Dy DD Mon YYYY FMHH12:MI AM';
  type_labels constant jsonb := '{"classroom": "Classroom", "virtual": "Online", "onsite": "On-site", "e_learning": "E-learning"}';
  course_title text;
  summary text;
begin
  -- Bulk loads and database maintenance run without a signed-in user and create no work.
  if actor is null or new.offering_type <> 'public'
    or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    return null;
  end if;

  select * into request_row from academy_v2.marketing_requests
  where session_id = new.id and status = 'new' for update;
  if found then
    before := request_row.session_before;
  else
    -- Draft sessions and sessions that already ran are not on the webshop.
    if (old.publication_status <> 'published' and new.publication_status <> 'published')
      or old.starts_at <= now() then
      return null;
    end if;
    before := jsonb_build_object('starts_at', old.starts_at, 'ends_at', old.ends_at, 'venue_id', old.venue_id,
      'learning_type', old.learning_type, 'capacity', old.capacity, 'status', old.status,
      'publication_status', old.publication_status);
  end if;

  if (before->>'starts_at')::timestamptz <> new.starts_at or (before->>'ends_at')::timestamptz <> new.ends_at then
    changes := changes || format('Dates: %s to %s. Now %s to %s.',
      to_char((before->>'starts_at')::timestamptz at time zone new.timezone, stamp),
      to_char((before->>'ends_at')::timestamptz at time zone new.timezone, stamp),
      to_char(new.starts_at at time zone new.timezone, stamp),
      to_char(new.ends_at at time zone new.timezone, stamp));
  end if;
  if (before->>'venue_id')::uuid <> new.venue_id then
    changes := changes || format('Venue: %s. Now %s.',
      (select v.name from academy_v2.venues v where v.id = (before->>'venue_id')::uuid),
      (select v.name from academy_v2.venues v where v.id = new.venue_id));
  end if;
  if before->>'learning_type' <> new.learning_type then
    changes := changes || format('Type: %s. Now %s.',
      coalesce(type_labels->>(before->>'learning_type'), before->>'learning_type'),
      coalesce(type_labels->>new.learning_type, new.learning_type));
  end if;
  if (before->>'capacity')::integer <> new.capacity then
    changes := changes || format('Seats: %s. Now %s.', before->>'capacity', new.capacity);
  end if;
  if new.status = 'cancelled' and before->>'status' <> 'cancelled' then
    -- A cancelled session needs one action, so the other changes no longer matter.
    changes := array[]::text[] || format('Cancelled%s Take the session off the webshop.',
      coalesce(': ' || rtrim(new.cancellation_reason, '. ') || '.', '.'));
  elsif new.publication_status = 'draft' and (before->>'publication_status' = 'published'
    or exists (select 1 from academy_v2.session_webshop w where w.session_id = new.id and w.is_live)) then
    -- The listing went live while the first request was still open, so the webshop decides, not the state before publishing.
    changes := changes || 'Unpublished. Take the session off the webshop.'::text;
  elsif before->>'publication_status' = 'draft' and new.publication_status = 'published' then
    changes := changes || 'Published on the calendar. List the session on the webshop.'::text;
  end if;

  if cardinality(changes) = 0 then
    if request_row.id is not null then
      delete from academy_v2.marketing_requests where id = request_row.id;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'marketing_request.withdrawn', 'marketing_request', request_row.id::text,
        jsonb_build_object('session_id', new.id, 'reason', 'Session changed back'));
    end if;
    return null;
  end if;

  summary := left(array_to_string(changes, ' '), 2000);
  if request_row.id is not null then
    update academy_v2.marketing_requests
    set details = summary, requested_by = actor, version = version + 1
    where id = request_row.id;
  else
    select c.title into course_title from academy_v2.courses c where c.id = new.course_id;
    insert into academy_v2.marketing_requests(kind, title, details, needed_by, requested_by, session_id, session_before)
    values ('webshop',
      format('Session changed: %s (SES-%s)', left(course_title, 110), lpad(new.session_number::text, 5, '0')),
      summary, (now() at time zone 'Asia/Manila')::date + 1, actor, new.id, before)
    returning * into request_row;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'marketing_request.created', 'marketing_request', request_row.id::text,
      jsonb_build_object('kind', 'webshop', 'session_id', new.id, 'source', 'session_change'));
  end if;
  return null;
end;
$function$;

-- 5. M5: a date that a colleague asks for is an agreed date, and the history starts with the request.
CREATE OR REPLACE FUNCTION academy_v2_private.create_marketing_request(p_kind text, p_title text, p_needed_by date, p_details text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  request_id uuid;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations', 'sales']::text[]) then
    raise exception 'Sales or Operations access required' using errcode = '42501';
  end if;
  if p_needed_by is null or p_needed_by < (now() at time zone 'Asia/Manila')::date then
    raise exception 'Choose a date from today onward' using errcode = '23514';
  end if;
  insert into academy_v2.marketing_requests(kind, title, details, needed_by, requested_by, due_agreed)
  values (p_kind, btrim(p_title), nullif(btrim(p_details), ''), p_needed_by, actor, true)
  returning id into request_id;
  insert into academy_v2.marketing_request_activity(request_id, actor_id, action, to_value)
  values (request_id, actor, 'created', 'normal');
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'marketing_request.created', 'marketing_request', request_id::text, jsonb_build_object('kind', p_kind));
  return request_id;
end;
$function$;
