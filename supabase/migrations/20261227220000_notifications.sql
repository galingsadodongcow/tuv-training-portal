-- Wave 14C: notification center.
-- Additive: three tables, new functions, and AFTER triggers on nine tables. No existing row and no existing function changes.
--
-- * A notification tells one person about one record. It holds a number, a short text and a link. The page behind the link
--   keeps its own access rule.
-- * The same event for the same record stays one line per person (dedupe_key).
-- * A failure here never stops the business action: notify() swallows its own errors.
-- * Email: no message leaves the portal. email_outbox takes the text a mail would hold, always with the status "held".
--   The check on the status refuses any other value, and no sender exists.
--
-- Rollback: drop the nine triggers named *_notify, then the functions named notify%, my_%, mark_notification%, set_notification%
-- and prepare_my_digest, then the tables email_outbox, notification_preferences and notifications.

create table academy_v2.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references academy_v2.profiles(id) on delete cascade,
  kind text not null check (kind in ('approval', 'decision', 'returned_order', 'assignment', 'training_change', 'marketing', 'deadline', 'overdue', 'data_quality')),
  title text not null check (char_length(title) between 1 and 200),
  detail text check (char_length(detail) <= 500),
  href text not null check (href ~ '^/[a-z]' and char_length(href) <= 300),
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  -- Set when a colleague has dealt with it, or the reason for it is gone.
  closed_at timestamptz
);
create unique index notifications_one_open_line on academy_v2.notifications(recipient_id, dedupe_key) where closed_at is null;
create index notifications_recipient_idx on academy_v2.notifications(recipient_id, created_at desc);
create index notifications_key_idx on academy_v2.notifications(dedupe_key) where closed_at is null;

create table academy_v2.notification_preferences (
  profile_id uuid not null references academy_v2.profiles(id) on delete cascade,
  kind text not null check (kind in ('approval', 'decision', 'returned_order', 'assignment', 'training_change', 'marketing', 'deadline', 'overdue', 'data_quality')),
  in_app boolean not null default true,
  email text not null default 'off' check (email in ('off', 'each', 'digest')),
  updated_at timestamptz not null default now(),
  primary key (profile_id, kind)
);

create table academy_v2.email_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references academy_v2.profiles(id) on delete cascade,
  mode text not null check (mode in ('each', 'digest')),
  subject text not null,
  body text not null,
  digest_date date,
  created_at timestamptz not null default now(),
  status text not null default 'held' check (status = 'held')
);
create unique index email_outbox_one_digest on academy_v2.email_outbox(recipient_id, digest_date) where mode = 'digest';
create index email_outbox_recipient_idx on academy_v2.email_outbox(recipient_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['notifications', 'notification_preferences', 'email_outbox'] loop
    execute format('alter table academy_v2.%I enable row level security', t);
    execute format('alter table academy_v2.%I force row level security', t);
    execute format('revoke all on academy_v2.%I from public, anon, authenticated', t);
    execute format('grant select on academy_v2.%I to authenticated', t);
  end loop;
end $$;
-- Each person reads the own lines only.
create policy notifications_own on academy_v2.notifications for select to authenticated using (recipient_id = (select auth.uid()));
create policy notification_preferences_own on academy_v2.notification_preferences for select to authenticated using (profile_id = (select auth.uid()));
create policy email_outbox_own on academy_v2.email_outbox for select to authenticated using (recipient_id = (select auth.uid()));

-- Writes one event for several people. The person who acted gets none. p_cover: the scope whose cover gets a copy.
create or replace function academy_v2_private.notify(p_recipients uuid[], p_kind text, p_title text, p_detail text, p_href text, p_key text, p_cover text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  with wanted as (
    select unnest(p_recipients) as id
    union
    select d.delegate_id from academy_v2.delegations d
    where p_cover is not null and d.scope = p_cover and d.owner_id = any(p_recipients) and d.ended_at is null and today between d.starts_on and d.ends_on
  ), people as (
    select p.id, coalesce(s.in_app, true) as in_app, coalesce(s.email, 'off') as email
    from wanted w join academy_v2.profiles p on p.id = w.id and p.is_active and p.id is distinct from actor
    left join academy_v2.notification_preferences s on s.profile_id = p.id and s.kind = p_kind
  ), written as (
    insert into academy_v2.notifications as n (recipient_id, kind, title, detail, href, dedupe_key)
    select id, p_kind, left(p_title, 200), left(nullif(btrim(p_detail), ''), 500), p_href, p_key from people where in_app
    on conflict (recipient_id, dedupe_key) where closed_at is null
    do update set title = excluded.title, detail = excluded.detail, href = excluded.href, created_at = now(), read_at = null
    returning 1
  )
  insert into academy_v2.email_outbox(recipient_id, mode, subject, body)
  select id, 'each', left(p_title, 200), concat_ws(E'\n', nullif(btrim(p_detail), ''), p_href) from people where email = 'each';
exception when others then
  raise warning 'notification not written: %', sqlerrm;
end;
$$;

-- The reason for a line is gone: decided, accepted, withdrawn.
create or replace function academy_v2_private.notify_close(p_key text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  update academy_v2.notifications set closed_at = now() where dedupe_key = p_key and closed_at is null;
exception when others then
  raise warning 'notification not closed: %', sqlerrm;
end;
$$;

create or replace function academy_v2_private.notify_managers() returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(id), '{}') from academy_v2.profiles where role = 'manager' and is_active;
$$;
create or replace function academy_v2_private.notify_operations() returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(id), '{}') from academy_v2.profiles where role = 'operations' and is_active;
$$;
create or replace function academy_v2_private.notify_marketing() returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(id), '{}') from academy_v2.profiles where is_marketing and role <> 'auditor' and is_active;
$$;

