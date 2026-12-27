# 13B: waitlist review and manual promotion (W13-009)

## Before

Only a cancelled registration moved the waitlist, one person at a time. More seats left people waiting next to free seats. Operations cancelled people and entered them again.

## Now

The database reviews the waitlist after every change that frees a seat:

- capacity increases
- a participant cancels
- a participant transfers to another session
- an order releases or loses its reserved seats

The portal has no reservation expiry date. A reservation ends when its order ends, and that release is covered.

### Order of promotion

1. Free seats go to waiting seat reservations of orders, oldest reservation first.
2. Inside an order's reserved seats, people move up in waitlist order.
3. Seats that remain go to people registered without an order, in waitlist order.

Waitlist order: people moved forward by hand first, then by time of registration.

Only a scheduled or open session promotes. A cancelled, running or completed session never does.

### Manual promotion

Operations and the Administrator use "Move forward" on a waiting person, with a reason. A free seat is given at once. In a full session the person becomes first in line. The latest decision counts first. The reason is in the audit trail.

## Acceptance criteria and proof

| Criterion | Proof |
| --- | --- |
| Capacity 2 to 4 with five waiting gives the first two a seat | `supabase/tests/0016_waitlist_review.sql` |
| A cancellation and a transfer each move exactly one person | same |
| A waiting reservation gets the free seat before a person without an order | same |
| No promotion without a reason, by Sales, twice, or into a cancelled session | same |
| No overbooking under simultaneous changes | Local check with 11 parallel connections, five rounds: 11 of 11 seats filled, no double promotion |
| The roster shows the place in line, and a seat change moves the right person | `e2e/alternative-paths.spec.ts` |

## Database

`20261227120000_waitlist_review.sql`. One new column (`participants.waitlist_priority_at`), new functions and three deferred triggers. No row changes when the file runs. People who wait beside a free seat today move up at the next seat change, or with "Move forward".

### Rollback

1. Drop the triggers `sessions_waitlist_review`, `participants_waitlist_review` and `session_reservations_waitlist_review`.
2. Restore `promote_waitlist` from `20260830195609_v2_5_integrated_rollout.sql`.
3. Keep the column. The older application ignores it.
