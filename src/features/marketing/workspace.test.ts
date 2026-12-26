import { describe, expect, it } from 'vitest'
import { daysBetween, dueText, enrollment, marketingTab, matchesEnrollmentView, matchesRequestView, matchesWebshopView, planWeeks, seatCounts, type EnrollmentState, type MarketingRow } from './workspace'
import type { MarketingRequest } from './types'

const session = { capacity: 12, minimum_participants: 5 }

describe('marketingTab', () => {
  it('falls back to the overview for an unknown tab', () => {
    expect(marketingTab('webshop')).toBe('webshop')
    expect(marketingTab('nope')).toBe('overview')
    expect(marketingTab(undefined)).toBe('overview')
  })
})

describe('enrollment', () => {
  it('counts what is still needed to reach the minimum', () => {
    expect(enrollment(session, { occupied: 2, waitlisted: 0 })).toMatchObject({ needed: 3, available: 10, percent: 17, state: 'below_minimum' })
  })
  it('reports the minimum as reached from the minimum itself', () => {
    expect(enrollment(session, { occupied: 5, waitlisted: 0 })).toMatchObject({ needed: 0, state: 'minimum_reached' })
  })
  it('reports a full session and a waitlist', () => {
    expect(enrollment(session, { occupied: 12, waitlisted: 0 })).toMatchObject({ available: 0, percent: 100, state: 'full' })
    expect(enrollment(session, { occupied: 12, waitlisted: 2 }).state).toBe('waitlist')
  })
  it('never shows negative seats or more than 100 percent', () => {
    expect(enrollment(session, { occupied: 14, waitlisted: 0 })).toMatchObject({ available: 0, percent: 100, needed: 0 })
    expect(enrollment({ capacity: 0, minimum_participants: 0 }, { occupied: 0, waitlisted: 0 }).percent).toBe(0)
  })
})

describe('daysBetween', () => {
  it('counts whole days across month, year and leap day', () => {
    expect(daysBetween('2027-01-31', '2027-02-01')).toBe(1)
    expect(daysBetween('2027-12-31', '2028-01-01')).toBe(1)
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2)
    expect(daysBetween('2027-03-10', '2027-03-01')).toBe(-9)
  })
})

describe('seatCounts', () => {
  it('adds reserved seats and directly registered participants, and leaves released seats out', () => {
    const counts = seatCounts({
      reservations: [
        { session_id: 'a', status: 'confirmed', confirmed_seats: 3, waitlisted_seats: 1 },
        { session_id: 'a', status: 'released', confirmed_seats: 4, waitlisted_seats: 0 },
      ],
      participants: [
        { session_id: 'a', order_line_id: null, status: 'registered' },
        { session_id: 'a', order_line_id: 'line', status: 'registered' },
        { session_id: 'a', order_line_id: null, status: 'waitlisted' },
        { session_id: 'a', order_line_id: null, status: 'cancelled' },
      ],
    } as never)
    expect(counts.get('a')).toEqual({ occupied: 4, waitlisted: 2 })
  })
})

describe('requests', () => {
  const today = '2027-03-10'
  it('shows open, overdue and closed requests in the right views', () => {
    const late = { status: 'in_progress', needed_by: '2027-03-09' } as const
    expect(matchesRequestView(late, 'open', today)).toBe(true)
    expect(matchesRequestView(late, 'overdue', today)).toBe(true)
    expect(matchesRequestView({ status: 'new', needed_by: today }, 'overdue', today)).toBe(false)
    expect(matchesRequestView({ status: 'done', needed_by: '2027-03-01' }, 'overdue', today)).toBe(false)
    expect(matchesRequestView({ status: 'done', needed_by: '2027-03-01' }, 'done', today)).toBe(true)
    expect(matchesRequestView({ status: 'done', needed_by: '2027-03-01' }, 'all', today)).toBe(true)
  })
  it('puts the due date in words', () => {
    expect(dueText({ status: 'new', needed_by: '2027-03-09' }, today)).toEqual({ text: '1 day overdue', urgent: true })
    expect(dueText({ status: 'new', needed_by: '2027-03-01' }, today)).toEqual({ text: '9 days overdue', urgent: true })
    expect(dueText({ status: 'new', needed_by: today }, today)).toEqual({ text: 'Due today', urgent: true })
    expect(dueText({ status: 'new', needed_by: '2027-03-11' }, today)).toEqual({ text: 'Due tomorrow', urgent: false })
    expect(dueText({ status: 'in_progress', needed_by: '2027-03-17' }, today)).toEqual({ text: 'Due in 7 days', urgent: false })
    expect(dueText({ status: 'done', needed_by: '2027-03-01' }, today)).toEqual({ text: '2027-03-01', urgent: false })
  })
})

describe('planWeeks', () => {
  it('groups sessions and open requests by week from Monday and keeps empty weeks', () => {
    const rows = [{ dateKey: '2027-03-08' }, { dateKey: '2027-03-14' }, { dateKey: '2027-03-22' }] as MarketingRow[]
    const requests = [
      { status: 'new', needed_by: '2027-03-12' },
      { status: 'done', needed_by: '2027-03-12' },
      { status: 'in_progress', needed_by: '2027-03-23' },
    ] as MarketingRequest[]
    const weeks = planWeeks(rows, requests, '2027-03-10', 3)
    expect(weeks.map((week) => [week.start, week.end, week.rows.length, week.requests.length])).toEqual([
      ['2027-03-08', '2027-03-14', 2, 1],
      ['2027-03-15', '2027-03-21', 0, 0],
      ['2027-03-22', '2027-03-28', 1, 1],
    ])
  })
})

describe('figures and the lists they open', () => {
  const row = (id: number, part: Partial<MarketingRow> & { state?: EnrollmentState }) => ({
    session: { id: `s${id}`, session_number: id }, dateKey: '2027-01-10', days: 10, code: `C-${id}`, title: `Course ${id}`, venue: 'Venue', doceboId: null, pimcoreId: null,
    sellable: true, gaps: [], missing: [], enrollment: { state: part.state ?? 'minimum_reached' }, ...part,
  }) as unknown as MarketingRow
  const rows = [
    row(1, { state: 'full' }),
    row(2, { state: 'waitlist', gaps: ['listing'] }),
    row(3, { state: 'below_minimum', gaps: ['listing'], days: 40, dateKey: '2027-02-09' }),
    row(4, { sellable: false, gaps: ['remove'], days: -2 }),
  ]

  it('keeps fully booked and waitlist apart', () => {
    expect(rows.filter((item) => matchesEnrollmentView(item, { within: 14, state: 'full' })).map((item) => item.session.id)).toEqual(['s1'])
    expect(rows.filter((item) => matchesEnrollmentView(item, { within: 14, state: 'waitlist' })).map((item) => item.session.id)).toEqual(['s2'])
  })

  it('keeps the time window on the Docebo listing figure', () => {
    expect(rows.filter((item) => matchesWebshopView(item, { gap: 'listing', within: 14 })).map((item) => item.session.id)).toEqual(['s2'])
    expect(rows.filter((item) => matchesWebshopView(item, { gap: 'listing' })).map((item) => item.session.id)).toEqual(['s2', 's3'])
  })

  it('leaves a session that is no longer on sale out of enrollment and inside webshop work', () => {
    expect(rows.filter((item) => matchesEnrollmentView(item, {})).length).toBe(3)
    expect(rows.filter((item) => matchesWebshopView(item, { gap: 'any' })).length).toBe(3)
    expect(rows.filter((item) => matchesWebshopView(item, { gap: 'ready' })).map((item) => item.session.id)).toEqual(['s1'])
  })
})
