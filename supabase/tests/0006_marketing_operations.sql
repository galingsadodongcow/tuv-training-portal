-- Checks for 20261227020000. Run inside a transaction that rolls back.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  other_rep uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and id <> rep_id order by created_at limit 1);
  auditor_id uuid := (select id from academy_v2.profiles where role = 'auditor' order by created_at limit 1);
  lead_id uuid := (select id from academy_v2.inquiries order by created_at limit 1);
  _request uuid;
  first_campaign uuid;
  second_campaign uuid;
  due date;
  refused boolean;
  seen integer;
begin
  -- The capability is an access change and reaches the audit trail.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  update academy_v2.profiles set is_marketing = true where id = rep_id;
  assert exists (select 1 from academy_v2.audit_events e where e.action = 'profile.access_changed' and e.entity_id = rep_id::text and e.details ->> 'marketing_before' = 'false' and e.details ->> 'marketing_after' = 'true'), 'a Marketing capability change must be audited';

  -- An auditor never holds it.
  refused := false;
  begin
    update academy_v2.profiles set is_marketing = true where id = auditor_id;
  exception when check_violation then refused := true;
  end;
  assert refused or auditor_id is null, 'an auditor must not hold the Marketing capability';

  -- Service levels: business days only, and a listed non-working day is skipped.
  assert academy_v2_private.marketing_due_date('critical', date '2027-03-05') = date '2027-03-05', 'critical is due the same business day';
  assert academy_v2_private.marketing_due_date('high', date '2027-03-05') = date '2027-03-08', 'high skips the weekend';
  assert academy_v2_private.marketing_due_date('normal', date '2027-03-06') = date '2027-03-11', 'a Saturday request counts from Monday';
  insert into academy_v2.non_working_days(day, label, created_by) values (date '2027-03-08', 'Rule check', admin_id);
  assert academy_v2_private.marketing_due_date('high', date '2027-03-05') = date '2027-03-09', 'a listed non-working day is skipped';
  assert academy_v2_private.marketing_due_date('low', date '2027-03-05') = date '2027-03-15', 'low is five business days';

  -- A person with the capability manages Marketing work under the rules of every signed-in user.
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  _request := academy_v2.open_marketing_request('other', 'Rule check request', null, 'high', null);
  select needed_by into due from academy_v2.marketing_requests where id = _request;
  assert due >= (now() at time zone 'Asia/Manila')::date, 'the due date comes from the service level';
  assert (select assigned_to is null and not due_agreed and origin = 'person' from academy_v2.marketing_requests where id = _request), 'a new request has no owner and no agreed date';
  perform academy_v2.plan_marketing_request(_request, 1, rep_id, 'critical', null);
  perform academy_v2.step_marketing_request(_request, 'start', 2);
  perform academy_v2.step_marketing_request(_request, 'complete', 3, null, 'Checked on the listing page');
  -- A completion is verified once.
  perform academy_v2.step_marketing_request(_request, 'verify', 4);
  refused := false;
  begin
    perform academy_v2.step_marketing_request(_request, 'verify', 5);
  exception when others then refused := true;
  end;
  assert refused, 'a completion is verified once';
  seen := (select count(*) from academy_v2.marketing_request_activity a where a.request_id = _request);
  assert seen >= 5, 'each step leaves a history line';

  insert into academy_v2.campaigns(code, name, channel) values ('RULE-CHECK-A', 'Rule check A', 'email') returning id into first_campaign;
  insert into academy_v2.campaigns(code, name, channel) values ('RULE-CHECK-B', 'Rule check B', 'linkedin') returning id into second_campaign;
  assert (select created_by = rep_id and version = 1 from academy_v2.campaigns where id = first_campaign), 'a campaign records who created it';

  -- One acquisition campaign per lead. A later campaign is a contact, and the lead source stays.
  perform academy_v2.set_lead_campaign(lead_id, first_campaign, true);
  perform academy_v2.set_lead_campaign(lead_id, second_campaign, false);
  assert (select count(*) from academy_v2.lead_campaign_touches where inquiry_id = lead_id and touch_type = 'primary') = 1, 'a lead has one acquisition campaign';
  assert (select count(*) from academy_v2.lead_campaign_touches where inquiry_id = lead_id) = 2, 'a lead keeps every campaign contact';

  -- The capability gives no user administration, no approval and no audit access.
  update academy_v2.profiles set role = 'administrator' where id = other_rep;
  get diagnostics seen = row_count;
  assert seen = 0, 'the Marketing capability must not change user access';
  update academy_v2.profiles set is_marketing = true where id = other_rep;
  get diagnostics seen = row_count;
  assert seen = 0, 'the Marketing capability must not hand itself to others';
  assert (select count(*) from academy_v2.audit_events) = 0, 'the Marketing capability must not open the audit trail';
  assert not academy_v2_private.has_role(array['administrator', 'manager']::text[]), 'the Marketing capability is not a manager or administrator role';
  set local role none;

  -- A sales rep without the capability reads no campaign budget and plans no request.
  perform set_config('request.jwt.claims', json_build_object('sub', other_rep, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from academy_v2.campaigns) = 0, 'Sales must not read campaign records with budgets';
  assert (select count(*) from academy_v2.campaign_options()) >= 2, 'Sales reads campaign names for tagging';
  refused := false;
  begin
    perform academy_v2.plan_marketing_request(_request, 6, other_rep, 'low', null);
  exception when insufficient_privilege then refused := true;
  end;
  assert refused, 'only Marketing plans a request';
  refused := false;
  begin
    insert into academy_v2.campaigns(code, name, channel) values ('RULE-CHECK-C', 'Not allowed', 'email');
  exception when insufficient_privilege then refused := true;
  end;
  assert refused, 'only Marketing creates a campaign';
  refused := false;
  begin
    perform academy_v2.record_webshop_verification('session', array[gen_random_uuid()], 'ok', 'Looked at the page');
  exception when insufficient_privilege then refused := true;
  end;
  assert refused, 'only Marketing records a webshop check';
  set local role none;

  -- No application role writes the history or the import rows directly.
  assert not has_table_privilege('authenticated', 'academy_v2.marketing_request_activity', 'INSERT'), 'request history is written by the functions only';
  assert not has_table_privilege('authenticated', 'academy_v2.import_rows', 'INSERT'), 'import rows are written by the functions only';
  assert not has_table_privilege('authenticated', 'academy_v2.lead_campaign_touches', 'INSERT'), 'lead campaigns are written by the functions only';
  assert not has_table_privilege('anon', 'academy_v2.campaigns', 'SELECT'), 'anon must not read campaigns';
  assert not has_function_privilege('anon', 'academy_v2.campaign_options()', 'EXECUTE'), 'anon must not read campaign names';
end;
$$;

rollback;
