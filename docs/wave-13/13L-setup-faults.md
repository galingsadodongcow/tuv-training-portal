# Wave 13L: Setup, audit, data quality and notification faults found with the user manuals

The manuals work tested every task on a local copy and listed faults with an id. This change covers Setup, imports, the audit trail, data quality, the overview, help and notifications.

## Acceptance

| Id | Before | Now |
| --- | --- | --- |
| S1 | Operations saw an attendance rule form that the database refuses | Operations reads the rule, the Administrator sets it |
| S2 | A price file with a later start date replaced the price of today | The row waits, with the day on which to load the file. The database refuses such a row too |
| S3 | A validation by Operations resolved a missing SAP number that was still missing | A customer without a number counts as open in both SAP findings. A Manager or Marketing account gets "Not evaluated" for findings behind records it does not read |
| S4 | A missing confirmation cleared all ticks | The browser stops the save and the ticks stay |
| S5 | Counts of the overview opened other lists | Each count opens the sessions or leads it counts. New filter "Show" on Training readiness, new status "Open, follow-up overdue" on Leads |
| S6, S16 | Ended qualifications counted, no way to change an end date | Only valid ones count. The end date shows in the list and is changed there |
| S7 | Values rounded to whole millions, wrong label | Full amounts, and the label names the orders in the figure |
| S8 | A register item went to a person who does not open it | Only people who open and change that area are offered |
| S9, S10, S18 | Links and red errors for pages a role does not open | Plain text that names who corrects the record |
| S11 | Outcomes of future sessions counted as pending | Only started sessions count |
| S12, S20 | An end before the start gave an empty list or a wrong message | The message says what to correct |
| S13 | The findings file had no date and no register status | Both are there |
| S14, S15 | The audit trail lacked names, areas, category changes and a file | Names in place of ids, all record numbers in the search, a "Data quality register" area, category changes, and a CSV of the filtered view |
| S17, W5, S21 | No way to correct a course, unclear message for a used code | "Edit" on the course, and the message says where the switched-off record is |
| S19 | The status field did not follow a reopened item | It does |
| H3 | A cover read "assigned to you" for work of a colleague | The line names the colleague |
| H6 | The page promised one hour for recovery | Corrected |
| H8 | Nobody told the covering colleague of a planned cover | The cover is told, and the absent person when somebody else plans |
| H9, H11 to H14, W7 | Sections that do not apply, mixed date formats, missing optional marks, spacing, unclear column | Corrected |
| L5 | The contact was lost at times after a refused inquiry | A list whose choices arrive late gets its value back |

H7 concerns the mail template of the local copy only. The live template carries the code.

## Database update

`20261228110000_setup_faults.sql`: trigger `categories_audit`, new function `audit_references` (Administrator and Auditor only), and new bodies for `notify`, `create_delegation` and `apply_setup_import`. No row changes.

The app works before the update. Until then the audit trail shows ids of participants and imports, category changes leave no entry, and a cover reads the earlier text.

Rollback: drop the trigger and the two `audit_references` functions, then run the three function bodies from `20261227220000_notifications.sql`, `20261227210000_delegations.sql` and `20261227190000_regression_corrections.sql` again.

## Tests

Rule test 0031, unit tests for the new rules, `e2e/setup-faults.spec.ts`. Rule test 0010 now records a price of today, because a later price is refused.
