import { describe, expect, it } from 'vitest'
import { canReassignInquiry, displayNumber, isLeadChannel, isOverdueInquiry, isSapCustomerNumber, isUnassignedLead, quotationTotals, constraintMessage, isStalePrice, totalsByCurrency, needsAnotherSession, sessionsForRebooking } from './rules'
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

describe('faults found with the user manuals', () => {
  it('names the field for a value the database refused', () => {
    expect(constraintMessage('new row for relation "quotation_lines" violates check constraint "quotation_lines_currency_check"')).toBe('Enter a currency code of three letters, for example PHP.')
    expect(constraintMessage('new row for relation "inquiries" violates check constraint "inquiries_next_action_check"')).toContain('next action')
    expect(constraintMessage('new row for relation "x" violates check constraint "x_y_check"')).not.toContain('x_y')
  })

  it('treats a decision as old when the quotation moved on, or when the page names no moment', () => {
    expect(isStalePrice('2026-12-28T01:00:00.123456+00:00', '2026-12-28T01:00:00.123456+00:00')).toBe(false)
    expect(isStalePrice('2026-12-28T01:00:00.123456+00:00', '2026-12-28T01:00:00.123457+00:00')).toBe(true)
    expect(isStalePrice('', '2026-12-28T01:00:00+00:00')).toBe(true)
    expect(isStalePrice('2026-12-28T01:00:00+00:00', null)).toBe(true)
  })

  it('never adds two currencies together', () => {
    expect(totalsByCurrency([
      { unit_price: 52500, participant_count: 1, currency: 'PHP' }, { unit_price: 200, participant_count: 2, currency: 'USD' }, { unit_price: 500, participant_count: 1, currency: 'PHP' },
    ], 10)).toEqual([
      { currency: 'PHP', subtotal: 53000, discount: 5300, total: 47700 }, { currency: 'USD', subtotal: 400, discount: 40, total: 360 },
    ])
  })
})

describe('a line of a cancelled public session', () => {
  const line = { id: 'l1', session_id: 's1', delivery_intent: 'existing_session' }
  const cancelled = [{ id: 's1', status: 'cancelled' }]

  it('needs another session until it holds seats again', () => {
    expect(needsAnotherSession(line, cancelled, [{ order_line_id: 'l1', status: 'released' }])).toBe(true)
    expect(needsAnotherSession(line, cancelled, [{ order_line_id: 'l1', status: 'waitlisted' }])).toBe(false)
    expect(needsAnotherSession(line, [{ id: 's1', status: 'open' }], [])).toBe(false)
  })

  it('leaves a private line to the schedule of Operations', () => {
    expect(needsAnotherSession({ ...line, delivery_intent: 'private_session' }, cancelled, [])).toBe(false)
  })

  it('offers published sessions of the same course that have not started, earliest first', () => {
    const base = { course_id: 'c1', learning_type: 'virtual' as const, offering_type: 'public' as const, publication_status: 'published' as const, status: 'open', starts_at: '2027-03-02T01:00:00Z' }
    const sessions = [
      { ...base, id: 'later', starts_at: '2027-04-02T01:00:00Z' }, { ...base, id: 'first' },
      { ...base, id: 'started', starts_at: '2027-01-02T01:00:00Z' }, { ...base, id: 'draft', publication_status: 'draft' as const },
      { ...base, id: 'cancelled', status: 'cancelled' }, { ...base, id: 'course', course_id: 'c2' }, { ...base, id: 'private', offering_type: 'private' as const },
    ]
    expect(sessionsForRebooking({ course_id: 'c1', learning_type: 'virtual' }, sessions, new Date('2027-02-01T00:00:00Z')).map((item) => item.id)).toEqual(['first', 'later'])
  })
})
