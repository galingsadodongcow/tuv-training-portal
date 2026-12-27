-- Wave 13B (W13-009). The waitlist is reviewed after every change that frees a seat, in one documented order,
-- and Operations moves a person forward by hand with a recorded reason. Additive: one new column, new functions
-- and triggers, replaced function bodies. No row changes when this file runs.
--
-- Order of promotion:
--   1. Free seats go to waiting seat reservations of orders, oldest reservation first.
--   2. Inside an order's reserved seats, people move up in waitlist order.
--   3. Seats that remain go to people registered without an order, in waitlist order.
--   Waitlist order: people moved forward by hand (earliest first), then by registration time.
-- Only a scheduled or open session promotes. A cancelled, running or completed session never does.

alter table academy_v2.participants add column if not exists waitlist_priority_at timestamptz;
comment on column academy_v2.participants.waitlist_priority_at is
  'Set when Operations moves a waiting person to the front of the waitlist with a reason.';

-- Moves the next person who has a seat waiting. Returns null when nobody moves.
create or replace function academy_v2_private.promote_waitlist(p_session_id uuid, p_actor uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  session_row academy_v2.sessions%rowtype;
  promoted_id uuid;
begin
  -- The session row is the lock every seat change takes, so two changes never hand out the same seat.
  select * into session_row from academy_v2.sessions where id = p_session_id for update;
  if session_row.id is null or session_row.status not in ('scheduled', 'open') then return null; end if;

  -- A confirmed seat of an order that no active person holds. Every order is looked at, not only the oldest one.
  select p.id into promoted_id
  from academy_v2.participants p
  join academy_v2.session_reservations r
    on r.session_id = p.session_id and r.order_line_id = p.order_line_id and r.status <> 'released'
  where p.session_id = p_session_id and p.status = 'waitlisted'
    and r.confirmed_seats > (
      select count(*) from academy_v2.participants a
      where a.session_id = p.session_id and a.order_line_id = p.order_line_id and a.status in ('registered', 'confirmed'))
  order by p.waitlist_priority_at nulls last, p.created_at, p.participant_number
  limit 1 for update of p skip locked;

  if promoted_id is null and academy_v2_private.session_confirmed_seats(p_session_id) < session_row.capacity then
    select p.id into promoted_id
    from academy_v2.participants p
    where p.session_id = p_session_id and p.order_line_id is null and p.status = 'waitlisted'
    order by p.waitlist_priority_at nulls last, p.created_at, p.participant_number
    limit 1 for update skip locked;
  end if;

  if promoted_id is not null then
    update academy_v2.participants set status = 'registered' where id = promoted_id;
    insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, details)
    values (p_actor, 'participant.waitlist_promoted', 'participant', promoted_id::text,
      jsonb_build_object('session_id', p_session_id));
  end if;
  return promoted_id;
end;
$$;

-- Fills every free seat of one session in the order above. Safe to repeat.
create or replace function academy_v2_private.review_waitlist(p_session_id uuid, p_actor uuid)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  promoted integer := 0;
begin
  perform 1 from academy_v2.sessions where id = p_session_id and status in ('scheduled', 'open') for update;
  if not found then return 0; end if;
  perform academy_v2_private.rebalance_session_reservations(p_session_id);
  while academy_v2_private.promote_waitlist(p_session_id, p_actor) is not null loop
    promoted := promoted + 1;
  end loop;
  return promoted;
end;
$$;

-- Runs once the whole change is written, so a review never sees a half-finished transfer or move.
create or replace function academy_v2_private.waitlist_after_change()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform academy_v2_private.review_waitlist(
    case when tg_table_name = 'sessions' then (to_jsonb(new) ->> 'id')::uuid else (to_jsonb(new) ->> 'session_id')::uuid end,
    (select auth.uid()));
  return null;
end;
$$;

drop trigger if exists sessions_waitlist_review on academy_v2.sessions;
create constraint trigger sessions_waitlist_review
  after update of capacity on academy_v2.sessions deferrable initially deferred
  for each row when (new.capacity > old.capacity)
  execute function academy_v2_private.waitlist_after_change();

drop trigger if exists participants_waitlist_review on academy_v2.participants;
create constraint trigger participants_waitlist_review
  after update of status on academy_v2.participants deferrable initially deferred
  for each row when (old.status in ('registered', 'confirmed') and new.status in ('cancelled', 'transferred'))
  execute function academy_v2_private.waitlist_after_change();

drop trigger if exists session_reservations_waitlist_review on academy_v2.session_reservations;
create constraint trigger session_reservations_waitlist_review
  after update of confirmed_seats, status on academy_v2.session_reservations deferrable initially deferred
  for each row when (old.confirmed_seats is distinct from new.confirmed_seats)
  execute function academy_v2_private.waitlist_after_change();