create or replace function academy_v2_private.notify_quotation() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text := 'Q-' || lpad(new.quotation_number::text, 5, '0');
  customer text;
begin
  if new.approval_status is not distinct from old.approval_status then return null; end if;
  select name into customer from academy_v2.customers where id = new.customer_id;
  if new.approval_status = 'pending' then
    perform academy_v2_private.notify(academy_v2_private.notify_managers(), 'approval', label || ' waits for your approval', customer, '/sales/quotes/' || new.id, 'quotation-approval:' || new.id);
  elsif old.approval_status = 'pending' then
    perform academy_v2_private.notify_close('quotation-approval:' || new.id);
    if new.approval_status in ('approved', 'rejected') then
      perform academy_v2_private.notify(array[new.owner_id], 'decision', label || case new.approval_status when 'approved' then ' is approved' else ' is rejected' end,
        customer, '/sales/quotes/' || new.id, 'quotation-decision:' || new.id, 'sales');
    end if;
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_bid() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text := upper(new.kind) || '-' || lpad(new.request_number::text, 5, '0');
  lead record;
begin
  if new.status is not distinct from old.status then return null; end if;
  select i.owner_id, c.name into lead from academy_v2.inquiries i join academy_v2.customers c on c.id = i.customer_id where i.id = new.inquiry_id;
  if new.status = 'pending_approval' then
    perform academy_v2_private.notify(academy_v2_private.notify_managers(), 'approval', label || ' waits for your approval',
      concat_ws('. ', lead.name, 'Due ' || to_char(new.due_on, 'DD Mon YYYY')), '/rfq/' || new.id, 'bid-approval:' || new.id);
  elsif old.status = 'pending_approval' then
    perform academy_v2_private.notify_close('bid-approval:' || new.id);
    if new.status in ('approved', 'drafting') then
      perform academy_v2_private.notify(array[lead.owner_id], 'decision', label || case new.status when 'approved' then ' is approved' else ' is returned' end,
        concat_ws('. ', lead.name, case when new.status = 'drafting' then new.return_reason end), '/rfq/' || new.id, 'bid-decision:' || new.id, 'sales');
    end if;
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_pnl() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  select 'PnL of SES-' || lpad(s.session_number::text, 5, '0') into label from academy_v2.sessions s where s.id = new.session_id;
  if new.status = 'pending_approval' then
    perform academy_v2_private.notify(academy_v2_private.notify_managers(), 'approval', label || ' waits for your signature', null, '/pnl/' || new.session_id, 'pnl-approval:' || new.session_id);
  else
    perform academy_v2_private.notify_close('pnl-approval:' || new.session_id);
    if new.status in ('returned', 'signed') then
      perform academy_v2_private.notify(array[new.revenue_confirmed_by, new.costs_confirmed_by] || case when tg_op = 'UPDATE' then array[old.revenue_confirmed_by, old.costs_confirmed_by] end,
        'decision', label || case new.status when 'signed' then ' is signed' else ' is returned' end, case when new.status = 'returned' then new.return_reason end, '/pnl/' || new.session_id, 'pnl-decision:' || new.session_id);
    end if;
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_certificates() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  target uuid := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
  label text;
