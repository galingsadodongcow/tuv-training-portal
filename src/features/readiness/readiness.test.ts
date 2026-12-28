import { describe, expect, it } from 'vitest'
import type { DeliverySession, DeliveryWorkspace } from '../delivery/types'
import type { MarketingWorkspace } from '../marketing/types'
import { classCounts, matchesReadiness, orderReadiness, readinessRows, sortReadiness, windowSummary } from './readiness'

const TODAY = '2027-01-04'
let number = 0
function session(day: string, change: Partial<DeliverySession> = {}): DeliverySession {
  number += 1
  return {
    id: `s${number}`, session_number: number, order_id: null, order_line_id: null, course_id: 'c1', learning_type: 'classroom', trainer_id: 't1', venue_id: 'v1', room_id: null, operations_owner_id: 'p1',
    status: 'open', starts_at: `${day}T01:00:00Z`, ends_at: `${day}T09:00:00Z`, timezone: 'Asia/Manila', capacity: 20, minimum_participants: 5, offering_type: 'public', publication_status: 'published',
    go_status: 'go', go_decided_by: null, go_decided_at: null, go_reason: null, notes: null, cancellation_reason: null, created_at: '', updated_at: '', ...change,
  } as DeliverySession
}

function world(sessions: DeliverySession[], change: Partial<DeliveryWorkspace> = {}, seats: Record<string, number> = {}): { delivery: DeliveryWorkspace; marketing: MarketingWorkspace } {
  const delivery = {
    sessions, participants: [], orders: [], orderLines: [],
    courses: [{ id: 'c1', category_id: null, code: 'ISO-1', title: 'Course one', duration_minutes: 480, default_capacity: 20, default_min_participants: 5 }],
    trainers: [{ id: 't1', name: 'Trainer One', is_active: true }, { id: 't2', name: 'Trainer Two', is_active: true }],
    trainerCourses: [{ trainer_id: 't1', course_id: 'c1', qualified_until: null, is_active: true }, { trainer_id: 't2', course_id: 'c1', qualified_until: '2027-01-10', is_active: true }],
    venues: [{ id: 'v1', name: 'Makati', venue_type: 'physical', capacity: 30, address: null, is_active: true }],
    customers: [], profiles: [], rooms: [], scheduleBlocks: [], categories: [], certificateSignoffs: [], certificateDecisions: [], decisionRule: true, signoffRule: true,
    reservations: Object.entries(seats).map(([session_id, confirmed_seats], index) => ({ id: `r${index}`, session_id, order_line_id: 'l', requested_seats: confirmed_seats, confirmed_seats, waitlisted_seats: 0, status: 'confirmed' })),
    ...change,
  } as unknown as DeliveryWorkspace
  const marketing = {
    courses: [{ course_id: 'c1', pimcore_id: 'P1', is_live: true }],
    sessions: sessions.map((item) => ({ session_id: item.id, docebo_id: 'D', is_live: true, listed_starts_at: item.starts_at })),
    requests: [], prices: [{ course_id: 'c1', learning_type: 'classroom' }],
  } as unknown as MarketingWorkspace
  return { delivery, marketing }
}

const only = (sessions: DeliverySession[], change: Partial<DeliveryWorkspace> = {}, seats: Record<string, number> = {}, marketing: Partial<MarketingWorkspace> = {}) => {
  const data = world(sessions, change, seats)
  return readinessRows(data.delivery, { ...data.marketing, ...marketing }, TODAY)
}

