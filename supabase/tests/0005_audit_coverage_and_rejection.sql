-- Checks for 20261227010000 and 20261227011000. Run inside a transaction that rolls back.
begin;

do $$
declare
  before_count bigint;
  entry academy_v2.audit_events%rowtype;
  customer_id uuid := (select id from academy_v2.customers order by created_at limit 1);
  contact_id uuid := (select id from academy_v2.contacts order by created_at limit 1);
begin
  -- A customer edit leaves one entry with both values.
  select count(*) into before_count from academy_v2.audit_events;
  update academy_v2.customers set industry = 'Audit coverage check' where id = customer_id;
  select * into entry from academy_v2.audit_events order by id desc limit 1;
  assert entry.action = 'customer.updated' and entry.details ->> 'industry_after' = 'Audit coverage check' and entry.details ? 'industry_before', 'customer edit is not recorded with before and after';
  assert (select count(*) from academy_v2.audit_events) = before_count + 1, 'customer edit must leave exactly one entry';

  -- An update that changes nothing leaves no entry.
  update academy_v2.customers set industry = industry where id = customer_id;
  assert (select count(*) from academy_v2.audit_events) = before_count + 1, 'an unchanged row must leave no entry';

  -- Contact phone and email are masked.
  update academy_v2.contacts set phone = '+63 2 8000 0000', email = 'audit.check@example.test' where id = contact_id;
  select * into entry from academy_v2.audit_events order by id desc limit 1;
  assert entry.action = 'contact.updated' and entry.details ->> 'phone' = 'changed' and entry.details ->> 'email' = 'changed', 'contact phone and email must be masked';
  assert entry.details::text not like '%8000 0000%' and entry.details::text not like '%audit.check%', 'contact values leaked into the audit entry';

  -- Audit entries stay closed to the application roles for writes.
  assert not has_table_privilege('authenticated', 'academy_v2.audit_events', 'UPDATE'), 'authenticated must not update audit entries';
  assert not has_table_privilege('authenticated', 'academy_v2.audit_events', 'DELETE'), 'authenticated must not delete audit entries';
  assert not has_function_privilege('anon', 'academy_v2.quotation_rejection(uuid)', 'EXECUTE'), 'anon must not read rejections';
end;
$$;

rollback;