begin
  select 'SES-' || lpad(s.session_number::text, 5, '0') into label from academy_v2.sessions s where s.id = target;
  if tg_op = 'DELETE' then
    perform academy_v2_private.notify_close('certificates:' || target);
  elsif new.signed_at is null and (tg_op = 'INSERT' or new.requested_at is distinct from old.requested_at or old.signed_at is not null) then
    perform academy_v2_private.notify(academy_v2_private.notify_managers(), 'approval', 'Certificates of ' || label || ' wait for your signature', null, '/training/sessions/' || target || '?tab=attendance', 'certificates:' || target);
  elsif new.signed_at is not null and (tg_op = 'INSERT' or old.signed_at is null) then
    perform academy_v2_private.notify_close('certificates:' || target);
    perform academy_v2_private.notify(array[new.requested_by], 'decision', 'Certificates of ' || label || ' are signed', null, '/training/sessions/' || target || '?tab=attendance', 'certificates-signed:' || target);
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_order() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text := 'ORD-' || lpad(new.order_number::text, 5, '0');
  customer text;
  link text := '/sales/orders/' || new.id;
begin
  if new.status is not distinct from old.status and new.operations_owner_id is not distinct from old.operations_owner_id and new.operations_target_id is not distinct from old.operations_target_id then return null; end if;
  select name into customer from academy_v2.customers where id = new.customer_id;
  if new.status = 'pending_operations' and (old.status <> 'pending_operations' or new.operations_target_id is distinct from old.operations_target_id) then
    perform academy_v2_private.notify_close('order-handoff:' || new.id);
    perform academy_v2_private.notify_close('order-returned:' || new.id);
    if new.operations_target_id is null then
      perform academy_v2_private.notify(academy_v2_private.notify_operations(), 'assignment', label || ' waits in the shared queue', customer, link, 'order-handoff:' || new.id);
    else
      perform academy_v2_private.notify(array[new.operations_target_id], 'assignment', label || ' is sent to you', customer, link, 'order-handoff:' || new.id, 'operations');
    end if;
  elsif old.status = 'pending_operations' and new.status <> 'pending_operations' then
    perform academy_v2_private.notify_close('order-handoff:' || new.id);
    if new.status = 'returned' then
      perform academy_v2_private.notify(array[new.sales_owner_id], 'returned_order', label || ' is returned', concat_ws('. ', customer, new.operations_note), link, 'order-returned:' || new.id, 'sales');
    end if;
  elsif new.operations_owner_id is distinct from old.operations_owner_id and old.operations_owner_id is not null and new.operations_owner_id is not null then
    perform academy_v2_private.notify(array[old.operations_owner_id, new.operations_owner_id], 'assignment', label || ' has a new Operations owner', customer, link, 'order-owner:' || new.id, 'operations');
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_lead() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text := 'INQ-' || lpad(new.inquiry_number::text, 5, '0');
  customer text;
  previous uuid := case when tg_op = 'UPDATE' then old.owner_id end;
begin
  if new.owner_id is null or new.owner_id is not distinct from previous then return null; end if;
  select name into customer from academy_v2.customers where id = new.customer_id;
  perform academy_v2_private.notify_close('lead-owner:' || new.id);
  perform academy_v2_private.notify(array[new.owner_id], 'assignment', label || ' is assigned to you', customer, '/leads/' || new.id, 'lead-owner:' || new.id, 'sales');
  if previous is not null then
    perform academy_v2_private.notify(array[previous], 'assignment', label || ' has a new Sales owner', customer, '/leads/' || new.id, 'lead-moved:' || new.id);
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

