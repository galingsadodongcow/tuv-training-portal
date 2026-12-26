import { describe, expect, it } from 'vitest'
import type { DeliveryWorkspace } from '@/features/delivery/types'
import type { CommercialWorkspace } from '@/features/sales/types'
import { manilaDateKey } from '../delivery/calendar'
import { buildManagementReport } from './derive'

const base = { from: '', to: '', customerId: '', courseId: '', trainerId: '', venueId: '', currency: 'PHP' }

function commercialOf(part: Record<string, unknown>): CommercialWorkspace {
  return { customers: [], contacts: [], inquiries: [], quotations: [], quotationLines: [], orders: [], orderLines: [], profiles: [], courses: [], prices: [], reservations: [], ...part } as unknown as CommercialWorkspace
}

function deliveryOf(part: Record<string, unknown>): DeliveryWorkspace {
  return { sessions: [], participants: [], orders: [], orderLines: [], courses: [], trainers: [], trainerCourses: [], venues: [], customers: [], profiles: [], rooms: [], scheduleBlocks: [], reservations: [], categories: [], ...part } as unknown as DeliveryWorkspace
}

const order = (id: string, customer: string, status = 'fulfillment', createdAt = '2026-08-03T02:00:00Z') => ({ id, customer_id: customer, status, created_at: createdAt })
const line = (id: string, orderId: string, count: number, price: number, currency = 'PHP', extra: Record<string, unknown> = {}) => ({ id, order_id: orderId, course_id: 'course-1', participant_count: count, unit_price: price, currency, delivery_intent: 'operations_to_assign', session_id: null, ...extra })

describe('average order value per currency', () => {
  const commercial = commercialOf({
    orders: [order('a', 'c1'), order('b', 'c1')],
    orderLines: [line('la', 'a', 1, 20_000, 'PHP'), line('lb', 'b', 1, 150, 'USD')],
  })

  it('counts only the orders that carry value in the chosen currency', () => {
    const php = buildManagementReport(commercial, deliveryOf({}), { ...base, currency: 'PHP' })
    expect([php.currency, php.committedValue, php.committedOrders]).toEqual(['PHP', 20_000, 1])
    expect((php.committedValue ?? 0) / (php.committedOrders ?? 1)).toBe(20_000)
    const usd = buildManagementReport(commercial, deliveryOf({}), { ...base, currency: 'USD' })
    expect([usd.currency, usd.committedValue, usd.committedOrders]).toEqual(['USD', 150, 1])
    expect((usd.committedValue ?? 0) / (usd.committedOrders ?? 1)).toBe(150)
  })

  it('keeps the chosen currency when the scope holds no record in it', () => {
    const eur = buildManagementReport(commercial, deliveryOf({}), { ...base, currency: 'EUR' })
    expect([eur.currency, eur.committedValue, eur.committedOrders]).toEqual(['EUR', 0, 0])
  })

  it('counts an order with several lines once and leaves cancelled and returned orders out', () => {
    const report = buildManagementReport(commercialOf({
      orders: [order('a', 'c1'), order('b', 'c1', 'cancelled'), order('c', 'c1', 'returned'), order('d', 'c1', 'completed')],
      orderLines: [line('l1', 'a', 2, 5_000), line('l2', 'a', 1, 10_000), line('l3', 'b', 1, 99_000), line('l4', 'c', 1, 77_000), line('l5', 'd', 1, 30_000), line('l6', 'd', 1, 100, 'USD')],
    }), deliveryOf({}), base)
    expect([report.committedValue, report.committedOrders]).toEqual([50_000, 2])
  })

  it('returns zero orders for an empty scope', () => {
    const report = buildManagementReport(commercialOf({}), deliveryOf({}), base)
    expect([report.committedValue, report.committedOrders]).toEqual([0, 0])
  })
})

describe('Philippine business dates', () => {
  it('reads 00:30 in Manila on 1 January as 1 January', () => {
    expect(manilaDateKey('2026-12-31T16:30:00Z')).toBe('2027-01-01')
    expect(manilaDateKey('2026-12-31T15:59:59Z')).toBe('2026-12-31')
    expect(manilaDateKey('2028-02-28T16:00:00Z')).toBe('2028-02-29')
    expect(manilaDateKey('2027-03-31')).toBe('2027-03-31')
  })

  it('places leads, quotations and orders on the Manila date at day, month, quarter and year borders', () => {
    const at = '2026-12-31T16:30:00Z'
    const commercial = commercialOf({
      inquiries: [{ id: 'i1', customer_id: 'c1', course_id: 'course-1', status: 'won', created_at: at }],
      quotations: [{ id: 'q1', inquiry_id: 'i1', customer_id: 'c1', status: 'sent', created_at: at }],
      orders: [order('a', 'c1', 'fulfillment', at)],
      orderLines: [line('la', 'a', 1, 20_000)],
    })
    const january = buildManagementReport(commercial, deliveryOf({}), { ...base, from: '2027-01-01', to: '2027-01-01' })
    expect(january.sourceCounts).toMatchObject({ inquiries: 1, orders: 1 })
    expect(january.committedValue).toBe(20_000)
    expect(january.quotes?.reduce((total, item) => total + item.count, 0)).toBe(1)
    const december = buildManagementReport(commercial, deliveryOf({}), { ...base, from: '2026-10-01', to: '2026-12-31' })
    expect(december.sourceCounts).toMatchObject({ inquiries: 0, orders: 0 })
    expect(december.committedValue).toBe(0)
  })
})

