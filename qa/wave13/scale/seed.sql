-- Wave 13 synthetic volume for a LOCAL stack. Never run on production.
-- Usage: psql "$LOCAL_DB" -v target=5000 -f qa/wave13/scale/seed.sql
-- Brings the number of "W13 Scale" customers, leads and participants up to :target, with quotations for half the leads,
-- orders for a quarter, one session per 20 participants and two audit events per lead. Rows are consistent with each other.
\set ON_ERROR_STOP 1
select current_database() as db, inet_server_addr() as host \gset
\if :{?target} \else \set target 1000 \endif
begin;
set local session_replication_role = replica; -- skips audit and rule triggers for the bulk load only
create temp table w13 on commit drop as
select (select count(*) from academy_v2.customers where name like 'W13 Scale Customer %')::int as have, :target::int as want,
  (select id from academy_v2.profiles where role = 'administrator' order by created_at limit 1) as admin,
  (select id from academy_v2.profiles where role = 'operations' order by created_at limit 1) as ops,
  (select id from academy_v2.venues where name like 'Microsoft Teams%' limit 1) as venue;
create temp table w13_reps on commit drop as select id, row_number() over (order by created_at) as n from academy_v2.profiles where role = 'sales' and is_active;
create temp table w13_courses on commit drop as select c.id, row_number() over (order by c.code) as n, (select amount from academy_v2.course_prices p where p.course_id = c.id and p.is_active order by amount limit 1) as price from academy_v2.courses c where c.is_active and exists (select 1 from academy_v2.course_prices p where p.course_id = c.id and p.is_active);
create temp table w13_trainers on commit drop as select id, row_number() over (order by name) as n from academy_v2.trainers where is_active;

create temp table w13_new on commit drop as
select g as i, gen_random_uuid() as customer_id, gen_random_uuid() as contact_id, gen_random_uuid() as lead_id, gen_random_uuid() as quote_id, gen_random_uuid() as order_id, gen_random_uuid() as line_id,
  (select id from w13_reps where n = 1 + g % (select count(*) from w13_reps)) as rep,
  (select id from w13_courses where n = 1 + g % (select count(*) from w13_courses)) as course,
  (select price from w13_courses where n = 1 + g % (select count(*) from w13_courses)) as price,
  timestamptz '2026-01-05 01:00+00' + (g % 350) * interval '1 day' + (g % 9) * interval '1 hour' as at
from w13, generate_series(have + 1, want) g;

insert into academy_v2.customers(id, name, email_domain, industry, status, created_by, created_at, sap_customer_number)
select customer_id, 'W13 Scale Customer ' || lpad(i::text, 6, '0'), 'scale' || i || '.qa-synthetic.test', (array['Manufacturing','Food','Energy','Logistics','Services'])[1 + i % 5], 'active', rep, at, case when i % 3 = 0 then null else (1000000 + i)::text end from w13_new;
insert into academy_v2.contacts(id, customer_id, full_name, email, created_by, created_at)
select contact_id, customer_id, 'W13 Scale Contact ' || i, 'contact' || i || '@scale' || i || '.qa-synthetic.test', rep, at from w13_new;
insert into academy_v2.inquiries(id, customer_id, contact_id, course_id, owner_id, status, requirement_summary, participant_estimate, channel, follow_up_on, created_at, updated_at)
select lead_id, customer_id, contact_id, course, case when i % 10 = 0 then null else rep end,
  case when i % 10 = 0 then 'new' when i % 4 = 0 then 'won' when i % 2 = 0 then 'quoted' when i % 7 = 0 then 'lost' else 'qualified' end,
  'W13 scale requirement ' || i || ' for ' || (3 + i % 12) || ' seats', 3 + i % 12, (array['webshop','shared_mailbox','referral','social_media'])[1 + i % 4], (at + interval '10 days')::date, at, at from w13_new;
