# Wave 13B, part 3: attendance and certificate eligibility (W13-011, release blocker)

## Rule

Training time of a session is the sum of its schedule blocks. The recorded minutes decide between full and partial attendance. The word "present" alone no longer does.

| Course setting | Result |
| --- | --- |
| No approved attendance rule (every course today) | Full time is needed. 959 of 960 minutes waits for a Manager. |
| Approved percentage, for example 80% | At or above the percentage the participant is eligible. Below, a Manager decides. |
| Accreditation or regulatory requirement (no override) | Below the requirement no certificate is granted. A Manager is refused too. |

A course with an assessment also needs a passed result. An Administrator sets the rule in Setup, Courses, and names who approved it.

## States

Attendance: full, partial, partial with late arrival, partial with early departure, partial with both, absence, excused absence.
Certificate: attendance not recorded, pending assessment, failed assessment, pending Manager review, eligible, ineligible, issued, revoked.

## Acceptance criteria

| Rule | Proof |
| --- | --- |
| 960 of 960 is eligible, 959 waits for a Manager, 961 is refused. | `supabase/tests/0015_certificate_eligibility.sql`, `e2e/certificate-signoff.spec.ts` |
| Minutes above the training time are refused. Before, the wall-clock span of 1,920 minutes was the limit. | Rule test |
| An 80% rule: 767 of 960 fails, 768 and 769 pass. | Rule test |
| A Manager override needs a reason, and the reason is in the audit trail. Operations is refused. | Rule test, browser test |
| A course under an accreditation requirement takes no override. | Rule test |
| A course rule change needs an Administrator and the name of the approver, and is audited. | Rule test, browser test |
| Issued certificates and recorded attendance stay as they are. | The update changes no row. The function keeps an issued or revoked status. |

## Open business point

No course rule is recorded. Alan or the accreditation owner supplies the percentage per course and says which courses take no override.

## Database update

File: `supabase/migrations/20261227110000_certificate_eligibility.sql`. New columns on `courses` and `participants`, new functions, two replaced function bodies. `record_participant_outcome` gains an optional sixth argument, so the earlier call keeps working. No row changes. Outcomes recorded before the update keep their status until someone records them again.

### Rollback

Restore `record_participant_outcome` and `grant_partial_certificate` from `20261226170000_attendance_rule_assessment_setting_certificate_signoff.sql`. Drop `session_required_minutes`, `session_attendance_details` and `set_course_attendance_rule`. The new columns stay unused.

## Faults found while testing this part

- **Dropdowns showed the value before the last save.** React applies a changed default to text fields, not to a dropdown that stays on the page. The next save then sent the old value. `RecordSelect` makes a new element when the stored value changes. All save forms that show a stored choice use it.
- **A second person reverted a colleague's rows.** The sheet compared each row with the database, so a row left alone on an older screen counted as a change. The sheet now carries what it showed. Rows left alone are skipped. A row a colleague changed in the meantime is refused once, with what the colleague recorded.
- **After a refused save, only the entries the person changed come back.** Every other field shows the latest record.
- **Two filtered lists loaded twice.** Marketing verification and Training readiness rewrote their own address on opening.

Tests: `e2e/attendance-sheet.spec.ts` (two people on one roster), `e2e/customers.spec.ts` (a list opens once), `src/features/delivery/outcomeSheet.test.ts`.
