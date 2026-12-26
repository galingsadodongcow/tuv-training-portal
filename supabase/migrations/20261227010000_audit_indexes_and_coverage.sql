-- Audit trail: indexes for the Audit page, and entries for changes that left no entry before.
-- Additive only. No row of audit_events is changed or removed, and no audit entry can be edited or deleted.

-- The Audit page reads newest first, a page at a time, with optional action filters.
create index if not exists audit_events_time_idx on academy_v2.audit_events (occurred_at desc, id desc);
create index if not exists audit_events_action_time_idx on academy_v2.audit_events (action, occurred_at desc, id desc);

-- One trigger function for master data. Arguments:
--   1 entity type, 2 watched columns (comma list, empty = every column),
--   3 masked columns (comma list: the entry says that the value changed, never the value),
--   4 columns that another entry already covers (comma list, skipped here),
--   5 context column copied into the entry so the Audit page can link the record (optional).
create or replace function academy_v2_private.audit_master_data_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entity text := tg_argv[0];
  watched text[] := case when coalesce(tg_argv[1], '') = '' then null else string_to_array(tg_argv[1], ',') end;
  masked text[] := string_to_array(coalesce(tg_argv[2], ''), ',');
  covered text[] := string_to_array(coalesce(tg_argv[3], ''), ',');
  context_column text := nullif(coalesce(tg_argv[4], ''), '');
  bookkeeping constant text[] := array['id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'version'];
  after_row jsonb := to_jsonb(new);
  before_row jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  entry jsonb := '{}'::jsonb;
  column_name text;
  actor uuid := (select p.id from academy_v2.profiles p where p.id = (select auth.uid()));
begin
  for column_name in select key from jsonb_object_keys(after_row) as key order by key loop
    continue when column_name = any(bookkeeping) or column_name = any(covered);
    continue when watched is not null and not (column_name = any(watched));
    if tg_op = 'INSERT' then
      continue when after_row -> column_name = 'null'::jsonb;
      if column_name = any(masked) then
        entry := entry || jsonb_build_object(column_name, 'recorded');
      else
        entry := entry || jsonb_build_object(column_name, after_row -> column_name);
      end if;
    elsif (before_row -> column_name) is distinct from (after_row -> column_name) then
      if column_name = any(masked) then
        entry := entry || jsonb_build_object(column_name, 'changed');
      else
        entry := entry || jsonb_build_object(column_name || '_before', before_row -> column_name, column_name || '_after', after_row -> column_name);
      end if;
    end if;
  end loop;

  -- An update that touches no watched column leaves no entry.
  if tg_op = 'UPDATE' and entry = '{}'::jsonb then
    return new;
  end if;
  if context_column is not null and after_row ? context_column then
    entry := entry || jsonb_build_object(context_column, after_row -> context_column);
  end if;

  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, entity || case when tg_op = 'INSERT' then '.created' else '.updated' end, entity, (after_row ->> 'id'), entry);
  return new;
end;
$$;

revoke all on function academy_v2_private.audit_master_data_change() from public, anon, authenticated;

-- Customers. The SAP number already has its own entry (customer.sap_number_changed).
create trigger customers_audit after insert or update on academy_v2.customers
for each row execute function academy_v2_private.audit_master_data_change('customer', '', '', 'sap_customer_number');

-- Contacts. Email and phone are personal data: the entry says that they changed, not what they are.
create trigger contacts_audit after insert or update on academy_v2.contacts
for each row execute function academy_v2_private.audit_master_data_change('contact', '', 'email,phone', '', 'customer_id');

-- Leads. Creation and status. Ownership already has its own entries (inquiry.assigned, inquiry.claimed).
create trigger inquiries_audit_created after insert on academy_v2.inquiries
for each row execute function academy_v2_private.audit_master_data_change('inquiry', 'status,channel,customer_id,course_id,owner_id');
create trigger inquiries_audit_status after update of status on academy_v2.inquiries
for each row execute function academy_v2_private.audit_master_data_change('inquiry', 'status');

-- Training catalogue, prices, trainers, qualifications and venues.
create trigger courses_audit after insert or update on academy_v2.courses
for each row execute function academy_v2_private.audit_master_data_change('course');
create trigger course_prices_audit after insert or update on academy_v2.course_prices
for each row execute function academy_v2_private.audit_master_data_change('course_price', '', '', '', 'course_id');
create trigger trainers_audit after insert or update on academy_v2.trainers
for each row execute function academy_v2_private.audit_master_data_change('trainer');
create trigger trainer_courses_audit after insert or update on academy_v2.trainer_courses
for each row execute function academy_v2_private.audit_master_data_change('trainer_qualification', '', '', '', 'trainer_id');
create trigger venues_audit after insert or update on academy_v2.venues
for each row execute function academy_v2_private.audit_master_data_change('venue');

comment on function academy_v2_private.audit_master_data_change() is 'Writes one audit entry per master data insert or update, with before and after values of the changed columns';
