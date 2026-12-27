import { describe, expect, it } from 'vitest'
import { filterQueue, operationsQueue, queueCounts } from './operationsQueue'
import type { SalesOrder } from './types'

const order = (number: number, change: Partial<SalesOrder>): SalesOrder => ({
  id: `order-${number}`, order_number: number, quotation_id: null, inquiry_id: 'lead', customer_id: 'customer', contact_id: null,
  sales_owner_id: 'rep', operations_owner_id: null, operations_target_id: null, status: 'pending_operations', requested_start_date: '2027-02-10',
  delivery_notes: null, operations_note: null, handoff_sent_at: '2027-01-04T02:00:00Z', reviewed_at: null, created_at: '2027-01-01T00:00:00Z', ...change,
} as SalesOrder)

const dateKey = (iso: string) => iso.slice(0, 10)
const TODAY = '2027-01-08'

describe('Operations queue', () => {
  const rows = operationsQueue([
    order(1, {}),
    order(2, { operations_target_id: 'ops-a' }),
    order(3, { operations_target_id: 'ops-b', handoff_sent_at: '2027-01-02T02:00:00Z', requested_start_date: '2027-01-05' }),
    order(4, { status: 'returned', operations_note: 'Address missing' }),
    order(5, { status: 'with_operations', operations_owner_id: 'ops-b', operations_target_id: 'ops-a' }),
    order(6, { status: 'draft', handoff_sent_at: null }),
    order(7, { status: 'completed' }),
    order(8, { status: 'returned', handoff_sent_at: null }),
  ], TODAY, dateKey, 'ops-a')

  it('holds what Operations works on, and nothing else', () => {
    expect(rows.map((row) => row.order.order_number).sort()).toEqual([1, 2, 3, 4, 5])
  })

  it('separates the shared queue from handoffs addressed to a person', () => {
    expect(rows.find((row) => row.order.order_number === 1)).toMatchObject({ group: 'unassigned', holderId: null, mine: false })
    expect(rows.find((row) => row.order.order_number === 2)).toMatchObject({ group: 'addressed', holderId: 'ops-a', mine: true })
  })

  it('names the person who accepted, not the person first addressed', () => {
    expect(rows.find((row) => row.order.order_number === 5)).toMatchObject({ group: 'accepted', holderId: 'ops-b', mine: false })
  })

  it('counts the waiting days and puts the oldest handoff first', () => {
    expect(rows[0].order.order_number).toBe(3)
    expect(rows[0].waitingDays).toBe(6)
    expect(rows.find((row) => row.order.order_number === 1)?.waitingDays).toBe(4)
  })

  it('flags a start date that has passed', () => {
    expect(filterQueue(rows, 'overdue').map((row) => row.order.order_number)).toEqual([3])
  })

  it('counts each view', () => {
    expect(queueCounts(rows)).toEqual({ all: 3, unassigned: 1, mine: 1, others: 2, overdue: 1, returned: 1, accepted: 1 })
  })
})
