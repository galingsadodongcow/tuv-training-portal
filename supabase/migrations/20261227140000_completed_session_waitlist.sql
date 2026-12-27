-- Wave 13B (W13-038). People still on the waitlist when a session completes no longer stay "waitlisted" forever.
-- They are released with their history and get one follow-up, the same way a cancelled session does it.
-- Additive: one wider check, one new function and trigger, one replaced reader. No row changes when this file runs.

alter table academy_v2.participants drop constraint participants_release_reason_check;
alter table academy_v2.participants add constraint participants_release_reason_check
  check (release_reason is null or release_reason in ('session_cancelled', 'session_completed'));

create or replace function academy_v2_private.close_completed_waitlist()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  released integer;
begin
  with moved as (
    update academy_v2.participants p
    set status_before_release = p.status, status = 'cancelled', release_reason = 'session_completed', followup_status = 'open'
    where p.session_id = new.id and p.status = 'waitlisted'
    returning p.id
  )
  select count(*)::integer into released from moved;
  if released > 0 then
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values ((select auth.uid()), 'session.waitlist_closed', 'session', new.id::text, jsonb_build_object('participants_released', released));
  end if;
  return null;
end;
$$;
revoke all on function academy_v2_private.close_completed_waitlist() from public, anon, authenticated;

drop trigger if exists sessions_close_waitlist_on_complete on academy_v2.sessions;
create trigger sessions_close_waitlist_on_complete
  after update of status on academy_v2.sessions
  for each row when (old.status <> 'completed' and new.status = 'completed')
  execute function academy_v2_private.close_completed_waitlist();

-- Same readers and columns as before. A completed session has no cancellation reason.
create or replace function academy_v2_private.cancellation_followups()
returns table(participant_id uuid, participant_number bigint, full_name text, status_before_release text, followup_status text, followup_note text, followup_at timestamp with time zone, session_id uuid, session_number bigint, course_name text, starts_at timestamp with time zone, cancellation_reason text, released_at timestamp with time zone, customer_id uuid, customer_name text, order_id uuid, order_number bigint, sales_owner_id uuid)
language sql stable security definer set search_path to '' as $$
  select p.id, p.participant_number, p.full_name, p.status_before_release,
         p.followup_status, p.followup_note, p.followup_at,
         s.id, s.session_number, c.title, s.starts_at, s.cancellation_reason, p.updated_at,
         p.customer_id, cu.name, o.id, o.order_number, o.sales_owner_id
  from academy_v2.participants p
  join academy_v2.sessions s on s.id = p.session_id
  join academy_v2.courses c on c.id = s.course_id
  left join academy_v2.customers cu on cu.id = p.customer_id
  left join academy_v2.order_lines ol on ol.id = p.order_line_id
  left join academy_v2.orders o on o.id = ol.order_id
  where p.release_reason in ('session_cancelled', 'session_completed')
    and (
      academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[])
      or (academy_v2_private.has_role(array['sales']::text[])
          and (academy_v2_private.is_sales_supervisor() or o.sales_owner_id = (select auth.uid())))
    )
$$;
