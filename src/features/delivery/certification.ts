import type { AssessmentStatus, AttendanceStatus } from './types'

export const ATTENDANCE_DETAILS = ['late_arrival', 'early_departure', 'late_and_early', 'excused_absence'] as const
export type AttendanceDetail = typeof ATTENDANCE_DETAILS[number]

export const ATTENDANCE_DETAIL_LABEL: Record<AttendanceDetail, string> = {
  late_arrival: 'Late arrival',
  early_departure: 'Early departure',
  late_and_early: 'Late arrival and early departure',
  excused_absence: 'Excused absence',
}

/** The attendance rule of a course. No percentage: no approved course rule, so full time is needed and less waits for a Manager. */
export interface CourseAttendanceRule {
  minimumPercent: number | null
  overrideAllowed: boolean
}

export const DEFAULT_ATTENDANCE_RULE: CourseAttendanceRule = { minimumPercent: null, overrideAllowed: true }

export type CertificationState =
  | 'not_recorded' | 'pending_assessment' | 'failed_assessment' | 'pending_manager' | 'eligible' | 'ineligible' | 'issued' | 'revoked'

export const CERTIFICATION_LABEL: Record<CertificationState, string> = {
  not_recorded: 'Attendance not recorded',
  pending_assessment: 'Pending assessment',
  failed_assessment: 'Failed assessment',
  pending_manager: 'Pending Manager review',
  eligible: 'Eligible for certification',
  ineligible: 'Ineligible for certification',
  issued: 'Certificate issued',
  revoked: 'Certificate revoked',
}

interface Outcome {
  attendance_status: AttendanceStatus
  attended_minutes: number | null
  assessment_status: AssessmentStatus
  certificate_status: 'not_eligible' | 'eligible' | 'issued' | 'revoked'
}

/** The database decides eligibility. This names the state and says why, in the same terms. */
export function certificationState(outcome: Outcome, rule: CourseAttendanceRule = DEFAULT_ATTENDANCE_RULE): CertificationState {
  if (outcome.certificate_status === 'issued' || outcome.certificate_status === 'revoked') return outcome.certificate_status
  if (outcome.certificate_status === 'eligible') return 'eligible'
  if (outcome.attendance_status === 'pending') return 'not_recorded'
  if (outcome.attendance_status === 'absent') return 'ineligible'
  if (outcome.assessment_status === 'pending') return 'pending_assessment'
  if (outcome.assessment_status === 'failed') return 'failed_assessment'
  if (outcome.attendance_status === 'partial') return rule.overrideAllowed ? 'pending_manager' : 'ineligible'
  return 'ineligible'
}

export function attendanceLabel(status: AttendanceStatus, detail: AttendanceDetail | null | undefined): string {
  if (status === 'pending') return 'Not recorded'
  if (status === 'present') return 'Full attendance'
  if (status === 'absent') return detail === 'excused_absence' ? 'Excused absence' : 'Absence'
  return detail && detail !== 'excused_absence' ? `Partial attendance, ${ATTENDANCE_DETAIL_LABEL[detail].toLowerCase()}` : 'Partial attendance'
}

/** One sentence on what the course asks for. */
export function attendanceRuleText(rule: CourseAttendanceRule, fullMinutes: number): string {
  const minutes = (value: number) => `${value.toLocaleString('en-PH')} minutes`
  const below = rule.overrideAllowed ? 'Below that a Manager decides, with a reason.' : 'Below that no certificate is granted. This course has an accreditation or regulatory requirement.'
  if (rule.minimumPercent === null) return `No course rule is approved, so a certificate needs the full ${minutes(fullMinutes)}. ${below}`
  return `This course needs ${rule.minimumPercent}% attendance, ${minutes(Math.ceil((fullMinutes * rule.minimumPercent) / 100))} of ${fullMinutes.toLocaleString('en-PH')}. ${below}`
}
