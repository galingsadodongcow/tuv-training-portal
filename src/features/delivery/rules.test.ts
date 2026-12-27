import { describe, expect, it } from 'vitest'
import { monthCalendarDays, moveCalendarAnchor, sessionDateKey, weekCalendarDays } from './calendar'
import { awaitsScheduling, formatMoment, hasIncompleteOutcome, sessionSeatSummary } from './rules'
import type { DeliveryOrderLine, DeliverySession, Participant, SessionReservation } from './types'

const session = { id: 's1', capacity: 2 } as DeliverySession
const participant = (status: Participant['status'], attendance_status: Participant['attendance_status'] = 'pending', assessment_status: Participant['assessment_status'] = 'pending') => ({
  session_id: 's1', status, attendance_status, assessment_status,
}) as Participant

describe('delivery rules', () => {
  it('counts active seats without treating waitlisted records as occupied', () => {
    expect(sessionSeatSummary(session, [participant('confirmed'), participant('registered'), participant('waitlisted')])).toEqual({
      occupied: 2,
      waitlisted: 1,
      available: 0,
    })
  })

  it('does not double-count named participants already covered by a commercial reservation', () => {
    const allocated = { ...participant('confirmed'), order_line_id: 'line-1' } as Participant
    const reservation = {
      session_id: 's1',
      order_line_id: 'line-1',
      confirmed_seats: 2,
      waitlisted_seats: 1,
      status: 'partial',
    } as SessionReservation

    expect(sessionSeatSummary({ ...session, capacity: 5 }, [allocated], [reservation])).toEqual({
      occupied: 2,
      waitlisted: 1,
      available: 3,
    })
  })

  it('requires final attendance and assessment for active participants only', () => {
    expect(hasIncompleteOutcome(participant('confirmed'))).toBe(true)
    expect(hasIncompleteOutcome(participant('completed', 'present', 'passed'))).toBe(false)
    expect(hasIncompleteOutcome(participant('waitlisted'))).toBe(false)
  })

  it('builds a Monday-first month grid of the weeks that hold a day of the month', () => {
    const grid = (date: string) => { const days = monthCalendarDays(date); return [days.length / 7, days[0], days[days.length - 1]] }
    expect(grid('2026-09-15')).toEqual([5, '2026-08-31', '2026-10-04'])
    // February 2027 starts on a Monday and ends on a Sunday. May 2027 starts on a Saturday.
    expect(grid('2027-02-28')).toEqual([4, '2027-02-01', '2027-02-28'])
    expect(grid('2027-05-01')).toEqual([6, '2027-04-26', '2027-06-06'])
    // Over the turn of a year.
    expect(grid('2027-12-31')).toEqual([5, '2027-11-29', '2028-01-02'])
    expect(grid('2027-01-01')).toEqual([5, '2026-12-28', '2027-01-31'])
  })

  it('builds Monday-first weeks and moves between periods', () => {
    expect(weekCalendarDays('2026-09-09')).toEqual([
      '2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13',
    ])
    expect(moveCalendarAnchor('2026-01-31', 'month', 1)).toBe('2026-02-28')
    expect(moveCalendarAnchor('2026-09-09', 'week', -1)).toBe('2026-09-02')
  })

  it('places sessions on their Asia/Manila calendar date', () => {
    expect(sessionDateKey({ starts_at: '2026-09-07T16:30:00.000Z' })).toBe('2026-09-08')
  })
})

describe('order lines that wait for a session', () => {
  const line = (change: Partial<DeliveryOrderLine> = {}) => ({ id: 'l1', learning_type: 'classroom', delivery_intent: 'operations_to_assign', ...change }) as DeliveryOrderLine
  const accepted = { status: 'with_operations' }

  it('lists an accepted line without a session', () => {
    expect(awaitsScheduling(line(), accepted, new Set())).toBe(true)
    expect(awaitsScheduling(line({ delivery_intent: 'private_session' }), { status: 'fulfillment' }, new Set())).toBe(true)
  })

  it('leaves out every line the database refuses', () => {
    expect(awaitsScheduling(line({ delivery_intent: 'existing_session', session_id: 's1' }), accepted, new Set())).toBe(false)
    expect(awaitsScheduling(line(), accepted, new Set(['l1']))).toBe(false)
    expect(awaitsScheduling(line({ learning_type: 'e_learning' }), accepted, new Set())).toBe(false)
    expect(awaitsScheduling(line(), { status: 'pending_operations' }, new Set())).toBe(false)
    expect(awaitsScheduling(line(), undefined, new Set())).toBe(false)
  })
})

describe('moments', () => {
  it('shows Manila time, also across midnight', () => {
    expect(formatMoment('2026-12-27T06:05:00Z')).toMatch(/Dec 27, 2026.*2:05\s?PM/i)
    expect(formatMoment('2026-12-31T20:30:00Z')).toMatch(/Jan 1, 2027.*4:30\s?AM/i)
  })
})
