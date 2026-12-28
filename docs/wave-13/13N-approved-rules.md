# Wave 13N: six business rules approved on 28 December 2026

The manuals work left points that needed a rule from the business. Six rules are approved. A seventh, a second person who verifies Marketing work, is parked and unchanged.

## Acceptance

| Id | Rule | In the portal |
| --- | --- | --- |
| Q4, L2 | The lead owner or the Sales Supervisor closes a lost lead or a declined quotation with a reason | "Close this lead as lost" on the lead and in the panel. "The customer declined" on a sent quotation. Both close together with one reason. A lead with an open RFQ or RFP closes with the result of the request |
| Q4 | A quotation past its validity date shows as expired | A sent quotation reads "expired" from the day after the date, in lists, search, records and reports. The stored status stays "sent", and a late acceptance is still possible |
| L10 | Sales corrects customer and contact details | "Edit details" on the company, "Edit" on a contact. The lookalike check runs again |
| L10 | The Sales Supervisor and the Administrator archive them | "Archive this company" and "Archive" on a contact, with restore. A company with open leads or orders stays active |
| D10 | Operations corrects name, email and phone of a participant with a reason | "Correct details" on the roster |
| D10 | An issued certificate is revoked and issued again | A new name revokes the certificate and issues a new number, when the result still meets the course rule and the sign-off is valid. Without a valid sign-off the certificate waits for the Manager. Email and phone are not on the certificate and leave it alone |
| W6 | One customer record for own staff | An internal session registers people under one company, "TÜV Rheinland", marked as own company. It needs no SAP number. The first registration creates it |
| Q16 | A due date in the past warns | The RFQ form shows a warning and saves |
| M6 | Marketing sees order totals without customer names | Campaign orders and booking value cover every order for accounts with Marketing access. The quotation count stays hidden from roles that read only part of the quotations |

Two leftovers of earlier corrections are in the same change: "Orders that lost their seats" now appears on a cancelled session, and My Work asks for new dates in place of "Training is being delivered".

## Database update

`20261228113000_approved_rules.sql`: columns `inquiries.closed_reason`, `quotations.closed_reason` and `customers.is_own_company`, guards on lost leads and on archiving, new functions `close_inquiry_lost`, `correct_participant`, `campaign_orders` and `own_company`, and new bodies for the lists that show these facts. No existing row changes. Apply it before the app, because the app reads the new columns.

Rollback: release the earlier app first. Then drop the three guards and the new functions, and run the earlier bodies of the replaced functions from their own migration files. The columns stay, because they hold recorded reasons.

## Tests

Rule test 0033, unit tests for the shown status, the due date and the lost session, `e2e/approved-rules.spec.ts`.