describe('training readiness', () => {
  it('calls a session ready when trainer, venue, seats, decision and listing are in place', () => {
    const item = session('2027-01-20')
    const [row] = only([item], {}, { [item.id]: 6 })
    expect(row).toMatchObject({ cls: 'ready', reasons: [], days: 16, confirmed: 6, trainer: 'Trainer One', venue: 'Makati' })
  })

  it('raises a missing trainer by the days left', () => {
    const rows = only([session('2027-01-08', { trainer_id: null }), session('2027-01-15', { trainer_id: null }), session('2027-01-30', { trainer_id: null }), session('2027-03-30', { trainer_id: null })],
      {}, { s2: 9, s3: 9, s4: 9, s5: 9 })
    expect(rows.map((row) => row.reasons.find((reason) => reason.area === 'trainer')?.level)).toEqual(['blocked', 'critical', 'at_risk', 'attention'])
  })

  it('checks the qualification on the training day and a trainer in two sessions at one time', () => {
    const late = session('2027-01-20', { trainer_id: 't2' })
    const [row] = only([late], {}, { [late.id]: 9 })
    expect(row.cls).toBe('at_risk')
    expect(row.summary).toContain('Trainer Two: no valid qualification')
    const first = session('2027-01-21')
    const second = session('2027-01-21')
    const other = session('2027-01-21', { starts_at: '2027-01-21T10:00:00Z', ends_at: '2027-01-21T12:00:00Z' })
    const rows = only([first, second, other], {}, { [first.id]: 9, [second.id]: 9, [other.id]: 9 })
    expect(rows.map((item) => item.reasons.some((reason) => reason.text.includes('at the same time')))).toEqual([true, true, false])
  })

  it('uses the approved promotion bands for a public session below its minimum', () => {
    const rows = only([session('2027-01-09'), session('2027-01-16'), session('2027-01-28'), session('2027-02-20'), session('2027-04-20')])
    expect(rows.map((row) => row.reasons.find((reason) => reason.area === 'enrollment')?.level)).toEqual(['critical', 'at_risk', 'attention', 'attention', undefined])
    expect(rows[0].reasons[0].text).toContain('Go/No-Go review')
    expect(rows[4].cls).toBe('ready')
  })

  it('blocks a session whose minimum or capacity is unusable, and a no-go that is still on the calendar', () => {
    const [setup] = only([session('2027-02-20', { minimum_participants: 0 })])
    expect(setup.cls).toBe('blocked')
    const stopped = session('2027-02-20', { go_status: 'no_go', go_reason: 'Too few seats.' })
    const [row] = only([stopped], {}, { [stopped.id]: 9 })
    expect(row).toMatchObject({ cls: 'blocked' })
    expect(row.summary).toContain('no-go')
  })

  it('waits for the go decision when nothing else is open', () => {
    const item = session('2027-01-14', { go_status: 'pending' })
    const [row] = only([item], {}, { [item.id]: 9 })
    expect(row.cls).toBe('awaiting')
    const far = session('2027-03-14', { go_status: 'pending' })
    expect(only([far], {}, { [far.id]: 9 })[0].cls).toBe('ready')
  })

  it('never reads a missing webshop record as not published', () => {
    const item = session('2027-02-20')
    const [row] = only([item], {}, { [item.id]: 9 }, { sessions: [] })
    expect(row.cls).toBe('attention')
    expect(row.summary).toBe('No Docebo record in the portal. The webshop publication is not verified.')
    expect(row.reasons[0].owner).toBe('Marketing')
  })

  it('leaves the webshop check out when the webshop records did not load', () => {
    const item = session('2027-02-20')
    const data = world([item], {}, { [item.id]: 9 })
    const [row] = readinessRows(data.delivery, { courses: [], sessions: [], prices: [] }, TODAY, undefined, { listings: false, prices: false })
    expect(row.reasons).toEqual([])
  })

  it('judges a private session by its roster, not by a minimum', () => {
    const empty = session('2027-01-20', { offering_type: 'private', publication_status: 'draft', minimum_participants: 1 })
    const [row] = only([empty])
    expect(row.reasons.map((reason) => reason.area)).toEqual(['enrollment'])
    expect(row.reasons[0]).toMatchObject({ level: 'attention', owner: 'Sales' })
  })

  it('leaves out past and running sessions and marks a cancelled one as not applicable', () => {
    const rows = only([session('2027-01-02'), session('2027-01-05', { status: 'in_progress' }), session('2027-01-06', { status: 'completed' }), session('2027-01-07', { status: 'cancelled' })])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ cls: 'not_applicable', summary: 'The session is cancelled.' })
  })

  it('counts by window, filters and sorts worst first', () => {
    const near = session('2027-01-08', { trainer_id: null })
    const mid = session('2027-01-25')
    const far = session('2027-03-20')
    const rows = only([near, mid, far], {}, { [near.id]: 9, [mid.id]: 9, [far.id]: 9 })
    expect(windowSummary(rows).map((item) => item.total)).toEqual([1, 1, 2, 2, 3])
    expect(classCounts(rows)).toMatchObject({ blocked: 1, ready: 2 })
    expect(rows.filter((row) => matchesReadiness(row, { within: 90, cls: 'blocked' }))).toHaveLength(1)
    expect(rows.filter((row) => matchesReadiness(row, { within: 90, area: 'trainer', owner: 'Operations' }))).toHaveLength(1)
    expect(rows.filter((row) => matchesReadiness(row, { from: '2027-03-01', to: '2027-03-31' }))).toHaveLength(1)
    expect(rows.filter((row) => matchesReadiness(row, { within: 90, search: 'iso-1' }))).toHaveLength(3)
    expect(sortReadiness([...rows].reverse())[0].cls).toBe('blocked')
    // The page and its file read the order from the address.
    const days = (query: { sort?: string; dir?: string }) => orderReadiness([...rows].reverse(), query).map((row) => row.session.id)
    expect(days({})).toEqual(sortReadiness(rows).map((row) => row.session.id))
    expect(days({ sort: 'start', dir: 'asc' })).toEqual([near.id, mid.id, far.id])
    expect(days({ sort: 'start', dir: 'desc' })).toEqual([far.id, mid.id, near.id])
  })

  it('opens the same sessions the overview counts', () => {
    const plain = session('2027-01-20')
    const few = session('2027-01-21')
    const undecided = session('2027-01-22', { go_status: 'pending' })
    const alone = session('2027-01-23', { trainer_id: null })
    const running = session('2027-01-24', { status: 'in_progress', trainer_id: null })
    const all = [plain, few, undecided, alone, running]
    const rows = only(all, {}, Object.fromEntries(all.map((item) => [item.id, item === few ? 4 : 5])))
    const ids = (value: string) => rows.filter((row) => matchesReadiness(row, { only: value })).map((row) => row.session.id).sort()
    expect(ids('open')).toEqual([plain.id, few.id, undecided.id, alone.id].sort())
    expect(ids('minimum')).toEqual([few.id])
    expect(ids('decision')).toEqual([undecided.id])
    expect(ids('trainer')).toEqual([alone.id])
  })
})
