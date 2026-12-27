# Wave 13C: Marketing workspace and start page

Findings: W13-028 (changes since the last visit), W13-048 (ten tabs in two rows), W13-049 (landing page). Directive section 4.

## The ten daily questions

| Question | Where |
|---|---|
| 1 What requires promotion today? | Today, "Do first", filter "enrollment risks" |
| 2 Which sessions are at risk of cancellation? | Today, Promotion: "go/no-go review" and "critical enrollment" |
| 3 Which sessions require immediate webshop updates? | Today, "Do first", filter "webshop changes" |
| 4 Which courses have incomplete product information? | Today, "Missing facts" and "courses without a live PIMCore product" |
| 5 Which sessions have no verified Docebo listing? | Today, Verification: "without a verified Docebo listing" |
| 6 Which campaigns generated qualified leads? | Campaigns and performance, Performance, column "Qualified" |
| 7 Which campaigns generated confirmed orders? | Performance, column "Orders" |
| 8 Where should Marketing focus this week? | Today, "Do first", from the top |
| 9 Which requests are overdue? | Today, Requests: "overdue" |
| 10 What changed since my last login? | Today, "Changes since your last visit", and the Changes page |

`e2e/marketing-today.spec.ts` walks through all ten and compares each figure with the list behind it.

## Order of "Do first"

1 session to take off the webshop, 2 date to copy, 3 overdue request, 4 go/no-go review, 5 request due today, 6 critical enrollment, 7 missing listing of a session within 30 days, 8 open difference or late check, 9 priority promotion, 10 request due within 7 days. Promotion days follow the Marketing settings. A session change and the request it created are one line. The 30 and 7 day limits are a proposal.

## Last visit

A break of four hours starts a new visit. A reload keeps the same list. The list covers 90 days at most, public sessions only, and holds no participant names. Marketing, management and audit read it.

## Start page

Click your name at the top right. Every page of your own menu is a choice. Without a choice, a person with Marketing access lands on Marketing, and everybody else on the first page of the role. The page itself still checks the role.

## Database

`20261227170000_personal_start_and_changes.sql`: one new table and new functions. No existing row or function changes. Before the update runs on live, the pages say that the change list waits, and the start page follows the role and the Marketing access.

Rule check `0021`. Rollback: `drop table academy_v2.user_preferences` and drop the six functions. Only start page choices and visit times are lost.
