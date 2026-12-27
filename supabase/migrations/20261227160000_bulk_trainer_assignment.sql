-- Wave 13C (directive section 3D). One trainer for many sessions, with a check first.
--
-- The check and the save run the same code: every session goes through the rules of a single
-- assignment, in date order, and a check rolls its changes back. So two chosen sessions at the
-- same time show their conflict before anything is saved.
-- A session that already has a trainer is never changed here. Additive: two new functions. No row changes.

create or replace function academy_v2_private.assign_trainer_to_sessions(p_trainer_id uuid, p_sessions jsonb, p_commit boolean)
returns table (session_id uuid, outcome text, reason text, note text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  actor uuid := (select auth.uid());
  item record;
  results jsonb := '[]'::jsonb;
  row_outcome text;
  row_reason text;
  row_note text;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if not exists (select 1 from academy_v2.trainers t where t.id = p_trainer_id and t.is_active) then
    raise exception 'Choose an active trainer' using errcode = '23514';
  end if;
  if p_sessions is null or jsonb_typeof(p_sessions) <> 'array' or jsonb_array_length(p_sessions) = 0 then
    raise exception 'Choose at least one session' using errcode = '23514';
  end if;
  if jsonb_array_length(p_sessions) > 100 then
    raise exception 'Choose at most 100 sessions at once' using errcode = '23514';
  end if;

  begin
    for item in
      select distinct on (s.starts_at, s.id) s.id, s.starts_at, s.learning_type, s.venue_id, (chosen.value ->> 'updated_at')::timestamptz as expected
      from jsonb_array_elements(p_sessions) chosen
      join academy_v2.sessions s on s.id = (chosen.value ->> 'id')::uuid
      order by s.starts_at, s.id
    loop
      row_reason := null;
      row_note := null;
      -- Each session stands alone: a refusal undoes this session only.
      begin
        perform academy_v2_private.expect_session_version(item.id, item.expected);
        if not exists (select 1 from academy_v2.session_schedule_blocks b where b.session_id = item.id) then
          row_outcome := 'conflict'; row_reason := 'This session has no schedule yet';
        elsif not exists (select 1 from academy_v2.session_schedule_blocks b where b.session_id = item.id and b.trainer_id is distinct from p_trainer_id) then
          row_outcome := 'already'; row_reason := 'This trainer already teaches this session';
        elsif exists (select 1 from academy_v2.session_schedule_blocks b where b.session_id = item.id and b.trainer_id is not null) then
          row_outcome := 'conflict';
          select 'Already assigned to ' || string_agg(distinct t.name, ', ') || '. Change it on the session itself' into row_reason
          from academy_v2.session_schedule_blocks b join academy_v2.trainers t on t.id = b.trainer_id where b.session_id = item.id;
        else
          perform academy_v2_private.assign_session_trainer(item.id, p_trainer_id);
          row_outcome := 'ready';
        end if;
      exception
        when check_violation or exclusion_violation then row_outcome := 'conflict'; row_reason := sqlerrm;
        when sqlstate 'TD409' then row_outcome := 'conflict'; row_reason := 'A colleague changed this session after you opened the list. Check it again';
      end;
      -- Not a refusal: another place or another delivery mode on the same day.
      if row_outcome = 'ready' then
        select 'Same day: ' || string_agg(distinct 'SES-' || lpad(o.session_number::text, 5, '0') || ' (' || o.learning_type || ', ' || v.name || ')', ', ') into row_note
        from academy_v2.session_schedule_blocks mine
        join academy_v2.session_schedule_blocks b on b.trainer_id = p_trainer_id and b.session_id <> mine.session_id
          and (b.starts_at at time zone 'Asia/Manila')::date = (mine.starts_at at time zone 'Asia/Manila')::date
        join academy_v2.sessions o on o.id = b.session_id and o.status in ('scheduled', 'open', 'in_progress')
        join academy_v2.venues v on v.id = b.venue_id
        where mine.session_id = item.id and (o.learning_type <> item.learning_type or b.venue_id <> mine.venue_id);
      end if;
      results := results || jsonb_build_object('id', item.id, 'outcome', case when row_outcome = 'ready' and p_commit then 'assigned' else row_outcome end,
        'reason', row_reason, 'note', row_note);
    end loop;

    if p_commit then
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'trainer.bulk_assigned', 'trainer', p_trainer_id::text, jsonb_build_object(
        'chosen', jsonb_array_length(p_sessions),
        'assigned', (select count(*) from jsonb_array_elements(results) r where r.value ->> 'outcome' = 'assigned'),
        'refused', (select count(*) from jsonb_array_elements(results) r where r.value ->> 'outcome' = 'conflict'),
        'sessions', results));
    else
      -- A check changes nothing. The results stay in the variable.
      raise exception 'check only' using errcode = 'TD000';
    end if;
  exception when sqlstate 'TD000' then null;
  end;

  return query
  select (r.value ->> 'id')::uuid, r.value ->> 'outcome', r.value ->> 'reason', r.value ->> 'note'
  from jsonb_array_elements(results) with ordinality r(value, place) order by r.place;
end;
$$;

create or replace function academy_v2.assign_trainer_to_sessions(p_trainer_id uuid, p_sessions jsonb, p_commit boolean default false)
returns table (session_id uuid, outcome text, reason text, note text)
language sql
set search_path to ''
as $$ select * from academy_v2_private.assign_trainer_to_sessions(p_trainer_id, p_sessions, p_commit) $$;

revoke all on function academy_v2_private.assign_trainer_to_sessions(uuid, jsonb, boolean) from public, anon;
revoke all on function academy_v2.assign_trainer_to_sessions(uuid, jsonb, boolean) from public, anon;
grant execute on function academy_v2_private.assign_trainer_to_sessions(uuid, jsonb, boolean) to authenticated;
grant execute on function academy_v2.assign_trainer_to_sessions(uuid, jsonb, boolean) to authenticated;
