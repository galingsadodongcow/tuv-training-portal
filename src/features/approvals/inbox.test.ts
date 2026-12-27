import { describe, expect, it } from 'vitest'
import { approvalCounts, approvalInbox, missedTimeForDecision, type ApprovalSources } from './inbox'

const now = new Date('2026-12-27T04:00:00Z')
const session = (id: string, changes = {}) => ({ id, session_number: 7, course_id: 'c1', status: 'completed', starts_at: '2026-12-20T01:00:00Z', ends_at: '2026-12-20T09:00:00Z', ...changes })
const participant = (changes = {}) => ({ id: 'p1', session_id: 's1', full_name: 'Ana', status: 'completed', attendance_status: 'attended', assessment_status: 'passed', certificate_status: 'eligible', ...changes })

function sources(changes: Record<string, unknown> = {}): ApprovalSources {
  return {
    quotations: [], inquiries: [{ id: 'i1', customer_id: 'k1', owner_id: 'u1' }], bids: [], pnls: [],
    delivery: { sessions: [session('s1')], participants: [], certificateSignoffs: [], courses: [{ id: 'c1', title: 'Course One' }], decisionRule: true },
    customerNames: new Map([['k1', 'Harbor']]), personNames: new Map([['u1', 'Rep']]), ...changes,
  } as unknown as ApprovalSources
}
const delivery = (changes: Record<string, unknown>) => ({ ...sources().delivery, ...changes }) as ApprovalSources['delivery']

describe('approval inbox', () => {
  it('collects the five kinds, oldest wait first, undated last', () => {
    const items = approvalInbox(sources({
      quotations: [
        { id: 'q1', quotation_number: 3, customer_id: 'k1', owner_id: 'u1', approval_status: 'pending', discount_percent: 0, effective_discount_percent: 12.5, approval_basis: 'discount_above_limit', created_at: '2026-12-26T01:00:00Z', valid_until: '2027-01-10' },
        { id: 'q2', quotation_number: 4, customer_id: 'k1', owner_id: 'u1', approval_status: 'approved', discount_percent: 20, created_at: '2026-12-01T01:00:00Z', valid_until: null },
      ],
      bids: [
        { id: 'b1', kind: 'rfp', request_number: 2, inquiry_id: 'i1', status: 'pending_approval', response_amount: 1000, currency: 'PHP', due_on: '2026-12-30' },
        { id: 'b2', kind: 'rfq', request_number: 3, inquiry_id: 'i1', status: 'drafting', response_amount: null, currency: 'PHP', due_on: '2026-12-30' },
      ],
      pnls: [
        { session_id: 's1', currency: 'PHP', status: 'pending_approval', revenue: 5000, trainer_cost: 1000, venue_cost: 500, materials_cost: null, other_cost: 0, revenue_confirmed_at: '2026-12-21T01:00:00Z', costs_confirmed_at: '2026-12-22T01:00:00Z', costs_confirmed_by: 'u1' },
        { session_id: 's2', currency: 'PHP', status: 'signed', revenue: 1 },
      ],
      delivery: delivery({
        participants: [participant(), participant({ id: 'p2', full_name: 'Ben', attendance_status: 'partial', certificate_status: 'not_eligible' })],
        certificateSignoffs: [{ session_id: 's1', requested_at: '2026-12-23T01:00:00Z', requested_by: 'u1', signed_at: null, signed_by: null }],
      }),
    }), now)
    expect(items.map((item) => item.kind)).toEqual(['missed_time', 'pnl', 'certificate', 'discount', 'bid'])
    expect(items.map((item) => item.detail)).toEqual(['Ben', 'Result PHP 3,500', '1 certificate to sign', '12.5% below the approved list price', 'PHP 1,000'])
    expect(items.at(-1)).toMatchObject({ number: 'RFP-00002', title: 'Harbor', askedBy: 'Rep', href: '/rfq/b1' })
    expect(approvalCounts(items)).toEqual({ discount: 1, bid: 1, pnl: 1, certificate: 1, missed_time: 1 })
  })

  it('leaves out a certificate list that is signed or holds no ready certificate', () => {
    const signoff = { session_id: 's1', requested_at: '2026-12-23T01:00:00Z', requested_by: 'u1', signed_at: null, signed_by: null }
    expect(approvalInbox(sources({ delivery: delivery({ certificateSignoffs: [signoff] }) }), now)).toEqual([])
    expect(approvalInbox(sources({ delivery: delivery({ participants: [participant()], certificateSignoffs: [{ ...signoff, signed_at: '2026-12-24T01:00:00Z' }] }) }), now)).toEqual([])
  })

  it('asks for no decision on missed time under an accreditation rule, after 60 days, or before the rule exists', () => {
    const partial = participant({ attendance_status: 'partial', certificate_status: 'not_eligible' })
    expect(missedTimeForDecision(delivery({ participants: [partial] }), now)).toHaveLength(1)
    expect(missedTimeForDecision(delivery({ participants: [partial], decisionRule: false }), now)).toEqual([])
    expect(missedTimeForDecision(delivery({ participants: [partial], courses: [{ id: 'c1', title: 'C', attendance_rule: { overrideAllowed: false } }] }), now)).toEqual([])
    expect(missedTimeForDecision(delivery({ participants: [partial], sessions: [session('s1', { ends_at: '2026-10-01T09:00:00Z' })] }), now)).toEqual([])
  })

  it('names complimentary training and a missing list price as the reason', () => {
    const quotation = { id: 'q', quotation_number: 1, customer_id: 'k1', owner_id: 'u1', approval_status: 'pending', discount_percent: 0, created_at: '2026-12-26T01:00:00Z', valid_until: null }
    const detail = (changes: object) => approvalInbox(sources({ quotations: [{ ...quotation, ...changes }] }), now)[0].detail
    expect(detail({ approval_basis: 'complimentary', complimentary_reason: 'Partner seat' })).toBe('Complimentary training: Partner seat')
    expect(detail({ approval_basis: 'no_list_price' })).toBe('No approved list price for a line')
  })
})
