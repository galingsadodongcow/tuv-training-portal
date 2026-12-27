# Wave 14A: search over the portal and approval inbox

## What changed

| Item | Before | After |
|---|---|---|
| Search | One search per list page | One field in the menu of every page. Finds customers (also by contact name and SAP number), sessions, leads, quotations, orders, participants, RFQ and RFP, campaigns and Marketing requests |
| Record numbers | Open the list, then search | `ORD-12`, `ord 12` and `ORD-00012` find the same order |
| Approvals | Five places: Overview, PnL, RFQ and the session pages | One page, `/approvals`, oldest wait first |

## Acceptance criteria

- A person finds the records the role reads, and no other. The database decides through the read policies of each table.
  Participants come through a helper with the rule of the participant list. No email address and no phone number is shown.
- A result never leads to a page that refuses the role.
- A failed search says so. The page never shows a failure as "no record".
- The approval inbox opens for the Manager role only. It holds no decision button: the record page keeps every rule.
- Overview keeps its sections and uses the same rules as the inbox.

## Limits

- Sessions are found by course title from today on. Past and cancelled sessions are found by number.
- Exceptions in the data quality register have no request step, so the inbox does not list them.

## Database change

`20261227200000_global_search.sql`. Two functions, no row changes. Without the update the search page says that it waits.

Rollback: `drop function academy_v2.global_search(text, integer); drop function academy_v2_private.search_participants(text, bigint, integer);`
