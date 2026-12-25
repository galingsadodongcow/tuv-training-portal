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