describe('public session relationships', () => {
  const session = { id: 's1', session_number: 1, order_id: null, order_line_id: null, course_id: 'course-1', trainer_id: 't1', venue_id: 'v1', status: 'open', offering_type: 'public', starts_at: '2026-09-07T01:00:00Z', ends_at: '2026-09-07T09:00:00Z', capacity: 10 }
  const person = (id: string, customer: string, status = 'confirmed') => ({ id, session_id: 's1', customer_id: customer, status, attendance_status: 'pending', assessment_status: 'pending', certificate_status: 'not_eligible' })
  const reservation = (id: string, lineId: string, seats: number, status = 'confirmed') => ({ id, session_id: 's1', order_line_id: lineId, requested_seats: seats, confirmed_seats: seats, waitlisted_seats: 0, status })
  const masters = { courses: [{ id: 'course-1', code: 'C-1', title: 'Course', duration_minutes: 480 }], trainers: [{ id: 't1', name: 'Trainer', is_active: true }, { id: 't2', name: 'Other', is_active: true }], venues: [{ id: 'v1', name: 'Venue' }] }

  const commercial = commercialOf({
    orders: [order('a', 'c1')],
    orderLines: [line('la', 'a', 1, 20_000, 'PHP', { delivery_intent: 'existing_session', session_id: 's1' })],
    reservations: [reservation('r1', 'la', 1)],
  })
  const delivery = deliveryOf({ ...masters, sessions: [session], participants: [person('p1', 'c1')] })
  const figures = (filters: Partial<typeof base>, c = commercial, d = delivery) => {
    const report = buildManagementReport(c, d, { ...base, ...filters })
    return [report.committedValue, report.sourceCounts.sessions, report.sourceCounts.participants]
  }

  it('gives the same figures with no filter and with the customer, trainer or venue filter', () => {
    expect(figures({})).toEqual([20_000, 1, 1])
    expect(figures({ customerId: 'c1' })).toEqual([20_000, 1, 1])
    expect(figures({ trainerId: 't1' })).toEqual([20_000, 1, 1])
    expect(figures({ venueId: 'v1' })).toEqual([20_000, 1, 1])
    expect(figures({ trainerId: 't2' })).toEqual([0, 0, 0])
    expect(figures({ customerId: 'c9' })).toEqual([0, 0, 0])
  })

  it('keeps another customer in the same public session out of a customer total', () => {
    const shared = commercialOf({
      orders: [order('a', 'c1'), order('b', 'c2')],
      orderLines: [line('la', 'a', 2, 10_000, 'PHP', { session_id: 's1' }), line('lb', 'b', 3, 10_000, 'PHP', { session_id: 's1' })],
      reservations: [reservation('r1', 'la', 2), reservation('r2', 'lb', 3)],
    })
    const roster = deliveryOf({ ...masters, sessions: [session], participants: [person('p1', 'c1'), person('p2', 'c1'), person('p3', 'c2'), person('p4', 'c2'), person('p5', 'c2', 'waitlisted')] })
    expect(figures({}, shared, roster)).toEqual([50_000, 1, 5])
    expect(figures({ customerId: 'c1' }, shared, roster)).toEqual([20_000, 1, 2])
    expect(figures({ customerId: 'c2' }, shared, roster)).toEqual([30_000, 1, 3])
    expect(figures({ trainerId: 't1' }, shared, roster)).toEqual([50_000, 1, 5])
    const one = buildManagementReport(shared, roster, { ...base, customerId: 'c1' })
    expect(one.monthlyDelivery[0]).toMatchObject({ enrolled: 2, capacity: 2 })
  })

  it('counts each order once when it has lines in two sessions, and only the line of the filtered session', () => {
    const second = { ...session, id: 's2', session_number: 2, trainer_id: 't2' }
    const two = commercialOf({
      orders: [order('a', 'c1')],
      orderLines: [line('l1', 'a', 1, 20_000, 'PHP', { session_id: 's1' }), line('l2', 'a', 1, 5_000, 'PHP', { session_id: 's2' })],
    })
    const d = deliveryOf({ ...masters, sessions: [session, second], participants: [] })
    const all = buildManagementReport(two, d, base)
    expect([all.committedValue, all.committedOrders]).toEqual([25_000, 1])
    const t2 = buildManagementReport(two, d, { ...base, trainerId: 't2' })
    expect([t2.committedValue, t2.committedOrders, t2.sourceCounts.sessions]).toEqual([5_000, 1, 1])
  })

  it('ignores a released reservation and still links a private session through its order', () => {
    const released = commercialOf({ orders: [order('a', 'c1')], orderLines: [line('la', 'a', 1, 20_000)], reservations: [reservation('r1', 'la', 1, 'released')] })
    expect(figures({ trainerId: 't1' }, released, deliveryOf({ ...masters, sessions: [session], participants: [] }))).toEqual([0, 1, 0])
    const privateSession = { ...session, offering_type: 'private', order_id: 'a' }
    const priv = commercialOf({ orders: [order('a', 'c1')], orderLines: [line('la', 'a', 4, 5_000, 'PHP', { delivery_intent: 'private_session' })] })
    const d = deliveryOf({ ...masters, sessions: [privateSession], participants: [person('p1', 'c1')], orders: [{ id: 'a', customer_id: 'c1' }] })
    expect(figures({ customerId: 'c1' }, priv, d)).toEqual([20_000, 1, 1])
    expect(figures({ venueId: 'v1' }, priv, d)).toEqual([20_000, 1, 1])
  })
})

