-- Lead intake: source channel, unassigned leads, supervisor assignment, and the
-- SAP customer number required before a Sales-to-Operations handoff.

alter table academy_v2.inquiries
  add column channel text
    check (channel is null or channel in ('webshop', 'shared_mailbox', 'referral', 'social_media')),
  alter column owner_id drop not null,
  add constraint inquiries_owner_required_after_new_check
    check (owner_id is not null or status = 'new');

alter table academy_v2.customers
  add column sap_customer_number text
    check (sap_customer_number is null or sap_customer_number ~ '^[0-9]{5,10}$');
create unique index customers_sap_customer_number_key
  on academy_v2.customers(sap_customer_number) where sap_customer_number is not null;
grant update(sap_customer_number) on academy_v2.customers to authenticated;

-- An inquiry has no owner until a supervisor assigns it. The existing RLS policies
-- already limit rows without an owner to Administrators and Sales Supervisors
-- (plus Manager/Auditor read), because can_manage_sales(null) is false for others.
drop trigger inquiries_enforce_sales_owner on academy_v2.inquiries;
create trigger inquiries_enforce_sales_owner before insert or update of owner_id on academy_v2.inquiries
for each row when (new.owner_id is not null)
execute function academy_v2_private.enforce_sales_owner();

create function academy_v2_private.assign_inquiry(p_inquiry_id uuid, p_owner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  inquiry_row academy_v2.inquiries%rowtype;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not (academy_v2_private.is_sales_supervisor()
    or academy_v2_private.has_role(array['administrator']::text[])) then
    raise exception 'Sales Supervisor access required' using errcode = '42501';
  end if;
  if p_owner_id is null then
    raise exception 'Choose a Sales owner' using errcode = '23514';
  end if;

  select * into inquiry_row from academy_v2.inquiries where id = p_inquiry_id for update;
  if not found then
    raise exception 'Inquiry not found' using errcode = 'P0002';
  end if;
  -- Quotations and orders carry the owner in their keys, so ownership is fixed once quoted.
  if inquiry_row.status not in ('new', 'qualified') then
    raise exception 'Only a new or qualified inquiry can be assigned' using errcode = '23514';
  end if;
  if inquiry_row.owner_id is not distinct from p_owner_id then
    return;
  end if;

  update academy_v2.inquiries set owner_id = p_owner_id where id = p_inquiry_id;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values (actor, 'inquiry.assigned', 'inquiry', p_inquiry_id::text,
    jsonb_build_object('from_owner_id', inquiry_row.owner_id, 'to_owner_id', p_owner_id));
end;
$$;
revoke all on function academy_v2_private.assign_inquiry(uuid, uuid) from public, anon;
grant execute on function academy_v2_private.assign_inquiry(uuid, uuid) to authenticated;

create function academy_v2.assign_inquiry(p_inquiry_id uuid, p_owner_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select academy_v2_private.assign_inquiry(p_inquiry_id, p_owner_id); $$;
revoke all on function academy_v2.assign_inquiry(uuid, uuid) from public, anon;
grant execute on function academy_v2.assign_inquiry(uuid, uuid) to authenticated;

create function academy_v2_private.require_sap_customer_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from academy_v2.customers c
    where c.id = new.customer_id and c.sap_customer_number is not null
  ) then
    raise exception 'Record the SAP customer number before sending this order to Operations' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function academy_v2_private.require_sap_customer_number() from public, anon, authenticated;
create trigger orders_require_sap_customer_number before update of status on academy_v2.orders
for each row when (new.status = 'pending_operations' and old.status is distinct from new.status)
execute function academy_v2_private.require_sap_customer_number();

create function academy_v2_private.audit_sap_customer_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
  values ((select auth.uid()), 'customer.sap_number_changed', 'customer', new.id::text,
    jsonb_build_object('from', old.sap_customer_number, 'to', new.sap_customer_number));
  return new;
end;
$$;
revoke all on function academy_v2_private.audit_sap_customer_number() from public, anon, authenticated;
create trigger customers_audit_sap_number after update of sap_customer_number on academy_v2.customers
for each row when (old.sap_customer_number is distinct from new.sap_customer_number)
execute function academy_v2_private.audit_sap_customer_number();

comment on column academy_v2.inquiries.channel is 'Lead source; null only for inquiries recorded before channels existed';
comment on column academy_v2.inquiries.owner_id is 'Sales owner; null while a new lead waits for supervisor assignment';
comment on column academy_v2.customers.sap_customer_number is 'SAP customer number; required before an order is sent to Operations';
