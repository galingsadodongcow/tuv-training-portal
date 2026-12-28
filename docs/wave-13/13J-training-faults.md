# Wave 13J: training faults found with the user manuals

Source: the fault list written while testing the manuals per role. Ids T, D and W are the ids of that list.

## Acceptance

| Id | Before | Now |
| --- | --- | --- |
| T1 | A cancelled private session kept its order line | The line is free again. One line holds one session that is not cancelled |
| T2 | Replace schedule merged all days into one block | The same start and end keep every day. A new start or end makes one day per date |
| T3, D1 | A start and end over several dates counted the nights | One training day per date, each from the start time to the end time. No block is longer than 16 hours |
| T4 | Removed filters came back with the next search | The filter form follows the address |
| T5 | Seats available listed cancelled sessions | Only planned sessions without a No-Go and with a free seat |
| T6, D5 | No word on an early start or completion | The page names the training day before the step, and the message names it after |
| T7 | Reserved seats without names gave no follow-up | The cancelled session lists the orders that lost their seats |
| T8, D13 | Exports gave UTC without saying so | Manila time, named in the header |
| T10 | Unclear words | Trainer list, Go note, status of private sessions, own overlap, whole venue |
| D2 | The PDF dropped accents | Letters of Western European languages print as entered |
| D3 | A freed seat passed a waiting order | Orders first, then a person without an order |
| D4 | Constraint names on the screen | Plain sentences |
| D6, D7 | PnL head and figures note did not fit a completed session | People who attended, and a note that follows the figures |
| D8, W3 | No reason on a granted or revoked certificate | The decision of the Manager, or where the reason is |
| D9 | No hint when an issued certificate no longer meets the rule | The save names the person and the certificate |
| D11 | Survey numbers were old after new links | The page refreshes, and the closing date reads like other dates |
| D12, D15 | Misleading messages | The next step, forecast or confirmed, seat or waitlist |
| D14 | Transfer into a private session of another customer | Not offered, and refused by the database |
| D16 | The sheet showed old values after a partly refused save | Saved rows show what is stored and are not saved twice |
| D17 | A cancelled session kept certificates ready to issue | None stays ready. Attendance stays on record |
| W4 | The Auditor saw no signature on the session | Name and time stand with the certificates |
| W8 | An expired qualification read as qualified | The qualification must hold on the last training day |

## Not changed

- D10 (correct a name, email or phone) and W6 (own staff on an internal session) need a business rule.
- D2: letters outside the PDF fonts, such as Chinese or Japanese, still print as a question mark.

## Database

`20261228090000_training_faults.sql`. No row is changed or deleted. The unique rule on `sessions.order_line_id`
becomes a unique index over sessions that are not cancelled. Eight function bodies are replaced, `session_days` is new.
Checks: `supabase/tests/0029_training_faults.sql`.

**Order of release:** database first, then the application. The pages describe the new day rule, and they offer
the line of a cancelled session, which the earlier database refuses.

Rollback: restore the function bodies from the earlier migrations, then drop `session_days`. Restore the unique
constraint only while no order line has two sessions:
`alter table academy_v2.sessions add constraint sessions_order_line_id_key unique (order_line_id)`.
