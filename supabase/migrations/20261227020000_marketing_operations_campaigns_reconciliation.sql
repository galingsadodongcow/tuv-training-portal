-- Marketing operations, campaigns, publication verification and data imports.
-- Additive only: new columns, tables, functions and policies. No row is removed and no user assignment changes.
-- The portal still connects to no outside system. Every external status here is a record made by a person
-- or read from a file that a person uploaded.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Marketing capability, separate from the Administrator role
-- ---------------------------------------------------------------------------------------------------------

alter table academy_v2.profiles
  add column is_marketing boolean not null default false,
  add constraint profiles_marketing_role_check check (not is_marketing or role <> 'auditor');

comment on column academy_v2.profiles.is_marketing is 'Marketing capability: requests, campaigns, webshop records, imports. Gives no user administration, approval or finance right';

create function academy_v2_private.is_marketing()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from academy_v2.profiles p
    where p.id = (select auth.uid()) and p.is_active and (p.role = 'administrator' or p.is_marketing)
  );
$$;

-- A change of the Marketing capability is an access change, so it reaches the audit trail like a role change.
create or replace function academy_v2_private.audit_profile_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role is distinct from new.role
    or old.is_active is distinct from new.is_active
    or old.is_sales_supervisor is distinct from new.is_sales_supervisor
    or old.is_marketing is distinct from new.is_marketing then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (
      (select auth.uid()),
      'profile.access_changed',
      'profile',
      new.id::text,
      jsonb_build_object(
        'role_before', old.role,
        'role_after', new.role,
        'active_before', old.is_active,
        'active_after', new.is_active,
        'sales_supervisor_before', old.is_sales_supervisor,
        'sales_supervisor_after', new.is_sales_supervisor,
        'marketing_before', old.is_marketing,
        'marketing_after', new.is_marketing
      )
    );
  end if;
  return new;
end;
$$;

-- An administrator sets the capability on the Users page. The row rule for profile updates stays: administrators only.
grant select (is_marketing), update (is_marketing) on academy_v2.profiles to authenticated;

-- The trigger names the columns it watches, so the new column joins the list.
drop trigger profiles_audit_access on academy_v2.profiles;
create trigger profiles_audit_access after update of role, is_active, is_sales_supervisor, is_marketing on academy_v2.profiles
for each row execute function academy_v2_private.audit_profile_change();

revoke all on function academy_v2_private.is_marketing() from public, anon;
grant execute on function academy_v2_private.is_marketing() to authenticated;

-- A person with the capability reads every request, whatever their role.
create policy marketing_requests_marketing_read on academy_v2.marketing_requests for select to authenticated
using ((select academy_v2_private.is_marketing()));

-- ---------------------------------------------------------------------------------------------------------
-- 2. Non-working days for service levels. Empty until an administrator adds days. Weekends are always skipped.
-- ---------------------------------------------------------------------------------------------------------

create table academy_v2.non_working_days (
  day date primary key,
  label text not null check (char_length(btrim(label)) between 2 and 80),
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table academy_v2.non_working_days enable row level security;
alter table academy_v2.non_working_days force row level security;
revoke all on table academy_v2.non_working_days from public, anon, authenticated;
grant select, insert, delete on table academy_v2.non_working_days to authenticated;
create policy non_working_days_read on academy_v2.non_working_days for select to authenticated
using ((select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])));
create policy non_working_days_admin_insert on academy_v2.non_working_days for insert to authenticated
with check ((select academy_v2_private.has_role(array['administrator']::text[])));
create policy non_working_days_admin_delete on academy_v2.non_working_days for delete to authenticated
using ((select academy_v2_private.has_role(array['administrator']::text[])));

-- Service levels in business days after the request day, in Asia/Manila:
-- critical 0 (same business day), high 1, normal 3, low 5.
create function academy_v2_private.marketing_due_date(p_priority text, p_from date)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function academy_v2_private.marketing_due_date(text, date) from public, anon;
grant execute on function academy_v2_private.marketing_due_date(text, date) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Campaigns
-- ---------------------------------------------------------------------------------------------------------

create table academy_v2.campaigns (
  id uuid primary key default gen_random_uuid(),
  campaign_number bigint generated always as identity unique,
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,39}$'),
  name text not null check (char_length(btrim(name)) between 3 and 160),
  description text check (description is null or char_length(description) <= 2000),
  objective text check (objective is null or char_length(objective) <= 500),
  campaign_type text check (campaign_type is null or char_length(campaign_type) <= 60),
  market text check (market is null or char_length(market) <= 60),
  business_stream text check (business_stream is null or char_length(business_stream) <= 60),
  target_audience text check (target_audience is null or char_length(target_audience) <= 500),
  channel text not null check (channel in ('email', 'linkedin', 'facebook', 'organic_search', 'paid_search', 'display', 'webshop',
    'website', 'landing_page', 'webinar', 'event', 'referral', 'personal_selling', 'other')),
  owner_id uuid references academy_v2.profiles(id) on delete restrict,
  starts_on date,
  ends_on date,
  status text not null default 'draft' check (status in ('draft', 'planned', 'scheduled', 'active', 'paused', 'completed', 'cancelled', 'archived')),
  planned_budget numeric(14, 2) check (planned_budget is null or planned_budget >= 0),
  actual_spend numeric(14, 2) check (actual_spend is null or actual_spend >= 0),
  currency text not null default 'PHP' check (currency ~ '^[A-Z]{3}$'),
  landing_url text check (landing_url is null or (landing_url ~* '^https://[^[:space:]]+$' and char_length(landing_url) between 11 and 508)),
  tracking_url text check (tracking_url is null or (tracking_url ~* '^https://[^[:space:]]+$' and char_length(tracking_url) between 11 and 1508)),
  utm_source text check (utm_source is null or char_length(utm_source) <= 100),
  utm_medium text check (utm_medium is null or char_length(utm_medium) <= 100),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 100),
  utm_content text check (utm_content is null or char_length(utm_content) <= 100),
  utm_term text check (utm_term is null or char_length(utm_term) <= 100),
  eloqua_ref text check (eloqua_ref is null or char_length(eloqua_ref) <= 120),
  salesforce_ref text check (salesforce_ref is null or char_length(salesforce_ref) <= 120),
  external_ref text check (external_ref is null or char_length(external_ref) <= 120),
  remarks text check (remarks is null or char_length(remarks) <= 2000),
  version integer not null default 1,
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references academy_v2.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create table academy_v2.campaign_courses (
  campaign_id uuid not null references academy_v2.campaigns(id) on delete cascade,
  course_id uuid not null references academy_v2.courses(id) on delete restrict,
  primary key (campaign_id, course_id)
);

create table academy_v2.campaign_sessions (
  campaign_id uuid not null references academy_v2.campaigns(id) on delete cascade,
  session_id uuid not null references academy_v2.sessions(id) on delete restrict,
  primary key (campaign_id, session_id)
);

