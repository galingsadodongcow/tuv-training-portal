# Wave 13B, part 1: shared Operations queue (W13-013)

## Acceptance criteria

| Rule | Proof |
| --- | --- |
| Sales sends an order to the shared Operations queue. Naming a person is optional. | `supabase/tests/0013_operations_queue.sql`, `e2e/operations-queue.spec.ts` |
| Every Operations person sees every pending handoff, who holds it and how long it has waited. | Page `/order-queue`, `src/features/sales/operationsQueue.test.ts` |
| A colleague takes over a handoff addressed to another person, with a stated reason. | Rule test, browser test |
| One acceptance only. The second person gets "This order is not pending Operations review". | Rule test, browser test |
| An accepted order moves to another active Operations person, with a reason. Sales does not move it. | Rule test, browser test |
| Sales or Operations re-addresses a waiting handoff, or moves it to the shared queue, with a reason. | Rule test |
| Each change of responsibility is an audit event with the person before and after. | Rule test |
| Operations keeps sight of an order it returned to Sales. | Rule test, browser test |

Views on the queue page: waiting for acceptance, unassigned, mine, with colleagues, start date passed, returned to Sales, accepted.

## Open business point

"Overdue" on the queue means the requested start date has passed. No service level for accepting a handoff is approved, so the page shows the waiting days and sets no limit of its own.

## Database update

File: `supabase/migrations/20261227090000_operations_queue.sql`. Additive. It replaces the bodies of `transition_order` and `prepare_order_v2`, adds `set_order_operations_owner`, and widens the Operations read rule on orders to returned orders that were sent before. No row changes.

### Rollback

Restore `transition_order` and `prepare_order_v2` from `20260830195609_v2_5_integrated_rollout.sql`, and the `orders_scoped_read` policy without the returned clause. Drop `set_order_operations_owner`.
