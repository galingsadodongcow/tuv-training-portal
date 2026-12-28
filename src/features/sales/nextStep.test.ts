import { describe, expect, it } from 'vitest'
import { leadNextStep, orderNextStep, quotationNextStep } from './rules'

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
    expect(quotationNextStep({ status: 'draft', approval_status: 'pending' }, { lineCount: 2, hasOrder: false }).holder).toBe('Manager')
    expect(quotationNextStep({ status: 'draft', approval_status: 'not_required' }, { lineCount: 0, hasOrder: false }).text).toBe('Add at least one course line.')
    expect(quotationNextStep({ status: 'draft', approval_status: 'rejected' }, { lineCount: 1, hasOrder: false }).text).toBe('Raise the net price to within 10% of the list price, then submit again.')
    expect(quotationNextStep({ status: 'draft', approval_status: 'not_required' }, { lineCount: 1, hasOrder: false }).text).toBe('Submit the quotation.')
    expect(quotationNextStep({ status: 'sent', approval_status: 'approved' }, { lineCount: 1, hasOrder: false }).holder).toBe('Customer')
    expect(quotationNextStep({ status: 'accepted', approval_status: 'approved' }, { lineCount: 1, hasOrder: false }).text).toBe('Create the order.')
    expect(quotationNextStep({ status: 'accepted', approval_status: 'approved' }, { lineCount: 1, hasOrder: true }).holder).toBeNull()
    expect(quotationNextStep({ status: 'expired', approval_status: 'not_required' }, { lineCount: 1, hasOrder: false }).text).toBe('Expired. No step is open.')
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