-- Saved tracking links. The portal builds the address. It publishes nothing.
create table academy_v2.campaign_tracking_links (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references academy_v2.campaigns(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 2 and 120),
  url text not null check ((url ~* '^https://[^[:space:]]+$' and char_length(url) between 11 and 1508)),
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Campaign interactions of a lead. One primary acquisition campaign per lead, any number of later ones.
-- The lead's own channel (its original source) is never changed by a touch.
create table academy_v2.lead_campaign_touches (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references academy_v2.inquiries(id) on delete cascade,
  campaign_id uuid not null references academy_v2.campaigns(id) on delete restrict,
  touch_type text not null check (touch_type in ('primary', 'subsequent')),
  touched_on date not null default ((now() at time zone 'Asia/Manila')::date),
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (inquiry_id, campaign_id)
);

create unique index lead_campaign_touches_one_primary on academy_v2.lead_campaign_touches(inquiry_id) where touch_type = 'primary';
create index lead_campaign_touches_campaign_idx on academy_v2.lead_campaign_touches(campaign_id);
create index campaigns_status_dates_idx on academy_v2.campaigns(status, starts_on);
create index campaigns_owner_idx on academy_v2.campaigns(owner_id);
create index campaign_courses_course_idx on academy_v2.campaign_courses(course_id);
create index campaign_sessions_session_idx on academy_v2.campaign_sessions(session_id);
create index campaign_tracking_links_campaign_idx on academy_v2.campaign_tracking_links(campaign_id);

create function academy_v2_private.stamp_campaign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select p.id from academy_v2.profiles p where p.id = (select auth.uid()));
begin
  new.code := upper(btrim(new.code));
  new.updated_by := actor;
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := actor;
    new.version := 1;
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

revoke all on function academy_v2_private.stamp_campaign() from public, anon, authenticated;
create trigger campaigns_stamp before insert or update on academy_v2.campaigns
for each row execute function academy_v2_private.stamp_campaign();
create trigger campaigns_audit after insert or update on academy_v2.campaigns
for each row execute function academy_v2_private.audit_master_data_change('campaign', '', '', 'campaign_number');

alter table academy_v2.campaigns enable row level security;
alter table academy_v2.campaigns force row level security;
alter table academy_v2.campaign_courses enable row level security;
alter table academy_v2.campaign_courses force row level security;
alter table academy_v2.campaign_sessions enable row level security;
alter table academy_v2.campaign_sessions force row level security;
alter table academy_v2.campaign_tracking_links enable row level security;
alter table academy_v2.campaign_tracking_links force row level security;
alter table academy_v2.lead_campaign_touches enable row level security;
alter table academy_v2.lead_campaign_touches force row level security;
revoke all on table academy_v2.campaigns, academy_v2.campaign_courses, academy_v2.campaign_sessions,
  academy_v2.campaign_tracking_links, academy_v2.lead_campaign_touches from public, anon, authenticated;
grant select, insert, update on table academy_v2.campaigns to authenticated;
grant select, insert, delete on table academy_v2.campaign_courses, academy_v2.campaign_sessions, academy_v2.campaign_tracking_links to authenticated;
grant select on table academy_v2.lead_campaign_touches to authenticated;

-- Campaigns hold budgets, so the full record is for Marketing, management and audit.
create policy campaigns_read on academy_v2.campaigns for select to authenticated
using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])));
create policy campaigns_marketing_insert on academy_v2.campaigns for insert to authenticated
with check ((select academy_v2_private.is_marketing()));
create policy campaigns_marketing_update on academy_v2.campaigns for update to authenticated
using ((select academy_v2_private.is_marketing())) with check ((select academy_v2_private.is_marketing()));

create policy campaign_courses_read on academy_v2.campaign_courses for select to authenticated
using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])));
create policy campaign_courses_insert on academy_v2.campaign_courses for insert to authenticated
with check ((select academy_v2_private.is_marketing()));
create policy campaign_courses_delete on academy_v2.campaign_courses for delete to authenticated
using ((select academy_v2_private.is_marketing()));
create policy campaign_sessions_read on academy_v2.campaign_sessions for select to authenticated
using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])));
create policy campaign_sessions_insert on academy_v2.campaign_sessions for insert to authenticated
with check ((select academy_v2_private.is_marketing()));
create policy campaign_sessions_delete on academy_v2.campaign_sessions for delete to authenticated
using ((select academy_v2_private.is_marketing()));
create policy campaign_tracking_links_read on academy_v2.campaign_tracking_links for select to authenticated
using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['manager', 'auditor']::text[])));
create policy campaign_tracking_links_insert on academy_v2.campaign_tracking_links for insert to authenticated
with check ((select academy_v2_private.is_marketing()));
create policy campaign_tracking_links_delete on academy_v2.campaign_tracking_links for delete to authenticated
using ((select academy_v2_private.is_marketing()));

-- A touch is visible to everyone who reads leads. The lead read rule decides, through the sub-select.
create policy lead_campaign_touches_read on academy_v2.lead_campaign_touches for select to authenticated
using (exists (select 1 from academy_v2.inquiries i where i.id = inquiry_id));

-- Campaign names for people who tag a lead, without budgets.
create function academy_v2.campaign_options()
returns table (id uuid, code text, name text, status text, channel text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.code, c.name, c.status, c.channel
  from academy_v2.campaigns c
  where (select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[]))
  order by c.name;
$$;

revoke all on function academy_v2.campaign_options() from public, anon;
grant execute on function academy_v2.campaign_options() to authenticated;

-- Links a lead to a campaign. Sales tags its own leads, Marketing tags any lead.
-- The first campaign of a lead becomes its primary acquisition campaign. Only Marketing changes the primary later.
create function academy_v2_private.set_lead_campaign(p_inquiry_id uuid, p_campaign_id uuid, p_primary boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  lead academy_v2.inquiries%rowtype;
  marketing boolean := academy_v2_private.is_marketing();
  has_primary boolean;
  kind text;
begin
  select * into lead from academy_v2.inquiries where id = p_inquiry_id for update;
  if actor is null or lead.id is null or not (marketing or academy_v2_private.can_manage_sales(lead.owner_id)) then
    raise exception 'Lead not found or access denied' using errcode = '42501';
  end if;
  if not exists (select 1 from academy_v2.campaigns c where c.id = p_campaign_id) then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  select exists (select 1 from academy_v2.lead_campaign_touches t where t.inquiry_id = p_inquiry_id and t.touch_type = 'primary') into has_primary;
  kind := case when not has_primary then 'primary' when coalesce(p_primary, false) then 'primary' else 'subsequent' end;
  if kind = 'primary' and has_primary then
    if not marketing then
      raise exception 'Only Marketing changes the primary campaign of a lead' using errcode = '42501';
    end if;
    update academy_v2.lead_campaign_touches set touch_type = 'subsequent'
    where inquiry_id = p_inquiry_id and touch_type = 'primary' and campaign_id <> p_campaign_id;
  end if;
  insert into academy_v2.lead_campaign_touches(inquiry_id, campaign_id, touch_type, note, created_by)
  values (p_inquiry_id, p_campaign_id, kind, nullif(btrim(p_note), ''), actor)
  on conflict (inquiry_id, campaign_id) do update set touch_type = excluded.touch_type, note = coalesce(excluded.note, academy_v2.lead_campaign_touches.note);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'inquiry.campaign_linked', 'inquiry', p_inquiry_id::text, jsonb_build_object('campaign_id', p_campaign_id, 'touch_type', kind));
