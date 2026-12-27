# 13B: single-use survey links (W13-012)

## Before

One link per session, shared by all participants. One person answered several times, up to the number of seats. Staff read each answer as it arrived.

## Now

- Operations opens the survey and makes one personal link per eligible participant. Eligible means the person held a seat and was not absent.
- A link works once. A second answer is refused, also when two answers arrive at the same moment.
- A lost link gets a replacement. The earlier link stops at once. A used link is not replaced.
- A survey ends on its closing date or when Operations closes it.
- No participant account.

## How the use of a link and the answers stay apart

| Place | Holds | Does not hold |
| --- | --- | --- |
| `survey_invitations` | Person, session, hash of the link, used or unused | Answers, time of use |
| `survey_responses` | Session, ratings, comments, date | Person, link |
| Audit trail | Survey opened and closed, number of links made, link replaced | The link, or that somebody answered |

Results show after the survey closes with at least 3 answers. The survey then stays closed. Without this rule staff compares the results before and after one more answer.

## What this design does not promise

The answers are not absolutely anonymous.

- A comment identifies its writer when it names a person or an event.
- In a small session where all give the same answer, everybody's answer is known.
- Operations learns that a link was used when it tries to replace that link.
- Operations sees each link when it is made and sends it. The process depends on Operations not opening the links.
- Somebody with direct access to the database server or the web server logs has technical traces that this design does not remove.

The survey page says "without your name". It does not say "anonymous".

## Acceptance criteria and proof

| Criterion | Proof |
| --- | --- |
| One link per eligible person, none for a waiting or absent person | `supabase/tests/0017_survey_links.sql` |
| One answer per link, replaced and unknown links refused | same, and `e2e/session-survey.spec.ts` |
| No personal column beside the answers, no link in clear, no audit entry for an answer | `0017_survey_links.sql` |
| Results hidden while open and below 3 answers, no reopening after release | same |
| Simultaneous answers with one link give one answer | Local check with 10 parallel connections |

## Database

`20261227130000_survey_links.sql`. One new table, new functions, two replaced function bodies and one narrower read rule. No row changes. Live held no survey and no answer on 27 Dec 2026, so no shared link stops working. The column `session_evaluations.survey_token` stays and is unused.

### Rollback

1. Restore `get_survey`, `submit_survey_response` and the read rule `survey_responses_scoped_read` from their earlier migration.
2. Drop the trigger `session_evaluations_keep_closed`.
3. Keep `survey_invitations`. Answers stay.

## For Alan to confirm

The limit of 3 answers is our proposal.