-- A new date, another venue or a cancellation: the Operations owner and the Sales owners of the orders in this session.
create or replace function academy_v2_private.notify_session() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text := 'SES-' || lpad(new.session_number::text, 5, '0');
  what text;
  course text;
  people uuid[];
begin
  what := case when new.status = 'cancelled' and old.status <> 'cancelled' then ' is cancelled'
    when new.status in ('scheduled', 'open') and (new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at) then ' has new dates'
    when new.status in ('scheduled', 'open') and new.venue_id is distinct from old.venue_id then ' has another venue' end;
  if what is null then return null; end if;
  select title into course from academy_v2.courses where id = new.course_id;
  select array_agg(distinct o.sales_owner_id) into people from academy_v2.orders o
  where o.status <> 'cancelled' and (o.id = new.order_id or exists (
    select 1 from academy_v2.order_lines l where l.order_id = o.id and (l.session_id = new.id or exists (
      select 1 from academy_v2.participants p where p.order_line_id = l.id and p.session_id = new.id))));
  -- Sales owners first, with their cover. Then the Operations owner.
  perform academy_v2_private.notify(people, 'training_change', label || what, concat_ws('. ', course, 'Starts ' || to_char(new.starts_at at time zone 'Asia/Manila', 'DD Mon YYYY')), '/training/sessions/' || new.id, 'session-change:' || new.id, 'sales');
  perform academy_v2_private.notify(array[new.operations_owner_id], 'training_change', label || what, concat_ws('. ', course, 'Starts ' || to_char(new.starts_at at time zone 'Asia/Manila', 'DD Mon YYYY')), '/training/sessions/' || new.id, 'session-change:' || new.id, 'operations');
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_marketing_request() returns trigger language plpgsql security definer set search_path to '' as $$
declare
  label text := 'MKT-' || lpad(new.request_number::text, 5, '0');
  link text := '/marketing/requests/' || new.id;
  before_owner uuid := case when tg_op = 'UPDATE' then old.assigned_to end;
begin
  if tg_op = 'INSERT' or new.assigned_to is distinct from before_owner then
    perform academy_v2_private.notify_close('marketing-request:' || new.id);
    if new.status in ('new', 'in_progress', 'awaiting_info') then
      if new.assigned_to is null then
        perform academy_v2_private.notify(academy_v2_private.notify_marketing(), 'marketing', label || ' is new', new.title, link, 'marketing-request:' || new.id);
      else
        perform academy_v2_private.notify(array[new.assigned_to], 'marketing', label || ' is assigned to you', concat_ws('. ', new.title, 'Needed ' || to_char(new.needed_by, 'DD Mon YYYY')), link, 'marketing-request:' || new.id, 'marketing');
      end if;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('awaiting_info', 'done', 'declined', 'cancelled') then
    if new.status <> 'awaiting_info' then perform academy_v2_private.notify_close('marketing-request:' || new.id); end if;
    perform academy_v2_private.notify(array[new.requested_by], 'marketing', label || case new.status when 'awaiting_info' then ' needs information from you' when 'done' then ' is done' when 'declined' then ' is declined' else ' is cancelled' end,
      concat_ws('. ', new.title, new.response_note), link, 'marketing-answer:' || new.id);
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create or replace function academy_v2_private.notify_remediation() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status in ('resolved', 'approved_exception') then
    perform academy_v2_private.notify_close('remediation:' || new.id);
  elsif new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id or (new.status = 'reopened' and old.status <> 'reopened')) then
    if tg_op = 'UPDATE' and new.owner_id is distinct from old.owner_id then perform academy_v2_private.notify_close('remediation:' || new.id); end if;
    perform academy_v2_private.notify(array[new.owner_id], 'data_quality', case when new.status = 'reopened' then 'Data correction reopened: ' else 'Data correction for you: ' end || new.record_ref,
      concat_ws('. ', new.rule_title, 'Target ' || to_char(new.target_date, 'DD Mon YYYY')), '/data-quality/remediation?item=' || new.id, 'remediation:' || new.id);
  end if;
  return null;
exception when others then raise warning 'notification not written: %', sqlerrm; return null;
end;
$$;

