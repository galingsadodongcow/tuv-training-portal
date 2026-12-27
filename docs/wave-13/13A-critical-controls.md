# Wave 13A: critical controls

Source: Wave 13 corrective directive, 27 Dec 2026. Findings W13-001, W13-002, W13-003, W13-004, W13-017, W13-018.

## Acceptance criteria

| Finding | Rule | Proof |
| --- | --- | --- |
| W13-001 | The participant import page opens in the production build, checks a file and adds the rows. A file without a customer stops at the preview with the reason. The chosen customer and seat allocation stay between preview and import. | `src/features/serverActionExports.test.ts`, `e2e/alternative-paths.spec.ts` |
| W13-002 | The effective discount is the net price per seat (unit price less the quotation discount) against the approved list price of the course, delivery type and currency. Exactly 10% passes. One cent more goes to the Manager. A price cut and a percent discount count once. A zero price needs a stated reason and the Manager. A negative price is refused. A line without an approved list price goes to the Manager. The list price is kept on the line when the quotation is issued. A change to a draft line or discount resets the approval. An order is refused when the quotation sells more than 10% below list without approval. Every price change is in the audit trail. | `supabase/tests/0012_wave13a_controls.sql`, `src/features/sales/pricing.test.ts`, `e2e/wave13a-controls.spec.ts` |
| W13-003 | A cancelled session releases every registered, confirmed and waitlisted person and every seat reservation. The participant records stay, with the status before the release. Each person gets one follow-up (rebooked, customer declined, not needed) closed with a note by Operations. No order is cancelled, no refund is made, no record is deleted. Operations and the Sales owner of the order see the work in My Work. | `supabase/tests/0012_wave13a_controls.sql`, `e2e/alternative-paths.spec.ts` |
| W13-004, W13-018 | Nobody changes their own role or switches their own account off. The last active Administrator is never demoted, switched off or deleted. Both rules sit in the database and in the screen. | `supabase/tests/0012_wave13a_controls.sql`, `e2e/wave13a-controls.spec.ts` |
| W13-017 | Line added, line changed, line removed and discount changed are audit events with the values before and after. | `supabase/tests/0012_wave13a_controls.sql` |

## Reading of the discount rule

A percent discount on a unit price above the list price needs no approval while the net price stays within 10% of the list price. The rule counts money given away against the approved price. It does not count the percent field alone. Before Wave 13A the percent field alone decided.

Quotations issued before this update carry no list price on their lines. They keep their approval state and convert to orders as before.

## Database update

File: `supabase/migrations/20261227080000_wave13a_controls.sql`. Additive. It adds columns, triggers and functions, and replaces three function bodies (`transition_quotation`, `reset_quote_approval`, trigger wiring on `quotations`). It changes no existing row and touches nothing in the legacy `public` schema.

Side effects on existing rows: none at apply time. A draft quotation gets its list prices and effective discount at its next change or at submit.

### Rollback

The application reads the new columns only when they exist (`hasEffectivePricing`, `getCancellationFollowups` returns null without the function), so the previous application release runs against the updated database, and this release runs against the previous database.

To take the rules out again without losing data:

```sql
drop trigger if exists profiles_guard_access on academy_v2.profiles;
drop trigger if exists orders_guard_quotation_approval on academy_v2.orders;
drop trigger if exists sessions_release_on_cancel on academy_v2.sessions;
drop trigger if exists quotation_lines_follow_change on academy_v2.quotation_lines;
drop trigger if exists quotation_lines_stamp_price on academy_v2.quotation_lines;
-- Then restore transition_quotation from 20261226090000_manager_discount_approval.sql and
-- reset_quote_approval with its trigger from 0005_sales_handoff_workflow.sql.
-- The added columns stay. They hold evidence.
```

## Appointing a second Administrator

The portal keeps one active Administrator at all times, and an Administrator cannot change their own account. A second Administrator removes the single point of failure.

1. The business owner of the portal names the person in writing.
2. The person signs in once, so that an account exists (first sign-in by recovery code at `/reset-password`).
3. The current Administrator opens Setup, Users, Change access for that person, sets the role to Administrator and the status to Active, and saves. The audit trail records who did it and when.
4. The new Administrator signs in and confirms that Setup opens.
5. From then on each Administrator changes the other's access. Neither changes their own.

An Administrator holds no approval authority. Discounts, certificates, RFQ and RFP decisions and PnL sign-off stay with the Manager role. Do not give one person both roles. One account holds one role.
