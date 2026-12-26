-- Discounts above 10% are approved by a Manager (the Business Owner), no longer by
-- the Sales Supervisor or an Administrator. Managers already read quotations.
-- Only the approve/reject authority check changes; the rest of the function is unchanged.
create or replace function academy_v2_private.transition_quotation(
  p_quotation_id uuid,
  p_action text,
  p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  quotation_row academy_v2.quotations%rowtype;
  actor uuid := (select auth.uid());
  next_status text;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into quotation_row from academy_v2.quotations where id = p_quotation_id for update;
  if not found then raise exception 'Quotation not found' using errcode = 'P0002'; end if;

  if p_action in ('submit', 'accept') and not academy_v2_private.can_manage_sales(quotation_row.owner_id) then
    raise exception 'Quotation access denied' using errcode = '42501';
  end if;

  if p_action = 'submit' then
    if quotation_row.status <> 'draft' then raise exception 'Only a draft quotation can be submitted' using errcode = '23514'; end if;
    if not exists (select 1 from academy_v2.quotation_lines l where l.quotation_id = p_quotation_id) then
      raise exception 'Add at least one quotation line before submitting' using errcode = '23514';
    end if;
    if quotation_row.discount_percent > 10 then
      update academy_v2.quotations
      set approval_status = 'pending', approved_by = null, approved_at = null
      where id = p_quotation_id;
      next_status := 'draft';
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'quotation.approval_requested', 'quotation', p_quotation_id::text,
        jsonb_build_object('discount_percent', quotation_row.discount_percent));
    else
      update academy_v2.quotations
      set status = 'sent', approval_status = 'not_required', issued_at = now()
      where id = p_quotation_id;
      next_status := 'sent';
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'quotation.sent', 'quotation', p_quotation_id::text,
        jsonb_build_object('discount_percent', quotation_row.discount_percent));
    end if;
  elsif p_action in ('approve', 'reject') then
    if not academy_v2_private.has_role(array['manager']::text[]) then
      raise exception 'Manager approval required' using errcode = '42501';
    end if;
    if quotation_row.owner_id = actor then
      raise exception 'A quotation owner cannot approve their own discount' using errcode = '42501';
    end if;
    if quotation_row.approval_status <> 'pending' then
      raise exception 'This quotation is not pending approval' using errcode = '23514';
    end if;
    if p_action = 'reject' and char_length(btrim(coalesce(p_reason, ''))) < 5 then
      raise exception 'A rejection reason is required' using errcode = '23514';
    end if;
    if p_action = 'approve' then
      update academy_v2.quotations
      set status = 'sent', approval_status = 'approved', approved_by = actor, approved_at = now(), issued_at = now()
      where id = p_quotation_id;
      next_status := 'sent';
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
      values (actor, 'quotation.approved', 'quotation', p_quotation_id::text,
        jsonb_build_object('discount_percent', quotation_row.discount_percent));
    else
      update academy_v2.quotations
      set approval_status = 'rejected', approved_by = null, approved_at = null
      where id = p_quotation_id;
      next_status := 'draft';
      insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
      values (actor, 'quotation.rejected', 'quotation', p_quotation_id::text, btrim(p_reason),
        jsonb_build_object('discount_percent', quotation_row.discount_percent));
    end if;
  elsif p_action = 'accept' then
    if quotation_row.status <> 'sent' then raise exception 'Only a sent quotation can be accepted' using errcode = '23514'; end if;
    update academy_v2.quotations set status = 'accepted' where id = p_quotation_id;
    update academy_v2.inquiries set status = 'won' where id = quotation_row.inquiry_id;
    next_status := 'accepted';
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (actor, 'quotation.accepted', 'quotation', p_quotation_id::text, '{}'::jsonb);
  else
    raise exception 'Unsupported quotation action' using errcode = '22023';
  end if;
  return next_status;
end;
$$;
