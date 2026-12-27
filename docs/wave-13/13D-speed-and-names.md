# Wave 13D: speed at volume and accessibility leftovers

Findings: W13-019, W13-020, W13-041, W13-042, W13-050.

## What changed

- The participant list comes from the database in one answer (`participant_list_document`). Before, the database worked out the whole list again for every 1,000 rows.
- Customers, leads, quotations, orders and their lines come in one answer each (`commercial_list`), under the same row access rules, and are read once per page load.
- Long lists read their later pages side by side.
- A page names the sales lists it needs. The types refuse a list that was not read.
- The management report groups people by session once.
- The customer field of the New inquiry form and the report filter search on the server when more than 200 companies are on record.
- The PnL list shows 50 sessions per page, with search, status filter and sorting.
- The training calendar opens in the last chosen view at once. The choice is in a cookie of the calendar page. A phone starts on the week.
- The portal name and the Menu button carry their visible text as their name (WCAG 2.5.3). Disclosure controls are at least 24 px high (WCAG 2.5.8).

## Timing

Local production build and local database, Chromium, five loads per page, median. "Settled" ends when the network is quiet, which adds half a second of waiting. Before: assessment of main 80b4eb0, three loads per page.

| Page (Administrator) | 10,000 before | 10,000 now | 25,000 before | 25,000 now |
| --- | --- | --- | --- | --- |
| Overview | 2.2 s | 1.2 s | 8.3 s | 1.6 s |
| Management reports | 2.6 s | 1.2 s | 8.0 s | 1.6 s |
| Training calendar | 1.8 s | 1.1 s | 5.8 s | 1.8 s |
| Training readiness | 2.6 s | 1.0 s | 10.3 s | 1.3 s |
| Marketing | 1.6 s | 1.0 s | 5.5 s | 1.3 s |
| PnL | 1.8 s | 1.0 s | 5.8 s | 1.0 s |
| My Work | 2.0 s | 1.1 s | 6.9 s | 1.6 s |
| New inquiry | below 1.3 s | 1.0 s | 2.2 s | 1.0 s |

At 25,000 records the participant export holds 25,039 of 25,039 people and the session export 1,364 of 1,364 sessions, each once.

## Limits

- Overview, My Work and the training pages still read whole lists into the web server. Load grows with the number of records and of people at once.
- The figures come from one person on a local machine. The live site adds the network time between the web server and the database.
- With more than 200 companies, a recovered draft brings back the customer. The contact person has to be chosen again.
- The view remembered before this release is forgotten once.

## Acceptance

- Core pages settle below 2 seconds at 10,000 records on the local benchmark.
- `supabase/tests/0022_participant_list_document.sql`: same rows, order and hidden contact details as the list for every role, and each sales list equal to its table under row security.
- `e2e/speed-and-names.spec.ts`.

## Release and rollback

The pages work with and without the database update, so the order does not matter. Rollback: revert the pages, then `drop function academy_v2.participant_list_document(); drop function academy_v2.commercial_list(text);`. No row changes.