describe('scheduled trainer hours', () => {
  const masters = { courses: [{ id: 'course-1', code: 'C-1', title: 'Course', duration_minutes: 960 }], trainers: [{ id: 't1', name: 'One', is_active: true }, { id: 't2', name: 'Two', is_active: true }], venues: [{ id: 'v1', name: 'Venue' }] }
  const session = { id: 's1', session_number: 1, order_id: null, order_line_id: null, course_id: 'course-1', trainer_id: 't1', venue_id: 'v1', status: 'open', offering_type: 'public', starts_at: '2026-09-07T01:00:00Z', ends_at: '2026-09-08T09:00:00Z', capacity: 10 }
  const block = (n: number, trainer: string | null, day: string) => ({ id: `b${n}`, session_id: 's1', block_number: n, trainer_id: trainer, venue_id: 'v1', room_id: null, starts_at: `${day}T01:00:00Z`, ends_at: `${day}T09:00:00Z` })
  const hoursOf = (d: DeliveryWorkspace) => Object.fromEntries(buildManagementReport(commercialOf({}), d, base).trainers.map((row) => [row.id, [row.deliveryHours, row.elapsedHours]]))

  it('counts two days of 9:00 to 17:00 as 16 hours, with 32 elapsed', () => {
    expect(hoursOf(deliveryOf({ ...masters, sessions: [session], scheduleBlocks: [block(1, 't1', '2026-09-07'), block(2, 't1', '2026-09-08')] }))).toEqual({ t1: [16, 32] })
  })

  it('gives each block to its own trainer after a trainer change', () => {
    const hours = hoursOf(deliveryOf({ ...masters, sessions: [session], scheduleBlocks: [block(1, 't1', '2026-09-07'), block(2, 't2', '2026-09-08')] }))
    expect(hours.t1[0]).toBe(8)
    expect(hours.t2[0]).toBe(8)
  })

  it('uses the course duration for a multi-day session without blocks, and leaves cancelled sessions out', () => {
    expect(hoursOf(deliveryOf({ ...masters, sessions: [session] }))).toEqual({ t1: [16, 32] })
    expect(hoursOf(deliveryOf({ ...masters, sessions: [{ ...session, status: 'cancelled' }] }))).toEqual({})
  })
})

describe('matching scopes', () => {
  it('leaves the people of a cancelled session out of seat utilization', () => {
    const session = (id: string, status: string) => ({ id, session_number: 1, order_id: null, order_line_id: null, course_id: 'course-1', trainer_id: null, venue_id: 'v1', status, offering_type: 'public', starts_at: '2026-09-07T01:00:00Z', ends_at: '2026-09-07T09:00:00Z', capacity: 4 })
    const person = (id: string, sessionId: string) => ({ id, session_id: sessionId, customer_id: 'c1', status: 'confirmed', attendance_status: 'pending', assessment_status: 'pending', certificate_status: 'not_eligible' })
    const report = buildManagementReport(commercialOf({}), deliveryOf({ sessions: [session('s1', 'open'), session('s2', 'cancelled')], participants: [person('p1', 's1'), person('p2', 's1'), person('p3', 's2')] }), base)
    expect(report.metrics.find((metric) => metric.label === 'Seat utilization')?.value).toBe(0.5)
  })

  it('applies the course filter to quotations through their lines', () => {
    const commercial = commercialOf({
      quotations: [{ id: 'q1', customer_id: 'c1', status: 'sent', created_at: '2026-08-01T02:00:00Z' }, { id: 'q2', customer_id: 'c1', status: 'sent', created_at: '2026-08-01T02:00:00Z' }],
      quotationLines: [{ id: 'ql1', quotation_id: 'q1', course_id: 'course-1' }, { id: 'ql2', quotation_id: 'q2', course_id: 'course-2' }],
    })
    const sent = (courseId: string) => buildManagementReport(commercial, deliveryOf({}), { ...base, courseId }).quotes?.find((item) => item.key === 'sent')?.count
    expect([sent(''), sent('course-1')]).toEqual([2, 1])
  })
})