insert into academy_v2.quotations(id, inquiry_id, customer_id, contact_id, owner_id, status, discount_percent, approval_status, issued_at, valid_until, created_at, updated_at)
select quote_id, lead_id, customer_id, contact_id, rep, case when i % 4 = 0 then 'accepted' else 'sent' end, (i % 3) * 5, 'not_required', at, (at + interval '30 days')::date, at, at from w13_new where i % 2 = 0 and i % 10 <> 0;
insert into academy_v2.quotation_lines(quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
select quote_id, course, 'virtual', 3 + i % 12, price, 'PHP', 'operations_to_assign' from w13_new where i % 2 = 0 and i % 10 <> 0;
insert into academy_v2.orders(id, quotation_id, inquiry_id, customer_id, contact_id, sales_owner_id, operations_owner_id, operations_target_id, status, requested_start_date, delivery_notes, handoff_sent_at, reviewed_at, created_at, updated_at)
select order_id, quote_id, lead_id, customer_id, contact_id, rep, (select ops from w13), (select ops from w13), (array['with_operations','fulfillment','completed','pending_operations'])[1 + (i / 4) % 4], (at + interval '40 days')::date, 'W13 scale order notes for volume testing.', at, at, at, at from w13_new where i % 4 = 0 and i % 10 <> 0;
insert into academy_v2.order_lines(id, order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent)
select line_id, order_id, course, 'virtual', 3 + i % 12, round(price * (1 - ((i % 3) * 5) / 100.0), 2), 'PHP', 'operations_to_assign' from w13_new where i % 4 = 0 and i % 10 <> 0;

-- One online session per 20 new rows, spread over 2027 and 2028, with one schedule block each.
create temp table w13_sessions on commit drop as
select g as k, gen_random_uuid() as session_id, (select id from w13_courses where n = 1 + g % (select count(*) from w13_courses)) as course,
  (select id from w13_trainers where n = 1 + g % (select count(*) from w13_trainers)) as trainer,
  timestamptz '2027-01-04 01:00+00' + (g % 520) * interval '1 day' as starts
from w13, generate_series(have / 20 + 1, want / 20) g;
insert into academy_v2.sessions(id, course_id, learning_type, trainer_id, venue_id, operations_owner_id, status, starts_at, ends_at, capacity, minimum_participants, created_by, offering_type, publication_status, notes)
select session_id, course, 'virtual', trainer, (select venue from w13), (select ops from w13), 'open', starts, starts + interval '32 hours', 25, 8, (select ops from w13), 'public', 'published', 'W13 scale session' from w13_sessions;
insert into academy_v2.session_schedule_blocks(session_id, block_number, trainer_id, venue_id, starts_at, ends_at)
select session_id, 1, trainer, (select venue from w13), starts, starts + interval '32 hours' from w13_sessions;
insert into academy_v2.participants(session_id, customer_id, full_name, email, status, created_by, created_at)
select s.session_id, n.customer_id, 'W13 Scale Participant ' || n.i, 'p' || n.i || '@scale.qa-synthetic.test', case when n.i % 20 >= 18 then 'waitlisted' else 'registered' end, (select ops from w13), n.at
from w13_new n join w13_sessions s on s.k = (n.i - 1) / 20 + 1;
insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details, occurred_at)
select rep, (array['inquiry.created','inquiry.qualified'])[1 + x], 'inquiry', lead_id::text, jsonb_build_object('source', 'w13-scale'), at + x * interval '1 hour' from w13_new, generate_series(0, 1) x;
commit;
analyze;
select (select count(*) from academy_v2.customers) customers, (select count(*) from academy_v2.inquiries) leads, (select count(*) from academy_v2.quotations) quotations, (select count(*) from academy_v2.orders) orders, (select count(*) from academy_v2.sessions) sessions, (select count(*) from academy_v2.participants) participants, (select count(*) from academy_v2.audit_events) audit_events;
