import { describe, expect, it } from 'vitest'
import { attendanceLabel, attendanceRuleText, certificationState } from './certification'

const base = { attendance_status: 'present', attended_minutes: 960, assessment_status: 'not_required', certificate_status: 'not_eligible' } as const

describe('certificate states (W13-011)', () => {
  it('names every state', () => {
    expect(certificationState({ ...base, attendance_status: 'pending', attended_minutes: null, assessment_status: 'pending' })).toBe('not_recorded')
    expect(certificationState({ ...base, certificate_status: 'eligible' })).toBe('eligible')
    expect(certificationState({ ...base, attendance_status: 'partial', attended_minutes: 959 })).toBe('pending_manager')
    expect(certificationState({ ...base, assessment_status: 'pending' })).toBe('pending_assessment')
    expect(certificationState({ ...base, assessment_status: 'failed' })).toBe('failed_assessment')
    expect(certificationState({ ...base, attendance_status: 'absent', attended_minutes: 0 })).toBe('ineligible')
    expect(certificationState({ ...base, certificate_status: 'issued' })).toBe('issued')
    expect(certificationState({ ...base, certificate_status: 'revoked' })).toBe('revoked')
  })

  it('offers no Manager review under an accreditation requirement', () => {
    expect(certificationState({ ...base, attendance_status: 'partial', attended_minutes: 959 }, { minimumPercent: 100, overrideAllowed: false })).toBe('ineligible')
  })

  it('names the attendance', () => {
    expect(attendanceLabel('present', null)).toBe('Full attendance')
    expect(attendanceLabel('partial', 'late_arrival')).toBe('Partial attendance, late arrival')
    expect(attendanceLabel('partial', null)).toBe('Partial attendance')
    expect(attendanceLabel('absent', 'excused_absence')).toBe('Excused absence')
    expect(attendanceLabel('absent', null)).toBe('Absence')
  })

  it('states the rule in minutes, rounded up', () => {
    expect(attendanceRuleText({ minimumPercent: null, overrideAllowed: true }, 960)).toContain('the full 960 minutes')
    expect(attendanceRuleText({ minimumPercent: 80, overrideAllowed: true }, 960)).toContain('768 minutes of 960')
    expect(attendanceRuleText({ minimumPercent: 75, overrideAllowed: true }, 485)).toContain('364 minutes of 485')
    expect(attendanceRuleText({ minimumPercent: 100, overrideAllowed: false }, 960)).toContain('no certificate is granted')
  })
})
