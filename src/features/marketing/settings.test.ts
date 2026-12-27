import { describe, expect, it } from 'vitest'
import { DEFAULT_THRESHOLDS } from './priority'
import { activeLists, changeLines, currentValue, DEFAULT_SETTINGS, defaultValue, readSettings, sameValue, serviceText, settingFault } from './settings'
import { serviceDueDate } from './sla'

describe('marketing settings', () => {
  it('uses the approved values while nothing is stored', () => {
    const settings = readSettings([])
    expect(settings.thresholds).toEqual(DEFAULT_THRESHOLDS)
    expect(settings.serviceDays).toEqual({ critical: 0, high: 1, normal: 3, low: 5 })
    expect(settings.soonDays).toBe(14)
    expect(settings.versions).toEqual(DEFAULT_SETTINGS.versions)
  })

  it('reads stored values and keeps the approved value where a stored one is unusable', () => {
    const settings = readSettings([
      { key: 'service_days', value: { critical: 0, high: 2, normal: 4, low: 6 }, version: 3 },
      { key: 'verification', value: { soonDays: 0 }, version: 2 },
      { key: 'unknown', value: { a: 1 }, version: 1 },
    ])
    expect(settings.serviceDays.normal).toBe(4)
    expect(settings.versions.service_days).toBe(3)
    expect(settings.soonDays).toBe(14)
    expect(settings.versions.verification).toBe(2)
  })

  it('refuses values the indicators cannot use', () => {
    expect(settingFault('promotion_thresholds', defaultValue('promotion_thresholds'))).toBeNull()
    expect(settingFault('promotion_thresholds', { ...DEFAULT_THRESHOLDS, priorityTo: 60 })).toMatch(/go down in steps/)
    expect(settingFault('promotion_thresholds', { ...DEFAULT_THRESHOLDS, nearlyFull: 90 })).toMatch(/below Last seats/)
    expect(settingFault('promotion_thresholds', { ...DEFAULT_THRESHOLDS, lastSeats: 100 })).toMatch(/between 1 and 99/)
    expect(settingFault('service_days', { critical: 1, high: 0, normal: 3, low: 5 })).toMatch(/never due later/)
    expect(settingFault('service_days', { critical: 0, high: 1, normal: 3 })).toMatch(/incomplete/)
    expect(settingFault('service_days', { critical: 0, high: 1.5, normal: 3, low: 5 })).toMatch(/whole number/)
    expect(settingFault('verification', { soonDays: 91 })).toMatch(/between 1 and 90/)
    expect(settingFault('verification', { soonDays: 7 })).toBeNull()
  })

  it('describes a change value by value', () => {
    expect(changeLines('service_days', { critical: 0, high: 1, normal: 3, low: 5 }, { critical: 0, high: 1, normal: 4, low: 6 })).toEqual(['Normal: 3 to 4 business days', 'Low: 5 to 6 business days'])
    expect(sameValue(currentValue(DEFAULT_SETTINGS, 'verification'), { soonDays: 14 })).toBe(true)
    expect(serviceText(0)).toBe('same business day')
    expect(serviceText(1)).toBe('1 business day')
    expect(serviceText(4)).toBe('4 business days')
  })

  it('counts a due date with the service levels it is given', () => {
    // Monday 1 March 2027. Normal at three days is Thursday, at four days Friday.
    expect(serviceDueDate('normal', '2027-03-01')).toBe('2027-03-04')
    expect(serviceDueDate('normal', '2027-03-01', new Set(), { critical: 0, high: 2, normal: 4, low: 6 })).toBe('2027-03-05')
  })

  it('offers only active list values', () => {
    expect(activeLists([
      { id: '1', list: 'market', label: 'Philippines', is_active: true },
      { id: '2', list: 'market', label: 'Indonesia', is_active: true },
      { id: '3', list: 'market', label: 'Retired', is_active: false },
      { id: '4', list: 'campaign_type', label: 'Webinar', is_active: true },
    ])).toEqual({ campaign_type: ['Webinar'], market: ['Indonesia', 'Philippines'], business_stream: [] })
  })
})
