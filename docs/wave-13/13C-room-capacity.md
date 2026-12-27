# Wave 13C: room capacity (W13-027)

## Rule

| State of the session | Seats above the room |
| --- | --- |
| Draft (not published, no Go, not open) | Saves. The form, the session page, the calendar and Training readiness warn. |
| Published, Go recorded or open for registration | Refused, with the ways out in the message. |
| Virtual | No room limit. |

The limit is the smaller of venue and room, over every day of the session. Seats equal to the limit pass.

Ways out named in the message: a larger room, fewer seats, a second session for part of the group, or online delivery.

## Acceptance

- A draft with 11 seats in a room of 10 saves and shows the warning.
- Publication and Go refuse that draft. After a correction both work.
- A published session does not grow above its room and does not move to a room that is too small.
- One save changes room and seats together.
- A second day in a smaller room is refused for a published session.
- 500 virtual seats publish.

Tests: `supabase/tests/0019_room_capacity.sql`, `src/features/delivery/roomLimit.test.ts`, `e2e/setup.spec.ts`.

## Limits

- The portal has no hybrid delivery type. A session is classroom, virtual or onsite. A mixed group runs as one physical and one virtual session today, and each follows its own rule. A hybrid type changes courses, prices, quotations and orders, and waits for a decision.
- A room whose capacity is lowered later does not change published sessions. Training readiness lists them.

## Database

`20261227150000_room_capacity.sql`. Additive: three functions, two triggers, four replaced function bodies. No row changes. Apply before the pages go live, because the pages say that a draft saves.

Rollback: drop the triggers `sessions_room_capacity` and `session_schedule_blocks_room_capacity`, drop the three functions, and restore `validate_schedule_block` (20261226160000), `set_session_venue_and_seats`, `publish_session` and `decide_session_go_no_go` from their earlier migrations. Drafts above their room stay as they are.
