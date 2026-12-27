# 13B: duplicate inquiries, clean names, waitlist of a completed session (W13-016, W13-037, W13-038)

## Now

- **Duplicate inquiry warning.** The inquiry form checks the open leads of the same customer from the last 30 days: the same course, or a lead where one of the two has no course. The form shows them with number, owner and requirement. Nothing is recorded until the person confirms a new requirement. Typed entries stay. The Outlook import shows the same list before saving and does not block.
- **Names.** Customer, contact and participant names lose extra spaces, tabs and line breaks, also in the participant CSV and the Outlook import. Existing records stay as they are.
- **Waitlist of a completed session.** People still waiting when a session completes are released with their history. Each one gets a follow-up in My Work and on the session page: rebooked, customer declined, or not needed.

## Acceptance criteria and proof

| Criterion | Proof |
| --- | --- |
| A second inquiry shows the open lead, keeps entries, and saves after the confirmation | `e2e/lead-intake.spec.ts` |
| Another course does not warn. The period crosses a new year | `src/features/sales/duplicateLeads.test.ts` |
| Pasted names are clean | same two files |
| Completion releases only waiting people, with audit and follow-up | `supabase/tests/0018_completed_session_waitlist.sql` |

## Database

`20261227140000_completed_session_waitlist.sql`: one wider check, one trigger, one replaced reader. No row changes. The pages work without it.

Rollback: drop trigger `sessions_close_waitlist_on_complete` and function `close_completed_waitlist`, then restore `cancellation_followups` from `20261227080000`. Keep the wider check while rows with `session_completed` exist.

## Open for the business

The 30 day period is a proposal.
