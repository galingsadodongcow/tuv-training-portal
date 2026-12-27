# Last open scenarios, password change, accessibility retest (directive section 5)

## Acceptance

| Scenario | Check |
|---|---|
| Approval separation for nine role combinations, one single active Administrator | `supabase/tests/0027_role_separation.sql` |
| Campaign with spend to a booked order, figures on the performance page | `e2e/journeys.spec.ts` |
| Discount approval with the keyboard alone | `e2e/discount-approval.spec.ts` |
| Damaged Docebo file: each unusable row names its fault, nothing is recorded | `e2e/final-scenarios.spec.ts` |
| Password change needs the current password (W13-045) | `e2e/final-scenarios.spec.ts` |
| Survey: an answer without a rating stays on the page, the day after the closing date refuses, axe without a finding | `e2e/session-survey.spec.ts`, `supabase/tests/0017_survey_links.sql` |
| Spoken names hold the visible words, table links are 24 by 24 pixels on a phone | `e2e/accessible-names.spec.ts` |

## Password change

Your preferences has the form "Change password". The current password is checked first. After a change the other devices are
signed out and this one stays signed in.

## Accessibility

axe with the WCAG 2.0, 2.1 and 2.2 A and AA rules, target size included, ran over 436 page views: 44 addresses, six roles,
1366 and 390 pixels wide, local production build, Chromium. Before the corrections 252 findings of two kinds
(2.5.3 Label in Name, 2.5.8 Target Size). After: none.
An automatic check covers a part of WCAG. A screen reader and a physical phone are not part of this run.

No database change.
