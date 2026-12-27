import { describe, expect, it } from 'vitest'
import { isValidQualification, matchesActive, matchesText, setupPlace, setupReturnPath } from './setup'

describe('Setup place', () => {
  it('opens on the training catalogue and its courses', () => {
    expect(setupPlace(undefined, undefined, false)).toEqual({ tab: 'catalogue', view: 'courses' })
    expect(setupPlace('trainers', 'timeoff', false)).toEqual({ tab: 'trainers', view: 'timeoff' })
    expect(setupPlace('venues', 'courses', false)).toEqual({ tab: 'venues', view: 'venues' })
  })
  it('keeps users and access for administrators', () => {
    expect(setupPlace('users', undefined, true)).toEqual({ tab: 'users', view: 'users' })
    expect(setupPlace('users', undefined, false)).toEqual({ tab: 'catalogue', view: 'courses' })
  })
})

describe('Setup return path', () => {
  it('keeps list values and stays on the Setup page', () => {
    expect(setupReturnPath('/administration?tab=trainers&q=ana&page=2&add=trainer&message=x')).toBe('/administration?tab=trainers&q=ana&page=2&add=trainer')
    expect(setupReturnPath('/administration?tab=trainers&add=trainer', ['add'])).toBe('/administration?tab=trainers')
    expect(setupReturnPath('https://evil.example/administration?tab=users')).toBe('/administration')
    expect(setupReturnPath('/administration/../login?x=1')).toBe('/administration')
    expect(setupReturnPath(null)).toBe('/administration')
  })
})

describe('Setup filters', () => {
  it('searches words without case', () => {
    expect(matchesText(['ISO-9001-IA', 'Internal Auditor', null], 'auditor')).toBe(true)
    expect(matchesText(['Makati Office', 20], '20')).toBe(true)
    expect(matchesText(['Makati Office'], 'cebu')).toBe(false)
    expect(matchesText([], ' ')).toBe(true)
  })
  it('shows active records unless asked', () => {
    expect(matchesActive(true, undefined)).toBe(true)
    expect(matchesActive(false, undefined)).toBe(false)
    expect(matchesActive(false, 'inactive')).toBe(true)
    expect(matchesActive(true, 'inactive')).toBe(false)
    expect(matchesActive(false, 'all')).toBe(true)
  })
})

describe('qualification that counts', () => {
  const active = new Set(['t1'])
  const row = { trainer_id: 't1', qualified_until: null as string | null, is_active: true }
  it('counts through the last day and not after', () => {
    expect(isValidQualification(row, active, '2027-01-10')).toBe(true)
    expect(isValidQualification({ ...row, qualified_until: '2027-01-10' }, active, '2027-01-10')).toBe(true)
    expect(isValidQualification({ ...row, qualified_until: '2027-01-09' }, active, '2027-01-10')).toBe(false)
    expect(isValidQualification({ ...row, trainer_id: 't2' }, active, '2027-01-10')).toBe(false)
    expect(isValidQualification({ ...row, is_active: false }, active, '2027-01-10')).toBe(false)
  })
})
