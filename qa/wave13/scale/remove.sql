-- Removes the Wave 13 synthetic volume from a LOCAL stack.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
create temp table gone_customers on commit drop as select id from academy_v2.customers where name like 'W13 Scale Customer %';
create temp table gone_sessions on commit drop as select id from academy_v2.sessions where notes = 'W13 scale session';
delete from academy_v2.audit_events where details->>'source' = 'w13-scale';
delete from academy_v2.participants where session_id in (select id from gone_sessions);
delete from academy_v2.session_schedule_blocks where session_id in (select id from gone_sessions);
delete from academy_v2.sessions where id in (select id from gone_sessions);
delete from academy_v2.order_lines where order_id in (select id from academy_v2.orders where customer_id in (select id from gone_customers));
delete from academy_v2.orders where customer_id in (select id from gone_customers);
delete from academy_v2.quotation_lines where quotation_id in (select id from academy_v2.quotations where customer_id in (select id from gone_customers));
delete from academy_v2.quotations where customer_id in (select id from gone_customers);
delete from academy_v2.inquiries where customer_id in (select id from gone_customers);
delete from academy_v2.contacts where customer_id in (select id from gone_customers);
delete from academy_v2.customers where id in (select id from gone_customers);
commit;
analyze;
