import { ATTENDANCE_DETAILS, type AttendanceDetail } from './certification'
import type { AssessmentStatus, AttendanceStatus } from './types'

/** One row of the attendance sheet, as the person filled it in. */
export interface OutcomeRow {
  participantId: string
  attendance: 'present' | 'partial' | 'absent'
  minutes: number
  assessment: 'not_required' | 'passed' | 'failed'
  score: number | null
  /** Late arrival, early departure or excused absence. Undefined when the sheet has no such field. */
  detail?: AttendanceDetail | null
}

export interface SheetProblem {
  participantId: string
  reason: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ATTENDANCE = ['present', 'partial', 'absent']
const ASSESSMENT = ['not_required', 'passed', 'failed']

/** The session's tabs. The tab travels in the address so that a save returns to it. */
export const SESSION_TABS = ['plan', 'participants', 'attendance'] as const
export type SessionTab = typeof SESSION_TABS[number]

export function sessionTab(raw: string | undefined, sessionStatus: string): SessionTab {
  if (SESSION_TABS.includes(raw as SessionTab)) return raw as SessionTab
  if (['in_progress', 'completed'].includes(sessionStatus)) return 'attendance'
  return sessionStatus === 'open' ? 'participants' : 'plan'
}

/**
 * Reads the sheet. A row left fully empty is skipped. A row filled in part is a problem,
 * and so is a number that cannot be right. The database still checks every saved row.
 */
export function readOutcomeSheet(get: (field: string) => string, ids: string[]): { rows: OutcomeRow[]; problems: SheetProblem[] } {
  const rows: OutcomeRow[] = []
  const problems: SheetProblem[] = []
  for (const participantId of ids) {
    if (!UUID.test(participantId)) continue
    const attendance = get(`attendance_${participantId}`)
    const rawMinutes = get(`minutes_${participantId}`)
    const assessment = get(`assessment_${participantId}`)
    const rawScore = get(`score_${participantId}`)
    const rawDetail = get(`detail_${participantId}`)
    if (!attendance && !rawMinutes && !assessment && !rawScore) continue
    if (!ATTENDANCE.includes(attendance) || !ASSESSMENT.includes(assessment) || rawMinutes === '') {
      problems.push({ participantId, reason: 'Choose attendance, minutes and assessment.' })
      continue
    }
    const minutes = Number(rawMinutes)
    if (!Number.isInteger(minutes) || minutes < 0) {
      problems.push({ participantId, reason: 'Minutes must be a whole number, 0 or more.' })
      continue
    }
    const score = rawScore === '' ? null : Number(rawScore)
    if (score !== null && (!Number.isFinite(score) || score < 0 || score > 100)) {
      problems.push({ participantId, reason: 'Score must be between 0 and 100.' })
      continue
    }
    const detail = ATTENDANCE_DETAILS.find((item) => item === rawDetail) ?? null
    if (detail && (detail === 'excused_absence') !== (attendance === 'absent')) {
      problems.push({ participantId, reason: 'An excused absence goes with Absent. Late arrival and early departure go with a participant who attended.' })
      continue
    }
    rows.push({ participantId, attendance: attendance as OutcomeRow['attendance'], minutes, assessment: assessment as OutcomeRow['assessment'], score, ...(detail ? { detail } : {}) })
  }
  return { rows, problems }
}

/** True when the row repeats what is already recorded, so that a save writes no second audit entry. */
/** Scores are kept with two decimals, so 54.02 on file equals 54.019999999999996 in the form. */
function sameScore(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100)
}

export function sameOutcome(row: OutcomeRow, current: { attendance_status: AttendanceStatus; attended_minutes: number | null; assessment_status: AssessmentStatus; assessment_score: number | null }, currentDetail: AttendanceDetail | null = null): boolean {
  return current.attendance_status === row.attendance
    && current.attended_minutes === row.minutes
    && current.assessment_status === row.assessment
    && (row.detail ?? null) === currentDetail
    && (current.assessment_score === null ? row.score === null : row.score !== null && sameScore(Number(current.assessment_score), row.score))
}

/** Row problems travel in the address after a save, as id~reason pairs. */
export function encodeProblems(problems: SheetProblem[]): string {
  return problems.map((item) => `${item.participantId}~${item.reason.replaceAll('|', ' ').replaceAll('~', ' ').slice(0, 140)}`).join('|')
}

export function decodeProblems(raw: string | undefined): Map<string, string> {
  const result = new Map<string, string>()
  for (const part of (raw ?? '').split('|')) {
    const at = part.indexOf('~')
    if (at < 0) continue
    const id = part.slice(0, at)
    if (UUID.test(id)) result.set(id, part.slice(at + 1))
  }
  return result
}