end;
$$;

create function academy_v2_private.remove_lead_campaign(p_inquiry_id uuid, p_campaign_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  removed academy_v2.lead_campaign_touches%rowtype;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  delete from academy_v2.lead_campaign_touches where inquiry_id = p_inquiry_id and campaign_id = p_campaign_id returning * into removed;
  if removed.id is null then raise exception 'Link not found' using errcode = 'P0002'; end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'inquiry.campaign_unlinked', 'inquiry', p_inquiry_id::text, jsonb_build_object('campaign_id', p_campaign_id, 'touch_type', removed.touch_type));
end;
$$;

revoke all on function academy_v2_private.set_lead_campaign(uuid, uuid, boolean, text) from public, anon;
revoke all on function academy_v2_private.remove_lead_campaign(uuid, uuid) from public, anon;
grant execute on function academy_v2_private.set_lead_campaign(uuid, uuid, boolean, text) to authenticated;
grant execute on function academy_v2_private.remove_lead_campaign(uuid, uuid) to authenticated;
create function academy_v2.set_lead_campaign(p_inquiry_id uuid, p_campaign_id uuid, p_primary boolean, p_note text default null)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.set_lead_campaign(p_inquiry_id, p_campaign_id, p_primary, p_note); $$;
create function academy_v2.remove_lead_campaign(p_inquiry_id uuid, p_campaign_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.remove_lead_campaign(p_inquiry_id, p_campaign_id); $$;
revoke all on function academy_v2.set_lead_campaign(uuid, uuid, boolean, text) from public, anon;
revoke all on function academy_v2.remove_lead_campaign(uuid, uuid) from public, anon;
grant execute on function academy_v2.set_lead_campaign(uuid, uuid, boolean, text) to authenticated;
grant execute on function academy_v2.remove_lead_campaign(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Marketing requests: owner, priority, due date, evidence, verification, history
-- ---------------------------------------------------------------------------------------------------------

alter table academy_v2.marketing_requests
  add column assigned_to uuid references academy_v2.profiles(id) on delete restrict,
  add column priority text not null default 'normal' check (priority in ('critical', 'high', 'normal', 'low')),
  add column origin text not null default 'person' check (origin in ('person', 'session_change', 'reconciliation')),
  add column due_agreed boolean not null default false,
  add column course_id uuid references academy_v2.courses(id) on delete restrict,
  add column campaign_id uuid references academy_v2.campaigns(id) on delete restrict,
  add column completion_evidence text check (completion_evidence is null or char_length(btrim(completion_evidence)) between 1 and 1000),
  add column completed_at timestamptz,
  add column completed_by uuid references academy_v2.profiles(id) on delete set null,
  add column verified_at timestamptz,
  add column verified_by uuid references academy_v2.profiles(id) on delete set null;

-- Requests that a session change created say so. Every date already on a request stays as agreed.
update academy_v2.marketing_requests set origin = 'session_change' where session_id is not null;
update academy_v2.marketing_requests set due_agreed = true where session_id is null;

alter table academy_v2.marketing_requests drop constraint marketing_requests_status_check;
alter table academy_v2.marketing_requests add constraint marketing_requests_status_check
  check (status in ('new', 'in_progress', 'awaiting_info', 'done', 'declined', 'cancelled'));

create index marketing_requests_assigned_idx on academy_v2.marketing_requests(assigned_to, status);
create index marketing_requests_campaign_idx on academy_v2.marketing_requests(campaign_id);
create index marketing_requests_course_idx on academy_v2.marketing_requests(course_id);

create table academy_v2.marketing_request_activity (
  id bigint generated always as identity primary key,
  request_id uuid not null references academy_v2.marketing_requests(id) on delete cascade,
  actor_id uuid references academy_v2.profiles(id) on delete set null,
  action text not null check (char_length(action) between 3 and 40),
  from_value text,
  to_value text,
  note text check (note is null or char_length(note) <= 1000),
  occurred_at timestamptz not null default now()
);

create index marketing_request_activity_request_idx on academy_v2.marketing_request_activity(request_id, occurred_at);
alter table academy_v2.marketing_request_activity enable row level security;
alter table academy_v2.marketing_request_activity force row level security;
revoke all on table academy_v2.marketing_request_activity from public, anon, authenticated;
grant select on table academy_v2.marketing_request_activity to authenticated;
-- Whoever reads the request reads its history.
create policy marketing_request_activity_read on academy_v2.marketing_request_activity for select to authenticated
using (exists (select 1 from academy_v2.marketing_requests r where r.id = request_id));

-- The session change trigger keeps its own rule. Its new items get the origin and a High priority,
-- because a schedule change is verified at once.
create function academy_v2_private.mark_session_change_request()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.session_id is not null then
    new.origin := 'session_change';
    new.priority := 'high';
  end if;
  return new;
end;
$$;

revoke all on function academy_v2_private.mark_session_change_request() from public, anon, authenticated;
create trigger marketing_requests_session_origin before insert on academy_v2.marketing_requests
for each row execute function academy_v2_private.mark_session_change_request();

create function academy_v2_private.open_marketing_request(
  p_kind text, p_title text, p_details text, p_priority text, p_needed_by date,
  p_course_id uuid default null, p_campaign_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  today date := (now() at time zone 'Asia/Manila')::date;
  priority text := coalesce(nullif(btrim(p_priority), ''), 'normal');
  due date;
  request_id uuid;
begin
  if actor is null or not (academy_v2_private.is_marketing() or academy_v2_private.has_role(array['administrator', 'operations', 'sales']::text[])) then
    raise exception 'Sales, Operations or Marketing access required' using errcode = '42501';
  end if;
  if p_needed_by is not null and p_needed_by < today then
    raise exception 'Choose a date from today onward' using errcode = '23514';
  end if;
  due := coalesce(p_needed_by, academy_v2_private.marketing_due_date(priority, today));
  insert into academy_v2.marketing_requests(kind, title, details, needed_by, requested_by, priority, due_agreed, course_id, campaign_id)
  values (p_kind, btrim(p_title), nullif(btrim(p_details), ''), due, actor, priority, p_needed_by is not null, p_course_id, p_campaign_id)
  returning id into request_id;
  insert into academy_v2.marketing_request_activity(request_id, actor_id, action, to_value)
  values (request_id, actor, 'created', priority);
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'marketing_request.created', 'marketing_request', request_id::text, jsonb_build_object('kind', p_kind, 'priority', priority, 'needed_by', due));
  return request_id;
end;
$$;

-- Owner, priority and due date. A null assignee returns a new request to the unassigned queue.
create function academy_v2_private.plan_marketing_request(
  p_request_id uuid, p_version integer, p_assignee uuid, p_priority text, p_needed_by date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.marketing_requests%rowtype;
  today date := (now() at time zone 'Asia/Manila')::date;
  next_priority text;
  next_due date;
  agreed boolean;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into request_row from academy_v2.marketing_requests where id = p_request_id for update;
  if request_row.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if request_row.version is distinct from p_version then
    raise exception 'This request changed after you opened the page. Review it again' using errcode = '23514';
  end if;
  if request_row.status not in ('new', 'in_progress', 'awaiting_info') then
    raise exception 'A closed request keeps its plan. Reopen it first' using errcode = '23514';
  end if;
  if p_assignee is not null and not exists (
    select 1 from academy_v2.profiles p where p.id = p_assignee and p.is_active and (p.role = 'administrator' or p.is_marketing)
  ) then
    raise exception 'Choose an active person with Marketing access' using errcode = '23514';
  end if;
  if p_assignee is null and request_row.status <> 'new' then
    raise exception 'Work that started keeps an owner. Choose another person' using errcode = '23514';
  end if;
  next_priority := coalesce(nullif(btrim(p_priority), ''), request_row.priority);
  agreed := request_row.due_agreed;
  next_due := request_row.needed_by;
  if p_needed_by is not null and p_needed_by <> request_row.needed_by then
    next_due := p_needed_by;
    agreed := true;
  elsif next_priority <> request_row.priority and not request_row.due_agreed then
    -- An agreed date stays. A date that came from the service level follows the new priority.
    next_due := academy_v2_private.marketing_due_date(next_priority, (request_row.created_at at time zone 'Asia/Manila')::date);
  end if;

  update academy_v2.marketing_requests
  set assigned_to = p_assignee, priority = next_priority, needed_by = next_due, due_agreed = agreed, version = version + 1
  where id = p_request_id;

  if p_assignee is distinct from request_row.assigned_to then
    insert into academy_v2.marketing_request_activity(request_id, actor_id, action, from_value, to_value)
    values (p_request_id, actor, case when request_row.assigned_to is null then 'assigned' when p_assignee is null then 'unassigned' else 'reassigned' end,
      (select full_name from academy_v2.profiles where id = request_row.assigned_to), (select full_name from academy_v2.profiles where id = p_assignee));
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'marketing_request.assigned', 'marketing_request', p_request_id::text,
      jsonb_build_object('from_assignee', request_row.assigned_to, 'to_assignee', p_assignee));
  end if;
  if next_priority <> request_row.priority then
    insert into academy_v2.marketing_request_activity(request_id, actor_id, action, from_value, to_value)
    values (p_request_id, actor, 'priority_changed', request_row.priority, next_priority);
  end if;
  if next_due <> request_row.needed_by then
    insert into academy_v2.marketing_request_activity(request_id, actor_id, action, from_value, to_value)
    values (p_request_id, actor, 'due_changed', request_row.needed_by::text, next_due::text);
  end if;
  if next_priority <> request_row.priority or next_due <> request_row.needed_by then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'marketing_request.planned', 'marketing_request', p_request_id::text,
      jsonb_build_object('from_priority', request_row.priority, 'to_priority', next_priority, 'from_needed_by', request_row.needed_by, 'to_needed_by', next_due));
  end if;
end;
$$;

-- Every step of a request after it is created.
create function academy_v2_private.step_marketing_request(
  p_request_id uuid, p_step text, p_version integer, p_note text default null, p_evidence text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  request_row academy_v2.marketing_requests%rowtype;
  note text := nullif(btrim(p_note), '');
  evidence text := nullif(btrim(p_evidence), '');
  marketing boolean := academy_v2_private.is_marketing();
  is_requester boolean;
  next_status text;
begin
  select * into request_row from academy_v2.marketing_requests where id = p_request_id for update;
  is_requester := request_row.requested_by is not distinct from actor and request_row.origin = 'person';
  if actor is null or request_row.id is null or not (marketing or is_requester) then
    raise exception 'Request not found or access denied' using errcode = '42501';
  end if;
  if request_row.version is distinct from p_version then
    raise exception 'This request changed after you opened the page. Review it again' using errcode = '23514';
  end if;

  if p_step = 'cancel' then
    if request_row.status not in ('new', 'awaiting_info') and not (marketing and request_row.status = 'in_progress') then
      raise exception 'This request is not ready for that step' using errcode = '23514';
    end if;
    if note is null or char_length(note) < 5 then raise exception 'Give the reason for the cancellation' using errcode = '23514'; end if;
    next_status := 'cancelled';
  elsif not marketing then
    raise exception 'Marketing access required' using errcode = '42501';
  elsif p_step = 'start' then
    if request_row.status not in ('new', 'awaiting_info') then raise exception 'This request is not ready for that step' using errcode = '23514'; end if;
    next_status := 'in_progress';
  elsif p_step = 'await' then
    if request_row.status not in ('new', 'in_progress') then raise exception 'This request is not ready for that step' using errcode = '23514'; end if;
    if note is null or char_length(note) < 5 then raise exception 'Say which information is missing' using errcode = '23514'; end if;
    next_status := 'awaiting_info';
  elsif p_step = 'complete' then
    if request_row.status not in ('new', 'in_progress', 'awaiting_info') then raise exception 'This request is not ready for that step' using errcode = '23514'; end if;
    next_status := 'done';
  elsif p_step = 'decline' then
    if request_row.status not in ('new', 'in_progress', 'awaiting_info') then raise exception 'This request is not ready for that step' using errcode = '23514'; end if;
    if note is null then raise exception 'Explain why you decline this request' using errcode = '23514'; end if;
    next_status := 'declined';
  elsif p_step = 'verify' then
    if request_row.status <> 'done' or request_row.verified_at is not null then raise exception 'Only a completed request is verified, once' using errcode = '23514'; end if;
    if coalesce(evidence, request_row.completion_evidence, note) is null then
      raise exception 'Record what was checked before you verify' using errcode = '23514';
    end if;
    next_status := 'done';
  elsif p_step = 'reopen' then
    if request_row.status not in ('done', 'declined', 'cancelled') then raise exception 'Only a closed request is reopened' using errcode = '23514'; end if;
    if note is null or char_length(note) < 5 then raise exception 'Give the reason for reopening' using errcode = '23514'; end if;
    next_status := 'in_progress';
  else
    raise exception 'Unsupported step' using errcode = '22023';
  end if;

  update academy_v2.marketing_requests
  set status = next_status,
      -- Work starts with an owner. The person who starts unowned work takes it.
      assigned_to = case when p_step in ('start', 'complete', 'reopen') then coalesce(assigned_to, actor) else assigned_to end,
      response_note = case when p_step in ('decline', 'complete', 'await', 'cancel') then coalesce(note, response_note) else response_note end,
      completion_evidence = case when p_step in ('complete', 'verify') then coalesce(evidence, completion_evidence) when p_step = 'reopen' then null else completion_evidence end,
      completed_at = case when p_step = 'complete' then now() when p_step = 'reopen' then null else completed_at end,
      completed_by = case when p_step = 'complete' then actor when p_step = 'reopen' then null else completed_by end,
      verified_at = case when p_step = 'verify' then now() when p_step = 'reopen' then null else verified_at end,
      verified_by = case when p_step = 'verify' then actor when p_step = 'reopen' then null else verified_by end,
      version = version + 1
  where id = p_request_id;

  insert into academy_v2.marketing_request_activity(request_id, actor_id, action, from_value, to_value, note)
  values (p_request_id, actor, p_step, request_row.status, next_status, coalesce(note, evidence));
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'marketing_request.' || case p_step when 'start' then 'in_progress' when 'complete' then 'done' when 'decline' then 'declined'
      when 'cancel' then 'cancelled' when 'await' then 'awaiting_info' when 'verify' then 'verified' else 'reopened' end,
    'marketing_request', p_request_id::text, note,
    jsonb_build_object('from_status', request_row.status, 'to_status', next_status) || case when evidence is null then '{}'::jsonb else jsonb_build_object('evidence', evidence) end);
end;
$$;

revoke all on function academy_v2_private.open_marketing_request(text, text, text, text, date, uuid, uuid) from public, anon;
revoke all on function academy_v2_private.plan_marketing_request(uuid, integer, uuid, text, date) from public, anon;
revoke all on function academy_v2_private.step_marketing_request(uuid, text, integer, text, text) from public, anon;
grant execute on function academy_v2_private.open_marketing_request(text, text, text, text, date, uuid, uuid) to authenticated;
grant execute on function academy_v2_private.plan_marketing_request(uuid, integer, uuid, text, date) to authenticated;
grant execute on function academy_v2_private.step_marketing_request(uuid, text, integer, text, text) to authenticated;
create function academy_v2.open_marketing_request(p_kind text, p_title text, p_details text, p_priority text, p_needed_by date, p_course_id uuid default null, p_campaign_id uuid default null)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.open_marketing_request(p_kind, p_title, p_details, p_priority, p_needed_by, p_course_id, p_campaign_id); $$;
create function academy_v2.plan_marketing_request(p_request_id uuid, p_version integer, p_assignee uuid, p_priority text, p_needed_by date)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.plan_marketing_request(p_request_id, p_version, p_assignee, p_priority, p_needed_by); $$;
create function academy_v2.step_marketing_request(p_request_id uuid, p_step text, p_version integer, p_note text default null, p_evidence text default null)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.step_marketing_request(p_request_id, p_step, p_version, p_note, p_evidence); $$;
revoke all on function academy_v2.open_marketing_request(text, text, text, text, date, uuid, uuid) from public, anon;
revoke all on function academy_v2.plan_marketing_request(uuid, integer, uuid, text, date) from public, anon;
revoke all on function academy_v2.step_marketing_request(uuid, text, integer, text, text) from public, anon;
grant execute on function academy_v2.open_marketing_request(text, text, text, text, date, uuid, uuid) to authenticated;
grant execute on function academy_v2.plan_marketing_request(uuid, integer, uuid, text, date) to authenticated;
grant execute on function academy_v2.step_marketing_request(uuid, text, integer, text, text) to authenticated;

-- People with Marketing access, for the owner list.
create function academy_v2.marketing_people()
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.full_name from academy_v2.profiles p
  where p.is_active and (p.role = 'administrator' or p.is_marketing)
    and (select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[]))
  order by p.full_name;
