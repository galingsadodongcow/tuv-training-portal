# Wave 13I: Sales faults found with the user manuals

The manuals work tested every Sales task on a local copy and listed faults with an id. This change covers the Sales part.

## Acceptance

| Id | Before | Now |
| --- | --- | --- |
| Q1 | A Manager's approval counted for a price that Sales changed after the page was opened | The decision carries the moment of the price on the screen. A later change is refused: "This quotation changed after you opened the page. Review it again." The same holds when the approved list price moved |
| Q2 | "Send to Operations" and "Request approval" dropped typed text | Both save the fields first, then send |
| Q3 | An order without a contact never reached Operations | The lead, the quotation and the order name the missing contact and hold a field for it. One contact serves the whole chain until Operations holds the order |
| Q5 | No notification for a discount percent above the limit | The Manager hears it, and the line closes when the price goes back within the limit |
| Q6 | Currencies were added together | One total per currency |
| Q7, L9 | Database text on the screen | A sentence that names the field and its rule |
| Q8 | Lists showed the discount percent field only | Lists, export, customer page and rejection show the percent below the list price |
| Q9, W1, W2 | Rejected and accepted quotations, draft and sent orders were missing in My Work | They stand under "To do" or "Waiting on others", by who holds the next step |
| Q10 | Six unrelated prices in the line form | The approved list price of the chosen course and modality |
| Q11 to Q13 | Misleading messages, two names for one role, technical words | Corrected. The role is called Manager |
| Q14, T9, L13, H10 | Bare 404 page | A page with the menu and a way back |
| Q15 | The reason of a cancelled order was not shown | It stands at the top of the order |
| Q17 | An amount with a comma was refused on RFQ and RFP | Accepted, as on quotations |
| Q18, Q19 | Text over the total, no validity date | Spaced, and the date stands in the heading |
| L1 | A second Outlook file kept the customer of the first one | Every file brings its own values |
| L3, H1 | Follow-up date and next action were fixed after the first save | Open to change on the lead |
| L4, H2 | An export button that is refused | Shown only to roles that export |
| L5 | A refused inquiry lost the contact | The contact stays |
| L6, L7, L11, L12 | Wrong status words, wrong next step, unclear refusal, links into a refusal | Corrected |
| L8 | An imported email created a near-duplicate company without a word | The import lists companies that look the same |

## Not changed, needs a business rule

Q4 and L2 (who closes a lost lead or a declined offer, with which reasons), L10 (who edits or archives companies), Q16 (a due date in the past).

## Database update

`20261228080000_sales_faults.sql`: two new functions (`decide_quotation`, `set_sales_contact`), the trigger `quotations_notify` on every change of the approval status, and new bodies for `quotation_list` and `quotation_rejection`. No row changes.

The app works before the update. The decision check then runs in the app alone, and only a lead without a quotation takes a contact.

Rollback: restore the trigger and the two function bodies from `20261227220000_notifications.sql`, `20261227011000_discount_rejection_for_the_owner.sql` and `20261227040000_list_pages.sql`, then drop the two new functions. The contact columns existed before.

Checks: `supabase/tests/0028_sales_faults.sql`, `e2e/sales-faults.spec.ts`, `src/features/sales/rules.test.ts`.