-- Manual promotion. A free seat is given at once. Without a free seat the person goes to the front and gets the next one.
create or replace function academy_v2_private.promote_participant(p_participant_id uuid, p_reason text)
returns text language plpgsql security definer set search_path to '' as $$
declare
  actor uuid := (select auth.uid());
  person academy_v2.participants%rowtype;
  session_row academy_v2.sessions%rowtype;
  held integer;
  seat_free boolean;
begin
  if actor is null or not academy_v2_private.has_role(array['administrator', 'operations']::text[]) then
    raise exception 'Operations access required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Give the reason for moving this person forward' using errcode = '23514';
  end if;
  select * into person from academy_v2.participants where id = p_participant_id;
  if person.id is null then raise exception 'Participant not found' using errcode = 'P0002'; end if;
  select * into session_row from academy_v2.sessions where id = person.session_id for update;
  select * into person from academy_v2.participants where id = p_participant_id for update;
  if person.status <> 'waitlisted' then
    raise exception 'This person is no longer on the waitlist' using errcode = '23514';
  end if;
  if session_row.status not in ('scheduled', 'open') then
    raise exception 'The waitlist is closed for this session' using errcode = '23514';
  end if;

  perform academy_v2_private.rebalance_session_reservations(person.session_id);
  if person.order_line_id is not null then
    select count(*)::integer into held from academy_v2.participants
    where session_id = person.session_id and order_line_id = person.order_line_id and status in ('registered', 'confirmed');
    seat_free := coalesce((select confirmed_seats from academy_v2.session_reservations
      where session_id = person.session_id and order_line_id = person.order_line_id and status <> 'released'), 0) > held;
  else
    seat_free := academy_v2_private.session_confirmed_seats(person.session_id) < session_row.capacity;
  end if;

  if seat_free then
    update academy_v2.participants set status = 'registered' where id = person.id;
  else
    -- Earlier than everybody already moved forward, so the latest decision counts.
    update academy_v2.participants set waitlist_priority_at = coalesce((
      select min(waitlist_priority_at) - interval '1 second' from academy_v2.participants
      where session_id = person.session_id and status = 'waitlisted' and waitlist_priority_at is not null), now())
    where id = person.id;
  end if;
  insert into academy_v2.audit_events(actor_id, action, entity_type, entity_id, reason, details)
  values (actor, case when seat_free then 'participant.waitlist_promoted' else 'participant.waitlist_moved_forward' end,
    'participant', person.id::text, btrim(p_reason), jsonb_build_object('session_id', person.session_id, 'manual', true));
  return case when seat_free then 'registered' else 'first_in_line' end;
end;
$$;

create or replace function academy_v2.promote_participant(p_participant_id uuid, p_reason text)
returns text language sql security invoker set search_path to '' as $$
  select academy_v2_private.promote_participant(p_participant_id, p_reason);
$$;

revoke all on function academy_v2_private.promote_waitlist(uuid, uuid) from public, anon, authenticated;
revoke all on function academy_v2_private.review_waitlist(uuid, uuid) from public, anon, authenticated;
revoke all on function academy_v2_private.waitlist_after_change() from public, anon, authenticated;
revoke all on function academy_v2_private.promote_participant(uuid, text) from public, anon;
revoke all on function academy_v2.promote_participant(uuid, text) from public, anon;
grant execute on function academy_v2_private.promote_participant(uuid, text) to authenticated;
grant execute on function academy_v2.promote_participant(uuid, text) to authenticated;

-- The waiting order of one session, for the roster. Same readers as the session itself.
create or replace function academy_v2_private.session_waitlist_order(p_session_id uuid)
returns table (participant_id uuid, line_position integer, moved_forward boolean)
language sql stable security definer set search_path to '' as $$
  select p.id,
    (row_number() over (partition by p.order_line_id order by p.waitlist_priority_at nulls last, p.created_at, p.participant_number))::integer,
    p.waitlist_priority_at is not null
  from academy_v2.participants p
  where p.session_id = p_session_id and p.status = 'waitlisted' and academy_v2_private.can_view_session(p_session_id);
$$;
create or replace function academy_v2.session_waitlist_order(p_session_id uuid)
returns table (participant_id uuid, line_position integer, moved_forward boolean)
language sql stable security invoker set search_path to '' as $$
  select * from academy_v2_private.session_waitlist_order(p_session_id);
$$;
revoke all on function academy_v2_private.session_waitlist_order(uuid) from public, anon;
revoke all on function academy_v2.session_waitlist_order(uuid) from public, anon;
grant execute on function academy_v2_private.session_waitlist_order(uuid) to authenticated;
grant execute on function academy_v2.session_waitlist_order(uuid) to authenticated;
