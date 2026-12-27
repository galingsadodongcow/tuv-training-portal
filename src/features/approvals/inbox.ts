import type { BidRequest } from '../bids/types'
import { displayBidNumber } from '../bids/rules'
import type { DeliveryWorkspace } from '../delivery/types'
import { displaySessionNumber } from '../delivery/rules'
import type { SessionPnl } from '../pnl/types'
import type { Inquiry, Quotation } from '../sales/types'
import { displayNumber } from '../sales/rules'

// Everything that waits for one management decision, in one list. The inbox only collects and links:
// each decision is made on the page of the record, under the rules that apply there.

export const APPROVAL_KINDS = {
  discount: 'Discounts and prices',
  bid: 'RFQ and RFP',
  pnl: 'Session PnL',
  certificate: 'Certificates',
  missed_time: 'Missed time',
} as const

export type ApprovalKind = keyof typeof APPROVAL_KINDS

export interface ApprovalItem {
  key: string
  kind: ApprovalKind
  number: string
  title: string
  detail: string
  /** The person who asked, when the record holds one. */
  askedBy: string | null
  /** When the wait began, as far as the record holds it. */
  since: string | null
  /** A date the decision is needed by. */
  neededBy: string | null
  href: string
}

type Delivery = Pick<DeliveryWorkspace, 'sessions' | 'participants' | 'certificateSignoffs' | 'courses' | 'decisionRule'>
type Session = Delivery['sessions'][number]

const MISSED_TIME_DAYS = 60

/** Certificate lists that Operations sent and nobody signed yet, with at least one certificate ready. */
export function certificatesForSignOff(delivery: Pick<Delivery, 'sessions' | 'participants' | 'certificateSignoffs'>): { session: Session; ready: number; requestedAt: string; requestedBy: string }[] {
  return delivery.certificateSignoffs.filter((item) => !item.signed_at).flatMap((item) => {
    const session = delivery.sessions.find((candidate) => candidate.id === item.session_id)
    const ready = delivery.participants.filter((participant) => participant.session_id === item.session_id && participant.certificate_status === 'eligible').length
    return session && ready ? [{ session, ready, requestedAt: item.requested_at, requestedBy: item.requested_by }] : []
  })
}

/** The same test as on the session page: completed, partial attendance, assessment in order, no certificate yet. */
export function missedTimeForDecision(delivery: Delivery, now: Date): { session: Session; names: string[] }[] {
  if (!delivery.decisionRule) return []
  const cutoff = now.getTime() - MISSED_TIME_DAYS * 86_400_000
  // A course under an accreditation requirement takes no management decision.
  const noOverride = new Set(delivery.courses.filter((course) => course.attendance_rule?.overrideAllowed === false).map((course) => course.id))
  return delivery.sessions.flatMap((session) => {
    if (noOverride.has(session.course_id)) return []
    if (session.status !== 'in_progress' && session.status !== 'completed') return []
    // A row left without a decision drops off the list 60 days after the training.
    if (new Date(session.ends_at).getTime() < cutoff) return []
    const names = delivery.participants.filter((participant) => participant.session_id === session.id && participant.status === 'completed'
      && participant.attendance_status === 'partial' && participant.certificate_status === 'not_eligible'
      && (participant.assessment_status === 'passed' || participant.assessment_status === 'not_required')).map((participant) => participant.full_name)
    return names.length ? [{ session, names }] : []
  })
}

const percent = (value: number) => `${Number(value).toLocaleString('en-PH', { maximumFractionDigits: 2 })}%`

function discountReason(quotation: Quotation): string {
  if (quotation.approval_basis === 'complimentary') return `Complimentary training${quotation.complimentary_reason ? `: ${quotation.complimentary_reason}` : ''}`
  if (quotation.approval_basis === 'no_list_price') return 'No approved list price for a line'
  return `${percent(quotation.effective_discount_percent ?? quotation.discount_percent)} below the approved list price`
}

const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b)

export interface ApprovalSources {
  quotations: Quotation[]
  inquiries: Pick<Inquiry, 'id' | 'customer_id' | 'owner_id'>[]
  bids: BidRequest[]
  pnls: SessionPnl[]
  delivery: Delivery
  customerNames: Map<string, string>
  personNames: Map<string, string>
}