$$;

revoke all on function academy_v2.marketing_people() from public, anon;
grant execute on function academy_v2.marketing_people() to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Webshop records: Marketing capability, publication verification, discrepancies
-- ---------------------------------------------------------------------------------------------------------

alter table academy_v2.session_webshop
  add column webshop_url text check (webshop_url is null or (webshop_url ~* '^https://[^[:space:]]+$' and char_length(webshop_url) between 11 and 508)),
  add column last_verified_at timestamptz,
  add column verified_by uuid references academy_v2.profiles(id) on delete set null,
  add column verification_method text check (verification_method in ('manual', 'external')),
  add column verification_evidence text check (verification_evidence is null or char_length(verification_evidence) <= 1000),
  add column discrepancy_status text not null default 'none' check (discrepancy_status in ('none', 'open', 'resolved')),
  add column discrepancy_note text check (discrepancy_note is null or char_length(discrepancy_note) <= 1000),
  add column corrective_action text check (corrective_action is null or char_length(corrective_action) <= 1000),
  add column resolved_at timestamptz,
  add column resolved_by uuid references academy_v2.profiles(id) on delete set null,
  -- A verification needs its evidence. Nothing is shown as verified without it.
  add constraint session_webshop_verification_check check (last_verified_at is null or (verification_method is not null and verification_evidence is not null)),
  add constraint session_webshop_discrepancy_check check (discrepancy_status = 'none' or discrepancy_note is not null);

