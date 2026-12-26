import { describe, expect, it } from 'vitest'
import { configurationFault, promotionIndicators } from './priority'

const at = (days: number, confirmed = 2, minimum = 5, capacity = 20, waitlisted = 0) => promotionIndicators({ days, confirmed, minimum, capacity, waitlisted })

describe('promotion urgency by days to start, below minimum', () => {
  it.each([
    [90, 'scheduled'], [61, 'scheduled'], [60, 'promotion_required'], [31, 'promotion_required'], [30, 'priority_promotion'], [15, 'priority_promotion'],
    [14, 'critical_enrollment'], [8, 'critical_enrollment'], [7, 'go_no_go_review'], [0, 'go_no_go_review'], [-1, 'started'],
  ])('%i days gives %s', (days, urgency) => {
    expect(at(days).urgency).toBe(urgency)
  })

  it('is minimum achieved at or above the minimum, whatever the date', () => {
    expect(at(3, 5).urgency).toBe('minimum_achieved')
    expect(at(90, 9).urgency).toBe('minimum_achieved')
    expect(at(3, 5).needed).toBe(0)
  })

  it('explains the result with the numbers used', () => {
    expect(at(10).why.urgency).toBe('Starts in 10 days. Between 8 and 14 days. 2 confirmed against a minimum of 5, 3 more needed.')
  })
})

describe('capacity status', () => {
  it.each([[15, 'available'], [16, 'nearly_full'], [17, 'nearly_full'], [18, 'last_seats'], [19, 'last_seats'], [20, 'fully_booked'], [21, 'fully_booked']])('%i of 20 is %s', (confirmed, capacity) => {
    expect(at(40, confirmed).capacity).toBe(capacity)
  })

  it('keeps the waitlist as its own flag', () => {
    const full = at(5, 20, 5, 20, 3)
    expect([full.capacity, full.waitlist, full.urgency]).toEqual(['fully_booked', true, 'minimum_achieved'])
    const short = at(5, 1, 5, 20, 2)
    expect([short.capacity, short.waitlist, short.urgency]).toEqual(['available', true, 'go_no_go_review'])
  })
})

describe('sessions the rules cannot use', () => {
  it('reports a configuration exception and never divides by zero', () => {
    for (const [minimum, capacity] of [[5, 0], [0, 20], [25, 20], [5, Number.NaN]]) {
      const result = at(10, 0, minimum, capacity)
      expect([result.urgency, result.capacity, result.percent]).toEqual(['configuration', 'configuration', null])
    }
    expect(configurationFault(5, 20)).toBeNull()
  })
})
