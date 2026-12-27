-- Checks for 20261227070000. Run inside a transaction that rolls back. Synthetic values only.
begin;

-- The due date rule as it was before this change, kept here word for word as the reference.
create function pg_temp.reference_due_date(p_priority text, p_from date)
returns date language plpgsql stable set search_path = ''
as $reference$
declare
  remaining integer := case p_priority when 'critical' then 0 when 'high' then 1 when 'normal' then 3 when 'low' then 5 end;
  current_day date := p_from;
  guard integer := 0;
begin
  if remaining is null then raise exception 'Unknown priority' using errcode = '22023'; end if;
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
$reference$;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active and not is_marketing order by created_at limit 1);
  refused boolean;
  version integer;
  open_id uuid;
  agreed_id uuid;
  closed_id uuid;
  open_due date;
  moved integer;
  value_id uuid;
  audit_before bigint;
begin
  assert admin_id is not null and ops_id is not null, 'the rule check needs an administrator and an operations member';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  -- The check starts from the approved values, whatever the database holds.
  delete from academy_v2.marketing_settings;

  -- 1. Without a stored setting every due date equals the earlier rule, over 60 days and all four priorities.
  delete from academy_v2.non_working_days where day = date '2027-03-10';
  select count(*) into audit_before from academy_v2.audit_events;
  insert into academy_v2.non_working_days(day, label, created_by) values (date '2027-03-10', 'Rule check day', admin_id);
  assert (select count(*) from academy_v2.audit_events where action = 'non_working_day.added' and entity_id = '2027-03-10' and actor_id = admin_id) >= 1
    and (select count(*) from academy_v2.audit_events) = audit_before + 1, 'a new non-working day is audited';
  assert not exists (
    select 1 from generate_series(date '2027-03-01', date '2027-04-29', interval '1 day') d, unnest(array['critical', 'high', 'normal', 'low']) p
    where academy_v2_private.marketing_due_date(p, d::date) is distinct from pg_temp.reference_due_date(p, d::date)), 'unchanged service levels give the earlier dates';
  assert academy_v2_private.marketing_setting('promotion_thresholds') = '{"promotionTo": 60, "priorityTo": 30, "criticalTo": 14, "reviewTo": 7, "nearlyFull": 80, "lastSeats": 90}'::jsonb, 'approved thresholds apply without a stored setting';
  assert academy_v2_private.marketing_setting('verification') = '{"soonDays": 14}'::jsonb, 'approved verification window applies';

  -- Three requests: one on the service level, one with an agreed date, one closed.
  insert into academy_v2.marketing_requests(kind, title, needed_by, requested_by, priority, due_agreed, status, created_at)
  values ('other', 'Rule check open request', academy_v2_private.marketing_due_date('normal', date '2027-03-01'), admin_id, 'normal', false, 'new', timestamptz '2027-03-01 09:00+08') returning id, needed_by into open_id, open_due;
  insert into academy_v2.marketing_requests(kind, title, needed_by, requested_by, priority, due_agreed, status, created_at)
  values ('other', 'Rule check agreed request', date '2027-03-04', admin_id, 'normal', true, 'new', timestamptz '2027-03-01 09:00+08') returning id into agreed_id;
  insert into academy_v2.marketing_requests(kind, title, needed_by, requested_by, priority, due_agreed, status, created_at)
  values ('other', 'Rule check closed request', date '2027-03-04', admin_id, 'normal', false, 'cancelled', timestamptz '2027-03-01 09:00+08') returning id into closed_id;
  assert open_due = date '2027-03-04', 'normal is three business days';

  -- 2. Who may change. Operations without the Marketing capability is refused.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.set_marketing_setting('service_days', '{"critical": 0, "high": 2, "normal": 4, "low": 6}', 0, 'Rule check change'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'operations changes no Marketing setting';
  refused := false;
  begin perform academy_v2.recalculate_marketing_due_dates('Rule check recalculation'); exception when insufficient_privilege then refused := true; end;
  assert refused, 'operations recalculates no due date';
  refused := false;
  begin perform academy_v2.save_marketing_list_value(null, 'market', 'Rule Check Market', null); exception when insufficient_privilege then refused := true; end;
  assert refused, 'operations adds no list value';
  refused := false;
  set local role authenticated;
  begin insert into academy_v2.marketing_settings(key, value) values ('verification', '{"soonDays": 10}'); exception when insufficient_privilege then refused := true; end;
  reset role;
  assert refused, 'no direct write to the settings';

  -- 3. Values that the rules cannot use are refused.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.set_marketing_setting('promotion_thresholds', '{"promotionTo": 30, "priorityTo": 30, "criticalTo": 14, "reviewTo": 7, "nearlyFull": 80, "lastSeats": 90}', 0, 'Rule check change'); exception when check_violation then refused := true; end;
  assert refused, 'day limits go down in steps';
  refused := false;
  begin perform academy_v2.set_marketing_setting('promotion_thresholds', '{"promotionTo": 60, "priorityTo": 30, "criticalTo": 14, "reviewTo": 7, "nearlyFull": 95, "lastSeats": 90}', 0, 'Rule check change'); exception when check_violation then refused := true; end;
  assert refused, 'nearly full stays below last seats';
  refused := false;
  begin perform academy_v2.set_marketing_setting('service_days', '{"critical": 2, "high": 1, "normal": 3, "low": 5}', 0, 'Rule check change'); exception when check_violation then refused := true; end;
  assert refused, 'a higher priority is never due later';
  refused := false;
  begin perform academy_v2.set_marketing_setting('service_days', '{"critical": 0, "high": 1, "normal": 3}', 0, 'Rule check change'); exception when check_violation then refused := true; end;
  assert refused, 'an incomplete setting is refused';
  refused := false;
  begin perform academy_v2.set_marketing_setting('service_days', '{"critical": 0, "high": 2, "normal": 4, "low": 6}', 0, ' '); exception when check_violation then refused := true; end;
  assert refused, 'a change needs a reason';
  refused := false;
  begin perform academy_v2.set_marketing_setting('service_days', '{"critical": 0, "high": 1, "normal": 3, "low": 5}', 0, 'Rule check change'); exception when check_violation then refused := true; end;
  assert refused, 'the values in use are no change';

  -- 4. A change is stored with history and audit. Dates on requests stay.
  select count(*) into audit_before from academy_v2.audit_events;
  version := academy_v2.set_marketing_setting('service_days', '{"critical": 0, "high": 2, "normal": 4, "low": 6}', 0, 'Rule check change');
  assert version = 1, 'first stored version';
  assert (select old_value from academy_v2.marketing_setting_history where key = 'service_days' order by id desc limit 1) = '{"critical": 0, "high": 1, "normal": 3, "low": 5}'::jsonb, 'the history holds the earlier value';
  assert (select count(*) from academy_v2.audit_events) = audit_before + 1, 'the change is audited';
  assert (select needed_by from academy_v2.marketing_requests where id = open_id) = open_due, 'a setting change moves no date by itself';
  assert academy_v2_private.marketing_due_date('normal', date '2027-03-01') = date '2027-03-05', 'new dates use the new level';
  refused := false;
  begin perform academy_v2.set_marketing_setting('service_days', '{"critical": 0, "high": 2, "normal": 5, "low": 6}', 0, 'Rule check stale'); exception when check_violation then refused := true; end;
  assert refused, 'a stale page changes nothing';

  -- 5. The recalculation moves only open requests on the service level, and says so in their history.
  refused := false;
  begin perform academy_v2.recalculate_marketing_due_dates(''); exception when check_violation then refused := true; end;
  assert refused, 'a recalculation needs a reason';
  moved := academy_v2.recalculate_marketing_due_dates('Rule check recalculation');
  assert (select needed_by from academy_v2.marketing_requests where id = open_id) = date '2027-03-05', 'the open request follows the new level';
  assert (select needed_by from academy_v2.marketing_requests where id = agreed_id) = date '2027-03-04', 'an agreed date stays';
  assert (select needed_by from academy_v2.marketing_requests where id = closed_id) = date '2027-03-04', 'a closed request stays';
  assert exists (select 1 from academy_v2.marketing_request_activity where request_id = open_id and action = 'due_recalculated' and from_value = '2027-03-04' and to_value = '2027-03-05'), 'the move is in the request history';
  assert not exists (select 1 from academy_v2.marketing_request_activity where request_id in (agreed_id, closed_id) and action = 'due_recalculated'), 'no entry for requests that stayed';
  assert moved >= 1, 'the count of moved dates is returned';

  -- 6. List values: added once, switched off, never deleted.
  value_id := academy_v2.save_marketing_list_value(null, 'market', '  Rule   Check Market ', null);
  assert (select label from academy_v2.marketing_list_values where id = value_id) = 'Rule Check Market', 'spaces are cleaned';
  refused := false;
  begin perform academy_v2.save_marketing_list_value(null, 'market', 'rule check market', null); exception when check_violation then refused := true; end;
  assert refused, 'the same value in another case is refused';
  refused := false;
  begin perform academy_v2.save_marketing_list_value(null, 'channel', 'Rule Check Channel', null); exception when check_violation then refused := true; end;
  assert refused, 'channels are not a free list';
  perform academy_v2.save_marketing_list_value(value_id, null, null, false);
  assert not (select is_active from academy_v2.marketing_list_values where id = value_id), 'a value is switched off';
  refused := false;
  set local role authenticated;
  begin delete from academy_v2.marketing_list_values where id = value_id; exception when insufficient_privilege then refused := true; end;
  reset role;
  assert refused, 'a value is never deleted from the app role';

  raise notice 'marketing settings checks passed';
end $$;

rollback;