alter table academy_v2.course_webshop
  add column last_verified_at timestamptz,
  add column verified_by uuid references academy_v2.profiles(id) on delete set null,
  add column verification_method text check (verification_method in ('manual', 'external')),
  add column verification_evidence text check (verification_evidence is null or char_length(verification_evidence) <= 1000),
  add column discrepancy_status text not null default 'none' check (discrepancy_status in ('none', 'open', 'resolved')),
  add column discrepancy_note text check (discrepancy_note is null or char_length(discrepancy_note) <= 1000),
  add column corrective_action text check (corrective_action is null or char_length(corrective_action) <= 1000),
  add column resolved_at timestamptz,
  add column resolved_by uuid references academy_v2.profiles(id) on delete set null,
  add constraint course_webshop_verification_check check (last_verified_at is null or (verification_method is not null and verification_evidence is not null)),
  add constraint course_webshop_discrepancy_check check (discrepancy_status = 'none' or discrepancy_note is not null);

-- The two record functions keep their behaviour. Their access check now reads the Marketing capability.
create or replace function academy_v2_private.set_course_webshop(p_course_id uuid, p_pimcore_id text, p_is_live boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  clean_id text := nullif(btrim(p_pimcore_id), '');
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  if not exists (select 1 from academy_v2.courses c where c.id = p_course_id) then
    raise exception 'Course not found' using errcode = 'P0002';
  end if;
  if coalesce(p_is_live, false) and clean_id is null then
    raise exception 'Enter the PIMCore product ID first' using errcode = '23514';
  end if;
  insert into academy_v2.course_webshop(course_id, pimcore_id, is_live, updated_by)
  values (p_course_id, clean_id, coalesce(p_is_live, false), actor)
  on conflict (course_id) do update
  set pimcore_id = excluded.pimcore_id, is_live = excluded.is_live,
      -- A check belongs to one external record. Another ID starts without a check.
      last_verified_at = case when course_webshop.pimcore_id is distinct from excluded.pimcore_id then null else course_webshop.last_verified_at end,
      verified_by = case when course_webshop.pimcore_id is distinct from excluded.pimcore_id then null else course_webshop.verified_by end,
      verification_method = case when course_webshop.pimcore_id is distinct from excluded.pimcore_id then null else course_webshop.verification_method end,
      verification_evidence = case when course_webshop.pimcore_id is distinct from excluded.pimcore_id then null else course_webshop.verification_evidence end, updated_by = actor, updated_at = now();
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'webshop.product_updated', 'course', p_course_id::text,
    jsonb_build_object('pimcore_id', clean_id, 'is_live', coalesce(p_is_live, false)));
