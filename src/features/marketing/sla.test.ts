import { describe, expect, it } from 'vitest'
import { dueGroup, serviceDueDate } from './sla'

describe('service due dates in business days', () => {
  it('follows the four service levels from a Monday', () => {
    expect(serviceDueDate('critical', '2026-12-28')).toBe('2026-12-28')
    expect(serviceDueDate('high', '2026-12-28')).toBe('2026-12-29')
    expect(serviceDueDate('normal', '2026-12-28')).toBe('2026-12-31')
    expect(serviceDueDate('low', '2026-12-28')).toBe('2027-01-04')
  })

  it('skips weekends and starts a weekend request on Monday', () => {
    expect(serviceDueDate('critical', '2027-01-02')).toBe('2027-01-04')
    expect(serviceDueDate('high', '2027-01-01')).toBe('2027-01-04')
    expect(serviceDueDate('normal', '2026-12-31')).toBe('2027-01-05')
  })

  it('skips only the non-working days an administrator configured', () => {
    const days = new Set(['2027-01-01'])
    expect(serviceDueDate('high', '2026-12-31', days)).toBe('2027-01-04')
    expect(serviceDueDate('high', '2026-12-31')).toBe('2027-01-01')
  })

  it('handles a leap day', () => {
    expect(serviceDueDate('high', '2028-02-28')).toBe('2028-02-29')
  })
})

describe('due groups', () => {
  it('splits overdue, today, the next seven days and later', () => {
    expect(dueGroup('2026-12-26', '2026-12-27')).toBe('overdue')
    expect(dueGroup('2026-12-27', '2026-12-27')).toBe('today')
    expect(dueGroup('2027-01-03', '2026-12-27')).toBe('week')
    expect(dueGroup('2027-01-04', '2026-12-27')).toBe('later')
  })
})