/** Oldest wait first. An item without a recorded start of the wait comes after the dated ones. */
export function approvalInbox(sources: ApprovalSources, now: Date): ApprovalItem[] {
  const { delivery } = sources
  const courseTitle = new Map(delivery.courses.map((course) => [course.id, course.title]))
  const sessions = new Map(delivery.sessions.map((session) => [session.id, session]))
  const inquiries = new Map(sources.inquiries.map((inquiry) => [inquiry.id, inquiry]))
  const customer = (id: string | undefined) => (id ? sources.customerNames.get(id) : undefined) ?? 'Customer'
  const person = (id: string | null | undefined) => (id ? sources.personNames.get(id) ?? null : null)
  const course = (session: Session | undefined) => (session ? courseTitle.get(session.course_id) : undefined) ?? 'Course'

  const items: ApprovalItem[] = [
    ...sources.quotations.filter((quotation) => quotation.approval_status === 'pending').map((quotation): ApprovalItem => ({
      key: `discount-${quotation.id}`, kind: 'discount', number: displayNumber('Q', quotation.quotation_number), title: customer(quotation.customer_id),
      detail: discountReason(quotation), askedBy: person(quotation.owner_id), since: quotation.created_at, neededBy: quotation.valid_until, href: `/sales/quotes/${quotation.id}`,
    })),
    ...sources.bids.filter((bid) => bid.status === 'pending_approval').map((bid): ApprovalItem => {
      const inquiry = inquiries.get(bid.inquiry_id)
      return {
        key: `bid-${bid.id}`, kind: 'bid', number: displayBidNumber(bid), title: customer(inquiry?.customer_id),
        detail: bid.response_amount === null ? 'No amount recorded' : `${bid.currency} ${Number(bid.response_amount).toLocaleString('en-PH')}`,
        askedBy: person(inquiry?.owner_id), since: null, neededBy: bid.due_on, href: `/rfq/${bid.id}`,
      }
    }),
    ...sources.pnls.filter((pnl) => pnl.status === 'pending_approval').map((pnl): ApprovalItem => {
      const session = sessions.get(pnl.session_id)
      const costs = [pnl.trainer_cost, pnl.venue_cost, pnl.materials_cost, pnl.other_cost].reduce<number>((sum, value) => sum + Number(value ?? 0), 0)
      const result = Number(pnl.revenue ?? 0) - costs
      return {
        key: `pnl-${pnl.session_id}`, kind: 'pnl', number: session ? displaySessionNumber(session.session_number) : 'Session', title: course(session),
        detail: `Result ${pnl.currency} ${result.toLocaleString('en-PH')}${pnl.revenue_difference_reason ? '. Revenue differs from the order value' : ''}`,
        askedBy: person(pnl.costs_confirmed_by), since: later(pnl.revenue_confirmed_at, pnl.costs_confirmed_at), neededBy: null, href: `/pnl/${pnl.session_id}`,
      }
    }),
    ...certificatesForSignOff(delivery).map((item): ApprovalItem => ({
      key: `certificate-${item.session.id}`, kind: 'certificate', number: displaySessionNumber(item.session.session_number), title: course(item.session),
      detail: `${item.ready} ${item.ready === 1 ? 'certificate' : 'certificates'} to sign`, askedBy: person(item.requestedBy), since: item.requestedAt, neededBy: null,
      href: `/training/sessions/${item.session.id}?tab=attendance`,
    })),
    ...missedTimeForDecision(delivery, now).map((item): ApprovalItem => ({
      key: `missed-${item.session.id}`, kind: 'missed_time', number: displaySessionNumber(item.session.session_number), title: course(item.session),
      detail: item.names.length > 3 ? `${item.names.slice(0, 3).join(', ')} and ${item.names.length - 3} more` : item.names.join(', '),
      askedBy: null, since: item.session.ends_at, neededBy: null, href: `/training/sessions/${item.session.id}?tab=attendance`,
    })),
  ]
  return items.sort((a, b) => (a.since ?? '9999').localeCompare(b.since ?? '9999') || (a.neededBy ?? '9999').localeCompare(b.neededBy ?? '9999') || a.key.localeCompare(b.key))
}

export function approvalCounts(items: ApprovalItem[]): Record<ApprovalKind, number> {
  const counts = Object.fromEntries(Object.keys(APPROVAL_KINDS).map((kind) => [kind, 0])) as Record<ApprovalKind, number>
  for (const item of items) counts[item.kind] += 1
  return counts
}
