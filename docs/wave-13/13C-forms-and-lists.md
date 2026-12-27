# Wave 13C: forms, lists and clear reasons

Findings: W13-014 (sign-in expiry), W13-021 (silent redirect), W13-036 (long names), W13-039 (rounded percent), W13-040 (formatted amounts), W13-047 (way back to the list), and the unsaved-changes and early SAP parts of directive section 3E. No database change.

| Case | Before | Now |
|---|---|---|
| A link clicked with unsaved entries | Entries lost | A question first. "Stay on this page" has the focus |
| Entries left behind | Gone | The form offers them again: "Put them back" or "Discard them" |
| Sign-in ends while a form is open | "The server did not answer" | "Your sign-in has ended", a sign-in link in a new tab, entries stay |
| A page the role does not open | Start page without a word | Start page with one line that says why |
| Breadcrumb from a record | Plain list | The list with its filters and page |
| "45,000.00" as unit price or course price | Refused by the field | Accepted |
| Customer without a SAP number | Shown at handoff | Shown on the lead and the quotation, with a link |
| 79.5% full | Shown as 80% | Shown as 79% |
| A name without spaces | Pushed the page sideways | Wraps |

## Where the entries are kept

In the storage of the browser tab, for the signed-in person only, for eight hours, at most 20 forms. Passwords, files and hidden fields are never kept. A different person on the same tab never sees them, and their first read removes them. Closing the tab removes all of them.

## Limits

- The calendar side panel keeps its own question.
- The browser's own Back button shows no question. The entries come back through the offer on the form.
- `beforeunload` shows the browser's own text. No page is able to change that text.

## Tests

`e2e/form-recovery.spec.ts`, `src/lib/drafts.test.ts`, `src/lib/listMemory.test.ts`, formatted price in `e2e/setup.spec.ts`.

## Rollback

Revert the pull request. Nothing is stored on the server.