end;
$$;

create or replace function academy_v2_private.set_session_webshop(p_session_id uuid, p_docebo_id text, p_is_live boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  clean_id text := nullif(btrim(p_docebo_id), '');
  session_row academy_v2.sessions%rowtype;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into session_row from academy_v2.sessions where id = p_session_id for share;
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;
  if coalesce(p_is_live, false) then
    if clean_id is null then
      raise exception 'Enter the Docebo session ID first' using errcode = '23514';
    end if;
    if session_row.offering_type <> 'public' or session_row.publication_status <> 'published'
      or session_row.status not in ('scheduled', 'open') then
      raise exception 'Operations must publish this public session first' using errcode = '23514';
    end if;
  end if;
  insert into academy_v2.session_webshop(session_id, docebo_id, is_live, listed_starts_at, updated_by)
  values (p_session_id, clean_id, coalesce(p_is_live, false), case when p_is_live then session_row.starts_at end, actor)
  on conflict (session_id) do update
  set docebo_id = excluded.docebo_id, is_live = excluded.is_live, listed_starts_at = excluded.listed_starts_at,
      -- A check belongs to one external record. Another ID starts without a check.
      last_verified_at = case when session_webshop.docebo_id is distinct from excluded.docebo_id then null else session_webshop.last_verified_at end,
      verified_by = case when session_webshop.docebo_id is distinct from excluded.docebo_id then null else session_webshop.verified_by end,
      verification_method = case when session_webshop.docebo_id is distinct from excluded.docebo_id then null else session_webshop.verification_method end,
      verification_evidence = case when session_webshop.docebo_id is distinct from excluded.docebo_id then null else session_webshop.verification_evidence end,
      updated_by = actor, updated_at = now();
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'webshop.session_updated', 'session', p_session_id::text,
    jsonb_build_object('docebo_id', clean_id, 'is_live', coalesce(p_is_live, false)));
end;
$$;

