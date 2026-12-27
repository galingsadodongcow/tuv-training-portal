import { describe, expect, it } from 'vitest'
import { decodeProblems, encodeProblems, readOutcomeSheet, sameOutcome, sessionTab } from './outcomeSheet'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'

function sheet(values: Record<string, string>) {
  return (field: string) => values[field] ?? ''
}

describe('attendance sheet', () => {
  it('reads filled rows and skips rows left empty', () => {
    const result = readOutcomeSheet(sheet({
      [`attendance_${A}`]: 'present', [`minutes_${A}`]: '480', [`assessment_${A}`]: 'passed', [`score_${A}`]: '87.5',
    }), [A, B])
    expect(result.problems).toEqual([])
    expect(result.rows).toEqual([{ participantId: A, attendance: 'present', minutes: 480, assessment: 'passed', score: 87.5 }])
  })

  it('reports a row filled in part, and still reads the complete rows', () => {
    const result = readOutcomeSheet(sheet({
      [`attendance_${A}`]: 'present', [`minutes_${A}`]: '480',
      [`attendance_${B}`]: 'absent', [`minutes_${B}`]: '0', [`assessment_${B}`]: 'not_required',
    }), [A, B])
    expect(result.problems).toEqual([{ participantId: A, reason: 'Choose attendance, minutes and assessment.' }])
    expect(result.rows.map((row) => row.participantId)).toEqual([B])
  })

  it('refuses minutes and scores that cannot be right', () => {
    const result = readOutcomeSheet(sheet({
      [`attendance_${A}`]: 'present', [`minutes_${A}`]: '-5', [`assessment_${A}`]: 'passed',
      [`attendance_${B}`]: 'present', [`minutes_${B}`]: '60', [`assessment_${B}`]: 'passed', [`score_${B}`]: '140',
      [`attendance_${C}`]: 'present', [`minutes_${C}`]: '12.5', [`assessment_${C}`]: 'passed',
    }), [A, B, C])
    expect(result.rows).toEqual([])
    expect(result.problems.map((item) => item.participantId)).toEqual([A, B, C])
  })

  it('ignores ids that are not participant ids', () => {
    const result = readOutcomeSheet(sheet({ 'attendance_x': 'present', 'minutes_x': '1', 'assessment_x': 'passed' }), ['x'])
    expect(result).toEqual({ rows: [], problems: [] })
  })

  it('knows when a row repeats the recorded outcome', () => {
    const row = { participantId: A, attendance: 'present' as const, minutes: 480, assessment: 'passed' as const, score: 90 }
    expect(sameOutcome(row, { attendance_status: 'present', attended_minutes: 480, assessment_status: 'passed', assessment_score: 90 })).toBe(true)
    expect(sameOutcome(row, { attendance_status: 'present', attended_minutes: 480, assessment_status: 'passed', assessment_score: null })).toBe(false)
    // The database keeps two decimals. A longer value in the form is the same score.
    expect(sameOutcome({ ...row, score: 54.019999999999996 }, { attendance_status: 'present', attended_minutes: 480, assessment_status: 'passed', assessment_score: 54.02 })).toBe(true)
    expect(sameOutcome({ ...row, score: 54.03 }, { attendance_status: 'present', attended_minutes: 480, assessment_status: 'passed', assessment_score: 54.02 })).toBe(false)
    // A changed attendance note alone is a change.
    expect(sameOutcome({ ...row, detail: 'late_arrival' }, { attendance_status: 'present', attended_minutes: 480, assessment_status: 'passed', assessment_score: 90 }, null)).toBe(false)
    expect(sameOutcome({ ...row, detail: 'late_arrival' }, { attendance_status: 'present', attended_minutes: 480, assessment_status: 'passed', assessment_score: 90 }, 'late_arrival')).toBe(true)
    expect(sameOutcome(row, { attendance_status: 'pending', attended_minutes: null, assessment_status: 'pending', assessment_score: null })).toBe(false)
  })

  it('carries row problems through the address', () => {
    const packed = encodeProblems([{ participantId: A, reason: 'Minutes | must ~ fit' }, { participantId: B, reason: 'Absent participants must have zero attended minutes' }])
    const read = decodeProblems(packed)
    expect(read.get(A)).toBe('Minutes   must   fit')
    expect(read.get(B)).toBe('Absent participants must have zero attended minutes')
    expect(decodeProblems('nonsense~x|').size).toBe(0)
    expect(decodeProblems(undefined).size).toBe(0)
  })

  it('opens the tab that fits the session status, unless the address names one', () => {
    expect(sessionTab(undefined, 'scheduled')).toBe('plan')
    expect(sessionTab(undefined, 'open')).toBe('participants')
    expect(sessionTab(undefined, 'in_progress')).toBe('attendance')
    expect(sessionTab(undefined, 'completed')).toBe('attendance')
    expect(sessionTab('participants', 'completed')).toBe('participants')
    expect(sessionTab('other', 'cancelled')).toBe('plan')
  })
})
