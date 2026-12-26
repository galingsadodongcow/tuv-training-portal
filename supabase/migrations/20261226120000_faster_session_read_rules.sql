-- Faster read rules for sessions, their schedule blocks and their reservations.
--
-- The old rules called can_view_session() once per row. With a full year on the
-- calendar (562 sessions, 1,154 schedule blocks) every page that reads sessions
-- paid for about 1,700 function calls. The rules below decide the same thing,
-- but answer the common cases from the row itself plus one role lookup per
-- query. can_view_session() still decides the rest, so who sees what is unchanged.

drop policy sessions_scoped_read on academy_v2.sessions;
create policy sessions_scoped_read on academy_v2.sessions
for select to authenticated
using (
  (select academy_v2_private.has_role(array['administrator', 'operations']::text[]))
  or (
    offering_type = 'public'
    and publication_status in ('published', 'closed')
    and (select academy_v2_private.has_role(array['administrator', 'operations', 'sales', 'manager', 'auditor']::text[]))
  )
  or (
    offering_type = 'internal'
    and (select academy_v2_private.has_role(array['administrator', 'operations', 'manager', 'auditor']::text[]))
  )
  -- Sessions reached through a quotation, a reservation or an order.
  or academy_v2_private.can_view_session(id)
);

-- A child row is readable when its session is. The session rule above runs once
-- for the whole query, not once per child row.
drop policy session_schedule_blocks_scoped_read on academy_v2.session_schedule_blocks;
create policy session_schedule_blocks_scoped_read on academy_v2.session_schedule_blocks
for select to authenticated
using (session_id in (select s.id from academy_v2.sessions s));

drop policy session_reservations_scoped_read on academy_v2.session_reservations;
create policy session_reservations_scoped_read on academy_v2.session_reservations
for select to authenticated
using (session_id in (select s.id from academy_v2.sessions s));
