import { describe, expect, it } from 'vitest'
import { customerAttention, customerReturnPath, customerTab } from './customer360'

const ID = '11111111-2222-3333-4444-555555555555'

describe('customer page address', () => {
  it('knows its tabs and falls back to the overview', () => {
    expect(customerTab('orders')).toBe('orders')
    expect(customerTab('nope')).toBe('overview')
    expect(customerTab(undefined)).toBe('overview')
  })
  it('returns a save to the same customer and tab only', () => {
    expect(customerReturnPath(ID, 'contacts')).toBe(`/customers/${ID}?tab=contacts`)
    expect(customerReturnPath(ID, undefined)).toBe(`/customers/${ID}`)
    expect(customerReturnPath(ID, '//evil.example')).toBe(`/customers/${ID}`)
    expect(customerReturnPath('../login', 'contacts')).toBe('/customers')
  })
})

describe('what needs attention for a customer', () => {
  const quiet = { sapNumber: '2004518', activeContacts: 1, inquiries: [], quotations: [], orders: [], upcomingSessions: 0, today: '2026-12-26' }
  it('is empty when nothing is open', () => {
    expect(customerAttention(quiet)).toEqual([])
  })
  it('puts a missing SAP number first and marks it urgent once an order exists', () => {
    expect(customerAttention({ ...quiet, sapNumber: null })[0]).toMatchObject({ key: 'sap', urgent: false })
    expect(customerAttention({ ...quiet, sapNumber: null, orders: [{ status: 'completed' }] })[0]).toMatchObject({ key: 'sap', urgent: true, label: 'SAP number missing, with orders on file' })
  })
  it('counts open work and leaves closed work out', () => {
    const items = customerAttention({
      ...quiet,
      inquiries: [{ status: 'new', follow_up_on: '2026-12-01' }, { status: 'qualified', follow_up_on: '2027-01-10' }, { status: 'lost', follow_up_on: '2026-11-01' }],
      quotations: [{ status: 'sent', approval_status: 'approved' }, { status: 'accepted', approval_status: 'approved' }],
      orders: [{ status: 'with_operations' }, { status: 'completed' }, { status: 'cancelled' }],
      upcomingSessions: 2,
    })
    expect(items.map((item) => [item.key, item.count])).toEqual([['overdue', 1], ['leads', 2], ['quotations', 1], ['orders', 1], ['training', 2]])
    expect(items[0].label).toBe('1 overdue follow-up')
    expect(items[4].label).toBe('2 upcoming trainings')
  })
  it('flags a company with no active contact', () => {
    expect(customerAttention({ ...quiet, activeContacts: 0 }).map((item) => item.key)).toEqual(['contact'])
  })
})
