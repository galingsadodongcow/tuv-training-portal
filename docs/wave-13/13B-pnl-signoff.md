# Wave 13B, part 2: PnL stages and final sign-off (W13-010, release blocker)

## Stages

| Label | Meaning |
| --- | --- |
| Estimated PnL | Session not completed, no figures entered. The order value is shown as the estimate. |
| Forecast PnL | Session not completed, figures entered. They never go to sign-off. |
| Pending confirmation | Session completed. The Sales Supervisor or Operations has not confirmed the actual figures yet. |
| Actual PnL | Figures confirmed after delivery by both teams. |
| Pending Manager approval | Actual figures from both teams wait for the Manager. |
| Approved final PnL | Signed by a Manager who confirmed none of the figures. |

## Acceptance criteria

| Rule | Proof |
| --- | --- |
| Figures before delivery are stored as forecast and never open sign-off. | `supabase/tests/0014_pnl_signoff_conditions.sql`, `e2e/session-pnl.spec.ts` |
| A Manager signs only a completed session. | Rule test |
| Sign-off needs revenue confirmed after delivery by the Sales Supervisor and costs confirmed after delivery by Operations. | Rule test, browser test |
| Confirmed revenue is compared with the order value of the session. A difference needs a stated reason. | Rule test, browser test |
| The order value changes after confirmation: the Manager is refused and returns the PnL. | Rule test |
| The signature event carries revenue, order value, difference, total cost and both confirmers. | Rule test |
| A return clears both confirmations. | Rule test |
| Formatted amounts such as 100,000.00 keep their value. | `src/features/pnl/rules.test.ts`, browser test |

Order value: confirmed seats of active reservations and private order lines, each at the net order price, in PHP, without cancelled orders. Direct registrations have no order, so their revenue shows as a difference and needs a reason. SAP remains the financial system of record. The portal stores no invoices or payments.

## Database update

File: `supabase/migrations/20261227100000_pnl_signoff_conditions.sql`. Four new columns on `session_pnl`, two new functions, three replaced function bodies. `confirm_session_revenue` gains an optional third argument, so the earlier call keeps working. No row changes.

A PnL that waited for sign-off before this update keeps its status. The Manager is refused with a message, returns the PnL, and both teams confirm again after delivery.

### Rollback

Restore `confirm_session_revenue`, `confirm_session_costs` and `decide_session_pnl` from `20261225180000_session_pnl.sql`, drop `session_order_value` and `read_session_order_value`. The four columns stay unused.
