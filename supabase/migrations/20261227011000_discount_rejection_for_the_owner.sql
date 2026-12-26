-- The reason of a rejected discount, for the people who read the quotation.
-- The reason stays where it was recorded (the audit trail). This function returns only the latest
-- rejection of one quotation, and only to a caller whom the quotation read rule already lets in.
-- No approval threshold and no approval authority changes.

create function academy_v2_private.quotation_rejection(p_quotation_id uuid)
returns table (reason text, decided_at timestamptz, decided_by text, discount_percent numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select e.reason, e.occurred_at, p.full_name, nullif(e.details ->> 'discount_percent', '')::numeric
  from academy_v2.audit_events e
  left join academy_v2.profiles p on p.id = e.actor_id
  where e.entity_type = 'quotation' and e.entity_id = p_quotation_id::text and e.action = 'quotation.rejected'
  order by e.occurred_at desc, e.id desc
  limit 1;
$$;

revoke all on function academy_v2_private.quotation_rejection(uuid) from public, anon;
grant execute on function academy_v2_private.quotation_rejection(uuid) to authenticated;

-- Runs with the caller's rights: the join to quotations applies the quotation read rule.
create function academy_v2.quotation_rejection(p_quotation_id uuid)
returns table (reason text, decided_at timestamptz, decided_by text, discount_percent numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.reason, r.decided_at, r.decided_by, r.discount_percent
  from academy_v2.quotations q
  cross join lateral academy_v2_private.quotation_rejection(q.id) r
  where q.id = p_quotation_id and q.approval_status = 'rejected';
$$;

revoke all on function academy_v2.quotation_rejection(uuid) from public, anon;
grant execute on function academy_v2.quotation_rejection(uuid) to authenticated;

comment on function academy_v2.quotation_rejection(uuid) is 'Latest discount rejection of a quotation the caller may read: reason, time, decision maker';