create trigger quotations_notify after update of approval_status on academy_v2.quotations for each row execute function academy_v2_private.notify_quotation();
create trigger bid_requests_notify after update of status on academy_v2.bid_requests for each row execute function academy_v2_private.notify_bid();
create trigger session_pnl_notify after insert or update of status on academy_v2.session_pnl for each row execute function academy_v2_private.notify_pnl();
create trigger session_certificate_signoffs_notify after insert or update or delete on academy_v2.session_certificate_signoffs for each row execute function academy_v2_private.notify_certificates();
create trigger orders_notify after update of status, operations_owner_id, operations_target_id on academy_v2.orders for each row execute function academy_v2_private.notify_order();
create trigger inquiries_notify after insert or update of owner_id on academy_v2.inquiries for each row execute function academy_v2_private.notify_lead();
create trigger sessions_notify after update of status, starts_at, ends_at, venue_id on academy_v2.sessions for each row execute function academy_v2_private.notify_session();
create trigger marketing_requests_notify after insert or update of assigned_to, status on academy_v2.marketing_requests for each row execute function academy_v2_private.notify_marketing_request();
create trigger remediation_items_notify after insert or update of owner_id, status on academy_v2.remediation_items for each row execute function academy_v2_private.notify_remediation();

-- Dates: written when the person opens the portal, so no timer is needed. Due within two days, or past the date.
-- A line closes when the work is done or gets a new date.
create or replace function academy_v2_private.my_deadlines()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  me uuid := (select auth.uid());
  mine academy_v2.profiles%rowtype;
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  select * into mine from academy_v2.profiles where id = me and is_active;
  if mine.id is null then return 0; end if;
  with due as (
    select 'lead:' || i.id as ref, 'INQ-' || lpad(i.inquiry_number::text, 5, '0') as label, i.follow_up_on as day, coalesce(i.next_action, 'Follow up') as detail, '/leads/' || i.id as href
    from academy_v2.inquiries i where i.owner_id = me and i.status not in ('won', 'lost') and i.follow_up_on <= today + 2
    union all
    select 'bid:' || b.id, upper(b.kind) || '-' || lpad(b.request_number::text, 5, '0'), b.due_on, 'Response to the customer', '/rfq/' || b.id
    from academy_v2.bid_requests b join academy_v2.inquiries i on i.id = b.inquiry_id where i.owner_id = me and b.status in ('received', 'drafting', 'approved') and b.due_on <= today + 2
    union all
    select 'request:' || r.id, 'MKT-' || lpad(r.request_number::text, 5, '0'), r.needed_by, r.title, '/marketing/requests/' || r.id
    from academy_v2.marketing_requests r where r.status in ('new', 'in_progress', 'awaiting_info') and r.needed_by <= today + 2
      and (r.assigned_to = me or (r.assigned_to is null and mine.is_marketing and mine.role <> 'auditor'))
    union all
    select 'correction:' || m.id, m.record_ref, m.target_date, m.rule_title, '/data-quality/remediation?item=' || m.id
    from academy_v2.remediation_items m where m.owner_id = me and m.status not in ('resolved', 'approved_exception') and m.target_date <= today + 2
  ), lines as (
    select 'due:' || ref || ':' || day || case when day < today then ':overdue' else '' end as key, case when day < today then 'overdue' else 'deadline' end as kind,
      label || case when day < today then ' is overdue' when day = today then ' is due today' else ' is due ' || to_char(day, 'DD Mon YYYY') end as title, detail, href
    from due
  ), closed as (
    update academy_v2.notifications n set closed_at = now()
    where n.recipient_id = me and n.closed_at is null and n.kind in ('deadline', 'overdue') and not exists (select 1 from lines l where l.key = n.dedupe_key)
  )
  insert into academy_v2.notifications(recipient_id, kind, title, detail, href, dedupe_key)
  select me, l.kind, left(l.title, 200), left(l.detail, 500), l.href, l.key from lines l
  where coalesce((select s.in_app from academy_v2.notification_preferences s where s.profile_id = me and s.kind = l.kind), true)
  -- A line that is read stays read. "Due today" replaces "due tomorrow" in the text.
  on conflict (recipient_id, dedupe_key) where closed_at is null do update set title = excluded.title, detail = excluded.detail;
  return (select count(*) from academy_v2.notifications where recipient_id = me and closed_at is null and read_at is null)::integer;
