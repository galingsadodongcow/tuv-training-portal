# Wave 13K: Marketing faults found with the user manuals

Source: the fault list written while testing the manuals per role. Ids M and H are the ids of that list.

## Acceptance

| Id | Before | Now |
| --- | --- | --- |
| M1 | A withdrawn session that is still on the webshop was invisible for Marketing | Marketing reads the session while its listing is recorded live |
| M2 | The request of a withdrawal did not ask to take the session off | The text says so, also when the first request is still new |
| M3, M4, M16 | Two queues with different forms, one of them refused its own buttons | Every link opens the action queue, with its search |
| M5 | The date a colleague asked for was replaced by the service level | The date is agreed, and the history starts with the request |
| M6 | A Marketing account read zero orders as a result | The page says that the figures are not shown to the role |
| M7 | The column names covered "Read file" | They open below the form |
| M8 | Wrong count of waiting rows after an import | Recorded, ready and waiting rows are counted from the rows |
| M9 | A row "already on record" listed changes that are not written | No change is listed, and a new webshop address makes the row an update |
| M10 | "Cancel" on a session change always failed | The button is not offered |
| M11 | The requester had no way to answer a question | An answer field on the request. Marketing gets a notification |
| M12 | Reports said that no campaigns exist | The text points to Campaign performance |
| M13 | One click rolled an import back | A question stands before the roll back |
| M15 | Import buttons for people who may not import | The sessions view opens instead |
| M17 | A repeated day gave a message about codes | "This day is already on the list." |
| M18 | "due_recalculated" in the history | "Due date recalculated" |
| M19 | Three fields accepted more text than the database | Both stop at 60 characters |
| M20 | "Open the list" led to a page without the list | Administrators keep the link. Everybody reads the days |
| M21 | Priority sorted by the alphabet | Critical, High, Normal, Low |
| M22 | The compare view hid the venue on record | The venue of the portal session |
| M23 | The listing form asked for work that was done | The text follows the listing |
| M24 | Singular forms, two spellings, one decimal | Corrected |
| H4 | A Marketing account saw no session work in My Work | Session work shows |
| H5 | Requests that wait for an answer were missing | They stand under "Waiting on others" |

## Not changed

- M14 (the person who completed a request also verifies the request) needs a business rule.
- M6: whether a Marketing account without another role reads campaign order totals is a business decision.
- M9: a row that is already on record still writes no verification check.

## Access

One read rule is new: `sessions_marketing_live_read`. A person with Marketing access also reads a public session that is
not published, while its listing is recorded live. No other role reads more than before.

## Database

`20261228100000_marketing_faults.sql`. No row is deleted. The table of requests gets a generated column
`priority_rank`. `create_marketing_request` and `session_change_marketing_work` are replaced, `answer_marketing_request` is new.
Checks: `supabase/tests/0030_marketing_faults.sql`.

**Order of release:** database first, then the application. The action queue sorts by the new column.

Rollback: release the earlier application, restore the two function bodies from the earlier migrations, then drop the policy,
the function `answer_marketing_request` and the column `priority_rank`.
