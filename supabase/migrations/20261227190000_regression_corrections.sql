-- Wave 13E. Five corrections found by the open scenarios. No row is changed or deleted.
-- Rollback: docs/wave-13/13E-regression.md.

-- 1. A cancelled or transferred person comes back to the same session.
-- Before: the closed registration kept the email address and employee reference of the session,
-- so a second registration, or a transfer back, was refused as a duplicate.
-- Two active registrations with one address stay refused.
create unique index participants_session_email_active_key
  on academy_v2.participants (session_id, lower(email))
  where email is not null and status not in ('cancelled', 'transferred');
create unique index participants_session_reference_active_key
  on academy_v2.participants (session_id, employee_reference)
  where employee_reference is not null and status not in ('cancelled', 'transferred');
drop index academy_v2.participants_session_email_key;
alter table academy_v2.participants drop constraint participants_session_id_employee_reference_key;

-- 2. Operations reads the lines of an order that was returned after the handoff.
-- Before: the order was readable, its lines were not.
alter policy order_lines_scoped_read on academy_v2.order_lines using (
  exists (
    select 1 from academy_v2.orders o
    where o.id = order_lines.order_id
      and (
        (select academy_v2_private.can_manage_sales(o.sales_owner_id))
        or (select academy_v2_private.has_role(array['manager', 'auditor']::text[]))
        or (
          (o.status in ('pending_operations', 'with_operations', 'fulfillment', 'completed')
            or (o.status = 'returned' and o.handoff_sent_at is not null))
          and (select academy_v2_private.has_role(array['operations']::text[]))
        )
      )
  )
);

-- 3. "Today" is the Philippine date.
-- Before: current_date was the UTC date, one day behind between midnight and 08:00 in Manila.
alter function academy_v2_private.prepare_order(uuid, date, text) set timezone to 'Asia/Manila';
alter function academy_v2_private.prepare_order_v2(uuid, date, text, uuid) set timezone to 'Asia/Manila';
alter function academy_v2_private.create_quotation_from_inquiry(uuid) set timezone to 'Asia/Manila';
alter function academy_v2_private.apply_setup_import(uuid, bigint[]) set timezone to 'Asia/Manila';
alter table academy_v2.course_prices alter column effective_from set default (now() at time zone 'Asia/Manila')::date;

-- 4. A trainer qualification has to cover the whole schedule block, not its first minute.
CREATE OR REPLACE FUNCTION academy_v2_private.validate_block_trainer(p_session_id uuid, p_block_id uuid, p_course_id uuid, p_trainer_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- A session can wait for its trainer. Operations assigns one later.
  if p_trainer_id is null then
    return;
  end if;

  if not exists (
    select 1
    from academy_v2.trainers t
    join academy_v2.trainer_courses tc on tc.trainer_id = t.id
    where t.id = p_trainer_id
      and t.is_active
      and tc.course_id = p_course_id
      and tc.is_active
      and (tc.qualified_until is null or tc.qualified_until >= (greatest(p_starts_at, p_ends_at - interval '1 second') at time zone 'Asia/Manila')::date)
  ) then
    raise exception 'Choose an active trainer who is qualified for this course on the schedule date' using errcode = '23514';
  end if;

  if exists (
    select 1 from academy_v2.trainer_unavailability u
    where u.trainer_id = p_trainer_id and u.is_active
      and u.starts_at < p_ends_at and u.ends_at > p_starts_at
  ) then
    raise exception 'Trainer is marked unavailable during this schedule block' using errcode = '23P01';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academy_v2.schedule_blocks', 0));

  if exists (
    select 1
    from academy_v2.session_schedule_blocks b
    join academy_v2.sessions s on s.id = b.session_id
    where b.trainer_id = p_trainer_id
      and b.id is distinct from p_block_id
      and b.session_id is distinct from p_session_id
      and s.status in ('scheduled', 'open', 'in_progress')
      and b.starts_at < p_ends_at and b.ends_at > p_starts_at
  ) then
    raise exception 'Trainer has another schedule block during this time' using errcode = '23P01';
  end if;
end;
$function$;

-- 5. A public session withdrawn from Sales stays readable for the people who sign its PnL.
CREATE OR REPLACE FUNCTION academy_v2_private.can_view_session(p_session_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from academy_v2.sessions s
    where s.id = p_session_id
      and (
        (
          s.offering_type = 'public'
          and s.publication_status in ('published', 'closed')
          and academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[])
        )
        or (
          s.offering_type = 'internal'
          and academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[])
        )
        or exists (
          select 1
          from academy_v2.quotation_lines ql
          join academy_v2.quotations q on q.id = ql.quotation_id
          where ql.session_id = s.id
            and academy_v2_private.can_manage_sales(q.owner_id)
        )
        or exists (
          select 1
          from academy_v2.session_reservations r
          join academy_v2.order_lines l on l.id = r.order_line_id
          where r.session_id = s.id
            and academy_v2_private.can_view_delivery_order(l.order_id)
        )
        or (s.order_id is not null and academy_v2_private.can_view_delivery_order(s.order_id))
        or academy_v2_private.has_role(array['administrator', 'operations']::text[])
        -- Whoever reads the PnL record of a session also reads the session it belongs to.
        or (
          (academy_v2_private.has_role(array['manager', 'auditor']::text[]) or academy_v2_private.is_sales_supervisor())
          and exists (select 1 from academy_v2.session_pnl f where f.session_id = s.id)
        )
      )
  );
$function$;
