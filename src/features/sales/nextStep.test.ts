import { describe, expect, it } from 'vitest'
import { leadNextStep, lostItsSession, orderNextStep, quotationNextStep, shownQuotationStatus } from './rules'

describe('next step of a sales record', () => {
  it('walks a lead from owner to quotation', () => {
    const facts = { isOrder: false, hasQuotation: false }
    expect(leadNextStep({ status: 'new', owner_id: null }, facts).text).toBe('Give this lead a Sales owner.')
    expect(leadNextStep({ status: 'new', owner_id: 'a' }, facts).text).toBe('Qualify the lead.')
    expect(leadNextStep({ status: 'new', owner_id: 'a' }, { ...facts, isOrder: true }).text).toBe('Create the quotation.')
    expect(leadNextStep({ status: 'new', owner_id: 'a' }, { ...facts, isRegistration: true }).text).toBe('Create the quotation.')
    expect(leadNextStep({ status: 'qualified', owner_id: 'a' }, facts).text).toBe('Create the quotation.')
    expect(leadNextStep({ status: 'quoted', owner_id: 'a' }, { ...facts, hasQuotation: true }).text).toBe('Work on the quotation.')
    expect(leadNextStep({ status: 'lost', owner_id: null }, facts).holder).toBeNull()
  })

  it('names the Manager while a discount waits', () => {
    expect(quotationNextStep({ status: 'draft', approval_status: 'pending', valid_until: '2027-01-10' }, { lineCount: 2, hasOrder: false, today: '2027-01-10' }).holder).toBe('Manager')
    expect(quotationNextStep({ status: 'draft', approval_status: 'not_required', valid_until: '2027-01-10' }, { lineCount: 0, hasOrder: false, today: '2027-01-10' }).text).toBe('Add at least one course line.')
    expect(quotationNextStep({ status: 'draft', approval_status: 'rejected', valid_until: '2027-01-10' }, { lineCount: 1, hasOrder: false, today: '2027-01-10' }).text).toBe('Raise the net price to within 10% of the list price, then submit again.')
    expect(quotationNextStep({ status: 'draft', approval_status: 'not_required', valid_until: '2027-01-10' }, { lineCount: 1, hasOrder: false, today: '2027-01-10' }).text).toBe('Submit the quotation.')
    expect(quotationNextStep({ status: 'sent', approval_status: 'approved', valid_until: '2027-01-10' }, { lineCount: 1, hasOrder: false, today: '2027-01-10' }).holder).toBe('Customer')
    expect(quotationNextStep({ status: 'accepted', approval_status: 'approved', valid_until: '2027-01-10' }, { lineCount: 1, hasOrder: false, today: '2027-01-10' }).text).toBe('Create the order.')
    expect(quotationNextStep({ status: 'accepted', approval_status: 'approved', valid_until: '2027-01-10' }, { lineCount: 1, hasOrder: true, today: '2027-01-10' }).holder).toBeNull()
    expect(quotationNextStep({ status: 'expired', approval_status: 'not_required', valid_until: '2027-01-10' }, { lineCount: 1, hasOrder: false, today: '2027-01-10' }).text).toBe('Expired. No step is open.')
  })

  it('reads a sent quotation as expired from the day after its validity date', () => {
    const sent = { status: 'sent' as const, valid_until: '2027-01-10', approval_status: 'not_required' as const }
    expect(shownQuotationStatus(sent, '2027-01-10')).toBe('sent')
    expect(shownQuotationStatus(sent, '2027-01-11')).toBe('expired')
    expect(shownQuotationStatus({ ...sent, valid_until: null }, '2027-01-11')).toBe('sent')
    expect(shownQuotationStatus({ ...sent, status: 'accepted' }, '2027-01-11')).toBe('accepted')
    expect(quotationNextStep(sent, { lineCount: 1, hasOrder: false, today: '2027-01-11' }).holder).toBe('Sales')
  })

  it('knows an order line that lost its session, until the line holds a seat again', () => {
    const lines = [{ id: 'l1', session_id: 's1' }, { id: 'l2', session_id: null }]
    expect(lostItsSession(lines, [{ id: 's1', status: 'open' }], [])).toBe(false)
    expect(lostItsSession(lines, [{ id: 's1', status: 'cancelled' }], [{ order_line_id: 'l1', status: 'released' }])).toBe(true)
    expect(lostItsSession(lines, [{ id: 's1', status: 'cancelled' }], [{ order_line_id: 'l1', status: 'confirmed' }])).toBe(false)
  })

  it('shows who holds an order', () => {
    expect(orderNextStep({ status: 'draft' }).holder).toBe('Sales')
    expect(orderNextStep({ status: 'returned' }).holder).toBe('Sales')
    expect(orderNextStep({ status: 'pending_operations' }).holder).toBe('Operations')
    expect(orderNextStep({ status: 'with_operations' }).text).toBe('Start fulfillment.')
    expect(orderNextStep({ status: 'fulfillment' }).holder).toBe('Operations')
    expect(orderNextStep({ status: 'cancelled' }).text).toBe('Cancelled. No step is open.')
  })
})
