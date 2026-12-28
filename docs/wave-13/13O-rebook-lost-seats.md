# Wave 13O: seats on another session after a cancellation

Testing the user manuals showed two points.

## Acceptance

- An accepted order whose public session was cancelled shows "Book another session" to Operations and the Administrator. The list holds published public sessions of the same course and modality that have not started.
- Booking moves the line, reserves the seats and keeps the price. A full session puts the missing seats on the waitlist, so nobody is overbooked.
- The released seats of the cancelled session stay in the history. The audit trail records `order.line_rebooked`, and the sales owner gets a notification.
- A line with seats, a closed order, a draft session, another course and a second press are refused by the database.
- People are not copied. Operations registers them on the new session, because the customer confirms who attends the new dates.
- The page of the own company "TÜV Rheinland" no longer asks for a SAP number.

## Database update

`20261228130000_rebook_order_line.sql` adds one function and its wrapper. No table, rule or row changes. Apply it before the app.

Rollback: release the earlier app, then drop `academy_v2.rebook_order_line` and `academy_v2_private.rebook_order_line`.