end;
$$;

create or replace function academy_v2_private.mark_notifications_read(p_id uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare
  me uuid := (select auth.uid());
  link text;
begin
  if me is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_id is null then
    update academy_v2.notifications set read_at = now() where recipient_id = me and read_at is null;
    return null;
  end if;
  update academy_v2.notifications set read_at = coalesce(read_at, now()) where id = p_id and recipient_id = me returning href into link;
  return link;
end;
$$;

create or replace function academy_v2_private.set_notification_preference(p_kind text, p_in_app boolean, p_email text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  me uuid := (select auth.uid());
begin
  if not exists (select 1 from academy_v2.profiles where id = me and is_active) then raise exception 'An active account is required' using errcode = '42501'; end if;
  insert into academy_v2.notification_preferences(profile_id, kind, in_app, email) values (me, p_kind, coalesce(p_in_app, true), coalesce(p_email, 'off'))
  on conflict (profile_id, kind) do update set in_app = excluded.in_app, email = excluded.email, updated_at = now();
end;
$$;

-- The digest of one person for today: the unread lines of the kinds set to "digest". One per day. Held, never sent.
create or replace function academy_v2_private.prepare_my_digest()
returns integer language plpgsql security definer set search_path to '' as $$
declare
  me uuid := (select auth.uid());
  today date := (now() at time zone 'Asia/Manila')::date;
  amount integer;
  content text;
begin
  if not exists (select 1 from academy_v2.profiles where id = me and is_active) then raise exception 'An active account is required' using errcode = '42501'; end if;
  select count(*), string_agg(concat_ws('. ', n.title, n.detail) || E'\n' || n.href, E'\n\n' order by n.created_at desc) into amount, content
  from academy_v2.notifications n join academy_v2.notification_preferences s on s.profile_id = me and s.kind = n.kind and s.email = 'digest'
  where n.recipient_id = me and n.read_at is null and n.closed_at is null;
  if amount = 0 then
    delete from academy_v2.email_outbox where recipient_id = me and mode = 'digest' and digest_date = today;
    return 0;
  end if;
  insert into academy_v2.email_outbox(recipient_id, mode, subject, body, digest_date)
  values (me, 'digest', format('Academy Portal: %s open %s', amount, case when amount = 1 then 'item' else 'items' end), content, today)
  on conflict (recipient_id, digest_date) where mode = 'digest' do update set subject = excluded.subject, body = excluded.body, created_at = now();
  return amount;
end;
$$;

create or replace function academy_v2.my_notification_count() returns integer language sql security invoker set search_path to '' as $$ select academy_v2_private.my_deadlines() $$;
create or replace function academy_v2.mark_notifications_read(p_id uuid default null) returns text language sql security invoker set search_path to '' as $$ select academy_v2_private.mark_notifications_read(p_id) $$;
create or replace function academy_v2.set_notification_preference(p_kind text, p_in_app boolean, p_email text) returns void language sql security invoker set search_path to '' as $$ select academy_v2_private.set_notification_preference(p_kind, p_in_app, p_email) $$;
create or replace function academy_v2.prepare_my_digest() returns integer language sql security invoker set search_path to '' as $$ select academy_v2_private.prepare_my_digest() $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('academy_v2', 'academy_v2_private') and (p.proname in ('notify', 'my_deadlines', 'my_notification_count', 'mark_notifications_read', 'set_notification_preference', 'prepare_my_digest') or p.proname like 'notify\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
-- Signed-in people call these four only. The functions that write for other people stay closed.
grant execute on function academy_v2_private.my_deadlines(), academy_v2_private.mark_notifications_read(uuid), academy_v2_private.set_notification_preference(text, boolean, text), academy_v2_private.prepare_my_digest(),
  academy_v2.my_notification_count(), academy_v2.mark_notifications_read(uuid), academy_v2.set_notification_preference(text, boolean, text), academy_v2.prepare_my_digest() to authenticated;
