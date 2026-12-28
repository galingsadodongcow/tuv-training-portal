import { describe, expect, it } from 'vitest'
import { monthCalendarDays, moveCalendarAnchor, sessionDateKey, weekCalendarDays } from './calendar'
import { awaitsScheduling, formatMoment, hasIncompleteOutcome, isBookable, manilaStamp, refusalText, scheduledLines, sessionSeatSummary, tooEarly, transferTargetsFor } from './rules'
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

describe('training rules of Wave 13J', () => {
  it('writes Manila time for a spreadsheet', () => {
    expect(manilaStamp('2026-12-27T16:02:00Z')).toBe('2026-12-28 00:02')
    expect(manilaStamp(null)).toBeNull()
  })

  it('says a refused roster entry in plain words and keeps a sentence of the database', () => {
    expect(refusalText('new row for relation "participants" violates check constraint "participants_phone_check"')).toBe('Phone must be 5 to 40 characters.')
    expect(refusalText('duplicate key value violates unique constraint "participants_session_email_active_key"')).toBe('This email is already on the roster of this session.')
    expect(refusalText('duplicate key value violates unique constraint "other_key"')).not.toContain('constraint')
    expect(refusalText('Record a Go decision before starting the session')).toBe('Record a Go decision before starting the session')
  })

  it('names the training day only while it lies ahead, by the Manila date', () => {
    const day = '2027-03-16T01:00:00Z'
    expect(tooEarly(day, new Date('2027-03-15T15:59:00Z'))).toContain('2027')
    expect(tooEarly(day, new Date('2027-03-15T16:01:00Z'))).toBeNull()
  })

  it('gives the line of a cancelled session back', () => {
    const lines = scheduledLines([{ order_line_id: 'a', status: 'cancelled' }, { order_line_id: 'b', status: 'scheduled' }])
    expect([lines.has('a'), lines.has('b')]).toEqual([false, true])
  })

  it('counts a session as bookable only while it is planned and has a seat', () => {
    expect(isBookable({ status: 'open', go_status: 'go' }, 1)).toBe(true)
    expect(isBookable({ status: 'open', go_status: 'go' }, 0)).toBe(false)
    expect(isBookable({ status: 'cancelled', go_status: 'pending' }, 9)).toBe(false)
    expect(isBookable({ status: 'scheduled', go_status: 'no_go' }, 9)).toBe(false)
  })

  it('offers no private session of another customer', () => {
    const targets = [{ id: 'p', offering_type: 'public', order_id: null }, { id: 'own', offering_type: 'private', order_id: 'o1' }, { id: 'other', offering_type: 'private', order_id: 'o2' }] as DeliverySession[]
    const orders = [{ id: 'o1', customer_id: 'c1' }, { id: 'o2', customer_id: 'c2' }]
    expect(transferTargetsFor({ customer_id: 'c1' }, targets, orders).map((item) => item.id)).toEqual(['p', 'own'])
  })
})
