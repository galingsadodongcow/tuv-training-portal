import { describe, expect, it } from 'vitest'
import { displayBidNumber, dueLabel, isDocumentUrl, isOpenBid, isPastDue, salesNextStep, winRate } from './rules'

describe('RFQ and RFP rules', () => {
  it('numbers a request by its kind', () => {
    expect(displayBidNumber({ kind: 'rfp', request_number: 12 })).toBe('RFP-00012')
  })

  it('flags due dates only while the response is still with us', () => {
    const today = '2026-12-31'
    expect(dueLabel({ status: 'drafting', due_on: '2026-12-30' }, today)).toEqual({ text: '1 day overdue', urgent: true })
    expect(dueLabel({ status: 'received', due_on: '2026-12-31' }, today)).toEqual({ text: 'Due today', urgent: true })
    expect(dueLabel({ status: 'approved', due_on: '2027-01-03' }, today)).toEqual({ text: '3 days left', urgent: true })
    expect(dueLabel({ status: 'drafting', due_on: '2027-01-10' }, today)).toEqual({ text: '10 days left', urgent: false })
    expect(dueLabel({ status: 'submitted', due_on: '2026-12-01' }, today)).toBeNull()
  })

  it('gives Sales a next step only when Sales holds the request', () => {
    expect(salesNextStep({ status: 'drafting', return_reason: 'Lower the price' })).toBe('Correct the response')
    expect(salesNextStep({ status: 'pending_approval', return_reason: null })).toBeNull()
    expect(salesNextStep({ status: 'submitted', return_reason: null })).toBeNull()
  })

  it('counts only won and lost submissions in the win rate', () => {
    expect(winRate([{ status: 'submitted' }, { status: 'no_bid' }])).toBeNull()
    expect(winRate([{ status: 'won' }, { status: 'lost' }, { status: 'lost' }, { status: 'won' }, { status: 'no_bid' }])).toBe(0.5)
    expect(isOpenBid({ status: 'no_bid' })).toBe(false)
  })

  it('accepts only https document links', () => {
    expect(isDocumentUrl('https://files.example.com/bid.pdf')).toBe(true)
    expect(isDocumentUrl('javascript:alert(1)')).toBe(false)
    expect(isDocumentUrl('http://files.example.com')).toBe(false)
  })

  it('warns about a due date in the past, not about today', () => {
    expect(isPastDue('2026-12-30', '2026-12-31')).toBe(true)
    expect(isPastDue('2026-12-31', '2026-12-31')).toBe(false)
    expect(isPastDue('', '2026-12-31')).toBe(false)
  })
})
