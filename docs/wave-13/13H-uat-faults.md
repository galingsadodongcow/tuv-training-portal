# 13H: faults found while preparing the team UAT

| Fault | Cause | Correction | Check |
|---|---|---|---|
| The certificate of a public session answers "not found", page and PDF | The customer came from the order only. A public session has no order | The customer of the person on the roster counts when there is no order | `record.test.ts`, `certificate-signoff.spec.ts` |
| A certificate also vanished after its trainer was deactivated | The page knows active trainers only | The name is read by itself. A role that does not read inactive trainers sees "Name not available", and the certificate still opens | `record.test.ts` |
| "Sent to Operations" and "Reviewed" on an order show eight hours early | No time zone was set, so the server clock counted | Manila time | `rules.test.ts`, `journeys.spec.ts` |
| "Last update" of a Marketing request and two dates in the remediation export show the UTC day | The same slip | Manila day | same helper as the calendar |
| "Schedule an accepted order line" offers lines with seats in a public session, and the database refuses them | The list did not read the delivery plan of the line | Those lines are left out | `rules.test.ts` |
| A fast click on a record lost the filters of the list for the way back. Found by the Edge check of this pull request | The part that remembers the list started after the links did. Measured on the production build: 39 of 40 instant clicks lost the filters | It starts together with the links: 0 of 41 lost | `form-recovery.spec.ts` |

No database change. Rollback: revert the pull request.
