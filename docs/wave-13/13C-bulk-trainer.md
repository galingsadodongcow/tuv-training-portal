# Wave 13C: one trainer for many sessions (directive section 3D)

Page: Training delivery, "Assign trainers" (`/training/assign`). Administrator and Operations.

1. Choose the trainer. The list shows the upcoming sessions without a trainer for which this person is qualified.
2. Choose the sessions. One box chooses the whole list, up to 100.
3. Check. Every session shows Ready, Already assigned or Not possible, with the reason. Nothing is saved.
4. Assign the ready ones. The result names every chosen session.

## Rules

The check and the save run the same database code, session by session, with the rules of a single assignment:

| Check | Source |
| --- | --- |
| Qualification for the course | trainer qualifications |
| Qualification valid on every training day | qualification end date against each day |
| Availability | trainer time off |
| Schedule conflict | every other session, and the other chosen sessions |
| Delivery mode | a note when the trainer has another place or another delivery mode on the same day |
| Existing trainer | never changed here. The row names the trainer |
| Changed meanwhile | the row says that a colleague changed the session |

Trainer qualifications hold no delivery mode, so a missing one is not refused. The note is a hint, not a block.

One refused session does not stop the others. The save of a session with several days is complete or not at all.

## Audit

Each saved session has its own entry (`session.trainer_assigned`). The run has one entry on the trainer (`trainer.bulk_assigned`) with the number chosen, assigned and refused, and each reason.

## Database

`20261227160000_bulk_trainer_assignment.sql`. Two new functions, no row changes. Apply before the page goes live.

Rollback: drop `academy_v2.assign_trainer_to_sessions` and `academy_v2_private.assign_trainer_to_sessions`.

Tests: `supabase/tests/0020_bulk_trainer_assignment.sql`, `src/features/delivery/bulkTrainer.test.ts`, `e2e/bulk-trainer.spec.ts`.