-- Records that a person checked listings against the webshop. One call covers a group of records with the same evidence.
-- p_result: 'ok' (matches the portal) or 'discrepancy' (differs; the note says how).
create function academy_v2_private.record_webshop_verification(
  p_kind text, p_ids uuid[], p_result text, p_evidence text, p_note text default null, p_corrective_action text default null, p_webshop_url text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  evidence text := nullif(btrim(p_evidence), '');
  note text := nullif(btrim(p_note), '');
  action text := nullif(btrim(p_corrective_action), '');
  url text := nullif(btrim(p_webshop_url), '');
  target uuid;
  done integer := 0;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  if p_kind not in ('session', 'course') or p_result not in ('ok', 'discrepancy') then
    raise exception 'Unsupported verification' using errcode = '22023';
  end if;
  if evidence is null or char_length(evidence) < 5 then
    raise exception 'Say what you checked and where. A listing is not verified without evidence' using errcode = '23514';
  end if;
  if p_result = 'discrepancy' and note is null then
    raise exception 'Describe the difference between the portal and the webshop' using errcode = '23514';
  end if;
  if coalesce(cardinality(p_ids), 0) = 0 or cardinality(p_ids) > 500 then
    raise exception 'Choose between 1 and 500 records' using errcode = '23514';
  end if;

  foreach target in array p_ids loop
    if p_kind = 'session' then
      update academy_v2.session_webshop
      set last_verified_at = now(), verified_by = actor, verification_method = 'manual', verification_evidence = evidence,
          webshop_url = coalesce(url, webshop_url),
          discrepancy_status = case when p_result = 'discrepancy' then 'open' when discrepancy_status = 'open' then 'open' else discrepancy_status end,
          discrepancy_note = case when p_result = 'discrepancy' then note else discrepancy_note end,
          corrective_action = case when p_result = 'discrepancy' then action else corrective_action end,
          resolved_at = case when p_result = 'discrepancy' then null else resolved_at end,
          resolved_by = case when p_result = 'discrepancy' then null else resolved_by end,
          updated_by = actor, updated_at = now()
      where session_id = target;
    else
      update academy_v2.course_webshop
      set last_verified_at = now(), verified_by = actor, verification_method = 'manual', verification_evidence = evidence,
          discrepancy_status = case when p_result = 'discrepancy' then 'open' when discrepancy_status = 'open' then 'open' else discrepancy_status end,
          discrepancy_note = case when p_result = 'discrepancy' then note else discrepancy_note end,
          corrective_action = case when p_result = 'discrepancy' then action else corrective_action end,
          resolved_at = case when p_result = 'discrepancy' then null else resolved_at end,
          resolved_by = case when p_result = 'discrepancy' then null else resolved_by end,
          updated_by = actor, updated_at = now()
      where course_id = target;
    end if;
    -- Only a recorded listing is verified. A session without a record is skipped.
    if found then
      done := done + 1;
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
      values (actor, case when p_result = 'ok' then 'webshop.verified' else 'webshop.discrepancy_recorded' end, p_kind, target::text, note,
        jsonb_build_object('method', 'manual', 'evidence', evidence));
    end if;
  end loop;
  return done;
end;
$$;

create function academy_v2_private.resolve_webshop_discrepancy(p_kind text, p_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  note text := nullif(btrim(p_note), '');
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  if note is null or char_length(note) < 5 then
    raise exception 'Say what was corrected' using errcode = '23514';
  end if;
  if p_kind = 'session' then
    update academy_v2.session_webshop set discrepancy_status = 'resolved', corrective_action = note, resolved_at = now(), resolved_by = actor, updated_by = actor, updated_at = now()
    where session_id = p_id and discrepancy_status = 'open';
  elsif p_kind = 'course' then
    update academy_v2.course_webshop set discrepancy_status = 'resolved', corrective_action = note, resolved_at = now(), resolved_by = actor, updated_by = actor, updated_at = now()
    where course_id = p_id and discrepancy_status = 'open';
  else
    raise exception 'Unsupported record' using errcode = '22023';
  end if;
  if not found then raise exception 'No open discrepancy on this record' using errcode = 'P0002'; end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, 'webshop.discrepancy_resolved', p_kind, p_id::text, note, '{}'::jsonb);
end;
$$;

revoke all on function academy_v2_private.record_webshop_verification(text, uuid[], text, text, text, text, text) from public, anon;
revoke all on function academy_v2_private.resolve_webshop_discrepancy(text, uuid, text) from public, anon;
grant execute on function academy_v2_private.record_webshop_verification(text, uuid[], text, text, text, text, text) to authenticated;
grant execute on function academy_v2_private.resolve_webshop_discrepancy(text, uuid, text) to authenticated;
create function academy_v2.record_webshop_verification(p_kind text, p_ids uuid[], p_result text, p_evidence text, p_note text default null, p_corrective_action text default null, p_webshop_url text default null)
returns integer language sql security invoker set search_path = ''
as $$ select academy_v2_private.record_webshop_verification(p_kind, p_ids, p_result, p_evidence, p_note, p_corrective_action, p_webshop_url); $$;
create function academy_v2.resolve_webshop_discrepancy(p_kind text, p_id uuid, p_note text)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.resolve_webshop_discrepancy(p_kind, p_id, p_note); $$;
revoke all on function academy_v2.record_webshop_verification(text, uuid[], text, text, text, text, text) from public, anon;
revoke all on function academy_v2.resolve_webshop_discrepancy(text, uuid, text) from public, anon;
grant execute on function academy_v2.record_webshop_verification(text, uuid[], text, text, text, text, text) to authenticated;
grant execute on function academy_v2.resolve_webshop_discrepancy(text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 6. Data imports: Pimcore products first, Docebo sessions second
-- ---------------------------------------------------------------------------------------------------------

create table academy_v2.import_batches (
  id uuid primary key default gen_random_uuid(),
  batch_number bigint generated always as identity unique,
  kind text not null check (kind in ('pimcore_products', 'docebo_sessions')),
  file_name text not null check (char_length(btrim(file_name)) between 1 and 200),
  status text not null default 'previewed' check (status in ('previewed', 'applied', 'reverted')),
  total_rows integer not null check (total_rows between 0 and 20000),
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object'),
  created_by uuid references academy_v2.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  applied_by uuid references academy_v2.profiles(id) on delete set null,
  applied_at timestamptz,
  reverted_by uuid references academy_v2.profiles(id) on delete set null,
  reverted_at timestamptz
);

create table academy_v2.import_rows (
  id bigint generated always as identity primary key,
  batch_id uuid not null references academy_v2.import_batches(id) on delete cascade,
  row_number integer not null check (row_number > 0),
  external_id text check (external_id is null or char_length(external_id) <= 120),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  match_status text not null check (match_status in ('matched', 'unchanged', 'unmatched', 'ambiguous', 'duplicate', 'invalid')),
  course_id uuid references academy_v2.courses(id) on delete set null,
  session_id uuid references academy_v2.sessions(id) on delete set null,
  message text check (message is null or char_length(message) <= 500),
  applied boolean not null default false,
  -- The portal record before this row was applied, for a controlled rollback.
  previous jsonb,
  unique (batch_id, row_number)
);

create index import_rows_batch_status_idx on academy_v2.import_rows(batch_id, match_status);
create index import_batches_kind_time_idx on academy_v2.import_batches(kind, created_at desc);
alter table academy_v2.import_batches enable row level security;
alter table academy_v2.import_batches force row level security;
alter table academy_v2.import_rows enable row level security;
alter table academy_v2.import_rows force row level security;
revoke all on table academy_v2.import_batches, academy_v2.import_rows from public, anon, authenticated;
grant select on table academy_v2.import_batches, academy_v2.import_rows to authenticated;
create policy import_batches_read on academy_v2.import_batches for select to authenticated
using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['auditor']::text[])));
create policy import_rows_read on academy_v2.import_rows for select to authenticated
using ((select academy_v2_private.is_marketing()) or (select academy_v2_private.has_role(array['auditor']::text[])));

-- Stores a parsed file with the match result of each row. Nothing in the portal changes at this step.
-- p_rows: array of {row_number, external_id, payload, match_status, course_id, session_id, message}.
create function academy_v2_private.create_import_batch(p_kind text, p_file_name text, p_rows jsonb, p_summary jsonb)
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
  insert into academy_v2.import_batches(kind, file_name, total_rows, summary, created_by)
  values (p_kind, left(btrim(p_file_name), 200), jsonb_array_length(p_rows), coalesce(p_summary, '{}'::jsonb), actor)
  returning id into batch_id;
  insert into academy_v2.import_rows(batch_id, row_number, external_id, payload, match_status, course_id, session_id, message)
  select batch_id, (r ->> 'row_number')::integer, nullif(r ->> 'external_id', ''), coalesce(r -> 'payload', '{}'::jsonb), r ->> 'match_status',
    (select c.id from academy_v2.courses c where c.id = nullif(r ->> 'course_id', '')::uuid),
    (select s.id from academy_v2.sessions s where s.id = nullif(r ->> 'session_id', '')::uuid),
    left(r ->> 'message', 500)
  from jsonb_array_elements(p_rows) r;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'import.previewed', 'import_batch', batch_id::text, jsonb_build_object('kind', p_kind, 'rows', jsonb_array_length(p_rows)));
  return batch_id;
end;
$$;

