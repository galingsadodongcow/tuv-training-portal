# Wave 14C: notification center

## What changed

A bell in the top bar shows the number of unread notifications. `/notifications` lists them, and each line opens its record.
The browser reads the number after the page is there, from `/api/notifications/count`, and again on every address. No page waits for it.

| Kind | Who gets it | When it closes by itself |
|---|---|---|
| Approvals | Every manager: discounts, RFQ and RFP, PnL, certificates | One manager decides |
| Decisions | The person who asked | |
| Returned orders | The Sales owner | Sales sends the order again |
| Assigned work | The new and the earlier owner of a lead or order. Without a named person, all of Operations | Operations accepts or returns |
| Training changes | The Operations owner, and Sales with an order in the session | |
| Marketing requests | The assignee, or all of Marketing. The sender gets the answer | The request is done, declined or cancelled |
| Upcoming dates | The owner, two days ahead | The work is done or gets a new date |
| Overdue work | The owner | The work is done or gets a new date |
| Data corrections | The owner | The correction is resolved |

## Acceptance criteria

- The person who acts gets no notification about it. A colleague who covers gets a copy on the days of the cover.
- The same event for the same record stays one line.
- Each person reads and marks the own lines only. The record page keeps its own access rule.
- A fault in a notification never stops the save of the business record.
- Each person switches a kind off, and stores a choice for single emails or a daily digest.
- **No email leaves the portal.** The text is held in a table that takes the status "held" only, and no sender exists.

## Limits

- Dates are worked out when the person opens a page. No timer runs in the background. A real daily digest by email needs a
  timer and a mail provider, after approval of the provider, the sender and the recipients.
- Two days ahead for upcoming dates is a proposal.

## Database change

`20261227220000_notifications.sql`. Three tables, new functions and nine triggers. No row of the business tables changes and no
existing function changes. It needs `20261227210000_delegations.sql`. Without the update the bell shows no number.

Rollback: drop the nine triggers named `*_notify`, then the functions, then the three tables. The header of the file lists them.
