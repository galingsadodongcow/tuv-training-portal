import type { BidRequest, BidStatus } from './types'

export const BID_STATUS_LABELS: Record<BidStatus, string> = {
  received: 'Received',
  drafting: 'Drafting',
  pending_approval: 'For approval',
  approved: 'Approved',
  submitted: 'Submitted',
  won: 'Won',
  lost: 'Lost',
  no_bid: 'No bid',
}

export function displayBidNumber(bid: Pick<BidRequest, 'kind' | 'request_number'>): string {
  return `${bid.kind.toUpperCase()}-${String(bid.request_number).padStart(5, '0')}`
}

export function isOpenBid(bid: Pick<BidRequest, 'status'>): boolean {
  return !['won', 'lost', 'no_bid'].includes(bid.status)
}

// The response has not reached the customer yet, so the due date still matters.
export function isAwaitingSubmission(bid: Pick<BidRequest, 'status'>): boolean {
  return ['received', 'drafting', 'pending_approval', 'approved'].includes(bid.status)
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** A due date before today. The portal warns and saves. */
export function isPastDue(dueOn: string, today: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dueOn) && dueOn < today
}

export const PAST_DUE_WARNING = 'This due date is in the past. Check the date with the customer.'

export function dueLabel(bid: Pick<BidRequest, 'status' | 'due_on'>, today: string): { text: string; urgent: boolean } | null {
  if (!isAwaitingSubmission(bid)) return null
  const days = daysBetween(today, bid.due_on)
  if (days < 0) return { text: `${-days} ${days === -1 ? 'day' : 'days'} overdue`, urgent: true }
  if (days === 0) return { text: 'Due today', urgent: true }
  return { text: `${days} ${days === 1 ? 'day' : 'days'} left`, urgent: days <= 3 }
}

export function salesNextStep(bid: Pick<BidRequest, 'status' | 'return_reason'>): string | null {
  if (bid.status === 'received') return 'Prepare the response'
  if (bid.status === 'drafting') return bid.return_reason ? 'Correct the response' : 'Finish the response and request approval'
  if (bid.status === 'approved') return 'Submit to the customer'
  return null
}

// Share of decided submissions the team won. Declined requests are not counted.
export function winRate(bids: Pick<BidRequest, 'status'>[]): number | null {
  const won = bids.filter((bid) => bid.status === 'won').length
  const decided = won + bids.filter((bid) => bid.status === 'lost').length
  return decided ? won / decided : null
}

export function isDocumentUrl(value: string): boolean {
  return /^https:\/\/\S+$/.test(value) && value.length <= 1000
}

/** The one next step of a request and who holds it. Shown at the top of the request page. */
export function bidNextStep(bid: Pick<BidRequest, 'status' | 'return_reason' | 'response_amount'>): { text: string; holder: 'Sales' | 'Manager' | 'Customer' | null } {
  if (bid.status === 'received') return { text: 'Prepare the response.', holder: 'Sales' }
  if (bid.status === 'drafting') {
    if (bid.return_reason) return { text: 'Correct the response, then request approval again.', holder: 'Sales' }
    return { text: bid.response_amount === null ? 'Save a response amount, then request approval.' : 'Request approval.', holder: 'Sales' }
  }
  if (bid.status === 'pending_approval') return { text: 'Approve or return the response.', holder: 'Manager' }
  if (bid.status === 'approved') return { text: 'Submit the response to the customer.', holder: 'Sales' }
  if (bid.status === 'submitted') return { text: 'Wait for the customer, then record won or lost.', holder: 'Customer' }
  if (bid.status === 'won') return { text: 'Won. Create the quotation from the lead.', holder: 'Sales' }
  return { text: `${bid.status === 'lost' ? 'Lost' : 'Declined'}. No step is open.`, holder: null }
}