-- Applies the matched rows of a previewed batch. A product row records the Pimcore ID on the course.
-- A session row records the Docebo ID on the session. Both are marked as read from an export file:
-- that is evidence that the record existed in the file, not a check of the public webshop page.
create function academy_v2_private.apply_import_batch(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch academy_v2.import_batches%rowtype;
  item academy_v2.import_rows%rowtype;
  evidence text;
  live boolean;
  listed timestamptz;
  applied_count integer := 0;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into batch from academy_v2.import_batches where id = p_batch_id for update;
  if batch.id is null then raise exception 'Import not found' using errcode = 'P0002'; end if;
  if batch.status <> 'previewed' then raise exception 'This import was already applied or rolled back' using errcode = '23514'; end if;
  evidence := format('Import %s, file %s', 'IMP-' || lpad(batch.batch_number::text, 5, '0'), batch.file_name);

  for item in select * from academy_v2.import_rows where batch_id = p_batch_id and match_status = 'matched' order by row_number loop
    live := coalesce((item.payload ->> 'published')::boolean, false);
    if batch.kind = 'pimcore_products' and item.course_id is not null then
      update academy_v2.import_rows set applied = true,
        previous = (select to_jsonb(w) from academy_v2.course_webshop w where w.course_id = item.course_id)
      where id = item.id;
      insert into academy_v2.course_webshop(course_id, pimcore_id, is_live, updated_by, last_verified_at, verified_by, verification_method, verification_evidence)
      values (item.course_id, item.external_id, live, actor, batch.created_at, actor, 'external', evidence)
      on conflict (course_id) do update
      set pimcore_id = excluded.pimcore_id, is_live = excluded.is_live, updated_by = actor, updated_at = now(),
          last_verified_at = excluded.last_verified_at, verified_by = actor, verification_method = 'external', verification_evidence = excluded.verification_evidence;
      applied_count := applied_count + 1;
    elsif batch.kind = 'docebo_sessions' and item.session_id is not null then
      listed := nullif(item.payload ->> 'starts_at', '')::timestamptz;
      -- Without a start time in the file the listing is recorded, never marked live.
      live := live and listed is not null;
      update academy_v2.import_rows set applied = true,
        previous = (select to_jsonb(w) from academy_v2.session_webshop w where w.session_id = item.session_id)
      where id = item.id;
      insert into academy_v2.session_webshop(session_id, docebo_id, is_live, listed_starts_at, webshop_url, updated_by, last_verified_at, verified_by, verification_method, verification_evidence)
      values (item.session_id, item.external_id, live, case when live then listed end, nullif(item.payload ->> 'url', ''), actor, batch.created_at, actor, 'external', evidence)
      on conflict (session_id) do update
      set docebo_id = excluded.docebo_id, is_live = excluded.is_live, listed_starts_at = excluded.listed_starts_at,
          webshop_url = coalesce(excluded.webshop_url, academy_v2.session_webshop.webshop_url), updated_by = actor, updated_at = now(),
          last_verified_at = excluded.last_verified_at, verified_by = actor, verification_method = 'external', verification_evidence = excluded.verification_evidence;
      applied_count := applied_count + 1;
    end if;
  end loop;

  update academy_v2.import_batches set status = 'applied', applied_by = actor, applied_at = now() where id = p_batch_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'import.applied', 'import_batch', p_batch_id::text, jsonb_build_object('kind', batch.kind, 'applied_rows', applied_count));
  return applied_count;
end;
$$;

-- Puts back what each applied row replaced. A record that someone changed after the import stays as it is.
create function academy_v2_private.revert_import_batch(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  batch academy_v2.import_batches%rowtype;
  item academy_v2.import_rows%rowtype;
  evidence text;
  restored integer := 0;
begin
  if actor is null or not academy_v2_private.is_marketing() then
    raise exception 'Marketing access required' using errcode = '42501';
  end if;
  select * into batch from academy_v2.import_batches where id = p_batch_id for update;
  if batch.id is null then raise exception 'Import not found' using errcode = 'P0002'; end if;
  if batch.status <> 'applied' then raise exception 'Only an applied import is rolled back' using errcode = '23514'; end if;
  evidence := format('Import %s, file %s', 'IMP-' || lpad(batch.batch_number::text, 5, '0'), batch.file_name);

  for item in select * from academy_v2.import_rows where batch_id = p_batch_id and applied order by row_number loop
    if batch.kind = 'pimcore_products' then
      if item.previous is null then
        delete from academy_v2.course_webshop where course_id = item.course_id and verification_evidence = evidence;
      else
        update academy_v2.course_webshop w
        set pimcore_id = item.previous ->> 'pimcore_id', is_live = (item.previous ->> 'is_live')::boolean,
            last_verified_at = (item.previous ->> 'last_verified_at')::timestamptz, verified_by = (item.previous ->> 'verified_by')::uuid,
            verification_method = item.previous ->> 'verification_method', verification_evidence = item.previous ->> 'verification_evidence',
            updated_by = actor, updated_at = now()
        where w.course_id = item.course_id and w.verification_evidence = evidence;
      end if;
    else
      if item.previous is null then
        delete from academy_v2.session_webshop where session_id = item.session_id and verification_evidence = evidence;
      else
        update academy_v2.session_webshop w
        set docebo_id = item.previous ->> 'docebo_id', is_live = (item.previous ->> 'is_live')::boolean,
            listed_starts_at = (item.previous ->> 'listed_starts_at')::timestamptz, webshop_url = item.previous ->> 'webshop_url',
            last_verified_at = (item.previous ->> 'last_verified_at')::timestamptz, verified_by = (item.previous ->> 'verified_by')::uuid,
            verification_method = item.previous ->> 'verification_method', verification_evidence = item.previous ->> 'verification_evidence',
            updated_by = actor, updated_at = now()
        where w.session_id = item.session_id and w.verification_evidence = evidence;
      end if;
    end if;
    if found then restored := restored + 1; end if;
  end loop;

  update academy_v2.import_batches set status = 'reverted', reverted_by = actor, reverted_at = now() where id = p_batch_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'import.reverted', 'import_batch', p_batch_id::text, jsonb_build_object('kind', batch.kind, 'restored_rows', restored));
  return restored;
end;
$$;

revoke all on function academy_v2_private.create_import_batch(text, text, jsonb, jsonb) from public, anon;
revoke all on function academy_v2_private.apply_import_batch(uuid) from public, anon;
revoke all on function academy_v2_private.revert_import_batch(uuid) from public, anon;
grant execute on function academy_v2_private.create_import_batch(text, text, jsonb, jsonb) to authenticated;
grant execute on function academy_v2_private.apply_import_batch(uuid) to authenticated;
grant execute on function academy_v2_private.revert_import_batch(uuid) to authenticated;
create function academy_v2.create_import_batch(p_kind text, p_file_name text, p_rows jsonb, p_summary jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select academy_v2_private.create_import_batch(p_kind, p_file_name, p_rows, p_summary); $$;
create function academy_v2.apply_import_batch(p_batch_id uuid)
returns integer language sql security invoker set search_path = ''
as $$ select academy_v2_private.apply_import_batch(p_batch_id); $$;
create function academy_v2.revert_import_batch(p_batch_id uuid)
returns integer language sql security invoker set search_path = ''
as $$ select academy_v2_private.revert_import_batch(p_batch_id); $$;
revoke all on function academy_v2.create_import_batch(text, text, jsonb, jsonb) from public, anon;
revoke all on function academy_v2.apply_import_batch(uuid) from public, anon;
revoke all on function academy_v2.revert_import_batch(uuid) from public, anon;
grant execute on function academy_v2.create_import_batch(text, text, jsonb, jsonb) to authenticated;
grant execute on function academy_v2.apply_import_batch(uuid) to authenticated;
grant execute on function academy_v2.revert_import_batch(uuid) to authenticated;

comment on table academy_v2.campaigns is 'Campaign master records. Budgets are for Marketing, management and audit';
comment on table academy_v2.lead_campaign_touches is 'Campaign interactions of a lead: one primary acquisition campaign, any number of later ones';
comment on table academy_v2.marketing_request_activity is 'History of a Marketing request: assignment, priority, due date and every step';
comment on table academy_v2.import_batches is 'Uploaded Pimcore and Docebo export files with their match and apply history';
comment on table academy_v2.non_working_days is 'Days that service levels skip, besides weekends. Maintained by an administrator';
