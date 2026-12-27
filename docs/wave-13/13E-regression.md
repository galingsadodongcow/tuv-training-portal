# Wave 13E: open scenarios and regression

## Corrected

| Fault | Before | After | Check |
|---|---|---|---|
| Return after a cancellation or transfer | A second registration with the same email address or employee reference was refused | Accepted. Two active registrations with one address stay refused | `0023`, `e2e/open-scenarios.spec.ts` |
| Returned orders | Operations read the order without its lines | Order and lines | `0023` |
| Philippine date | "Today" was the UTC date, one day behind from 00:00 to 08:00 in Manila: start date of an order, validity of a quotation, start of an imported price | Philippine date | `0023` |
| Session PnL of a withdrawn session | A Manager read the PnL record and not the session | Both. A draft without a PnL record stays closed | `0023` |
| Participant file in the older Excel format | "Peña" reached the roster damaged, without a warning | Refused, with the way to save the file | unit and browser test |
| Comma in a name without quotes | The rest of the name was dropped without a warning | The row is flagged | unit and browser test |
| Participant file with semicolons, or cells copied from Excel | Refused | Read | unit test |
| Role preview | Menu order differed from the real menu | Same order | browser test |
| Sales exports (W13-032) | None | Leads, customers, quotations and orders, filtered as on screen | browser test |
| Report note on quotations | Said that the course filter does not apply. It does | Corrected | read |

Rule file `0002` runs in CI again. It held the lead rule from before 26 December 2026 and now checks the current one.

## Scenarios that ran

Transfers there and back with and without a commercial seat, a transfer into a full session, two tabs, damaged files,
role preview, a two-day session against a qualification that ends on day one and on day two, a keyboard-only sign-in and inquiry,
80 report figures against the database (all dates, one day, one course).

## Database change

`20261227190000_regression_corrections.sql`. No row changes. The pages work before and after it.

Rollback, in this order:

1. Restore `participants_session_email_key` and the `(session_id, employee_reference)` constraint. This works only while no
   person holds a closed and a new registration in one session. Find such rows first.
2. Restore the policy `order_lines_scoped_read` from `20261227090000` and earlier files.
3. `alter function ... reset timezone` on the four functions, and the column default of `course_prices.effective_from`.
4. Restore the bodies of `validate_block_trainer` and `can_view_session`.
