import { describe, expect, it } from 'vitest'
import { canReassignInquiry, displayNumber, isLeadChannel, isOverdueInquiry, isSapCustomerNumber, isUnassignedLead, quotationTotals } from './rules'
import type { Inquiry, QuotationLine } from './types'

describe('sales workflow rules', () => {
  it('calculates a quotation discount from immutable line snapshots', () => {
    const lines = [
      { unit_price: 1000, participant_count: 10 },
      { unit_price: 500, participant_count: 4 },
    ] as QuotationLine[]
    expect(quotationTotals(lines, 10)).toEqual({ subtotal: 12000, discount: 1200, total: 10800 })
  })

  it('keeps only unresolved past follow-ups in My Work', () => {
    const inquiry = { follow_up_on: '2026-08-20', status: 'qualified' } as Inquiry
    expect(isOverdueInquiry(inquiry, '2026-08-22')).toBe(true)
    expect(isOverdueInquiry({ ...inquiry, status: 'won' }, '2026-08-22')).toBe(false)
  })

  it('accepts only the four known lead channels', () => {
    expect(isLeadChannel('webshop')).toBe(true)
    expect(isLeadChannel('fax')).toBe(false)
    expect(isLeadChannel('toString')).toBe(false)
  })

  it('accepts SAP customer numbers of 5 to 10 digits', () => {
    expect(isSapCustomerNumber('2004517')).toBe(true)
    expect(isSapCustomerNumber('1234')).toBe(false)
    expect(isSapCustomerNumber('12345678901')).toBe(false)
    expect(isSapCustomerNumber('20A4517')).toBe(false)
  })

  it('separates unassigned leads and locks ownership once lost', () => {
    const lead = { status: 'new', owner_id: null } as Inquiry
    expect(isUnassignedLead(lead)).toBe(true)
    expect(isUnassignedLead({ ...lead, owner_id: 'sales-1' })).toBe(false)
    expect(canReassignInquiry({ ...lead, status: 'qualified' })).toBe(true)
    expect(canReassignInquiry({ ...lead, status: 'quoted' })).toBe(true)
    expect(canReassignInquiry({ ...lead, status: 'lost' })).toBe(false)
  })

  it('formats stable human-readable workflow references', () => {
    expect(displayNumber('ORD', 42)).toBe('ORD-00042')
  })
})
