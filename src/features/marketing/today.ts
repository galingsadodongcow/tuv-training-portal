import { displaySessionNumber } from '../delivery/rules'
import type { VerificationState } from './reconcile'
import { displayRequestNumber } from './rules'
import { daysBetween, dueText, type MarketingRow } from './workspace'

/** What a line on the Today list is about. The order here is the order of the filter above the list. */
export const FOCUS = ['requests', 'webshop', 'enrollment', 'verification'] as const
export type Focus = (typeof FOCUS)[number]
export const FOCUS_LABELS: Record<Focus, string> = { requests: 'requests', webshop: 'webshop changes', enrollment: 'enrollment risks', verification: 'listings to check' }
export const FOCUS_ONE: Record<Focus, string> = { requests: 'request', webshop: 'webshop change', enrollment: 'enrollment risk', verification: 'listing to check' }

/** Days ahead that count as "now" for a missing listing, and for a request that is not due yet. */
export const TODAY_RULES = { listingWithin: 30, requestWithin: 7 }

export interface TodayRequest { id: string; status?: string; request_number: number; title: string; needed_by: string; priority?: string; session_id: string | null; assigned_to?: string | null }

export interface TodayItem {
  key: string
  focus: Focus
  /** Lower comes first. */
  rank: number
  urgent: boolean
  todo: string
  record: string
  title: string
  why: string
  when: string
  dateKey: string
  href: string
  action: string
}

const inDays = (days: number) => days <= 0 ? 'Starts today' : days === 1 ? 'Starts tomorrow' : `Starts in ${days} days`

/**
 * Everything Marketing has to act on now, one line per record and kind of work, most urgent first.
 * 1 take off sale, 2 wrong date on the webshop, 3 overdue request, 4 go or no-go review, 5 request due today,
 * 6 critical enrollment, 7 missing listing of a session that starts soon, 8 open difference or late check,
 * 9 priority promotion, 10 request due this week. The promotion days follow the Marketing settings.
 */
export function todayItems({ rows, requests, checks, today, ops }: { rows: MarketingRow[]; requests: TodayRequest[]; checks: Map<string, { state: VerificationState; why: string }>; today: string; ops: boolean }): TodayItem[] {
  const items: TodayItem[] = []
  const covered = new Set<string>()
  for (const row of rows) {
    const record = displaySessionNumber(row.session.session_number)
    const base = { record, title: row.title, dateKey: row.dateKey, when: row.sellable ? inDays(row.days) : 'Not on sale' }
    const change = row.gaps.includes('remove') ? 'remove' : row.gaps.includes('dates') ? 'dates' : null
    if (change) {
      // The request that the change created is the same work, so it gets no second line.
      if (row.changeRequest) covered.add(row.changeRequest.id)
      items.push({ ...base, key: `${row.session.id}-webshop`, focus: 'webshop', rank: change === 'remove' ? 1 : 2, urgent: true,
        todo: change === 'remove' ? 'Take off the webshop' : 'Copy the new date', why: row.changeRequest?.details ?? (change === 'remove' ? 'The record says live, and the session is no longer on sale.' : 'The calendar date changed after the listing was recorded.'),
        href: `/marketing?tab=webshop&q=${record}`, action: 'Open the listing' })
    } else if (row.gaps.includes('listing') && row.days <= TODAY_RULES.listingWithin) {
      items.push({ ...base, key: `${row.session.id}-webshop`, focus: 'webshop', rank: 7, urgent: false, todo: 'List on Docebo', why: 'On sale in the calendar, and no live listing is on record.', href: `/marketing?tab=webshop&q=${record}`, action: 'Open the listing' })
    }
    const urgency = row.promotion.urgency
    if (row.sellable && (urgency === 'go_no_go_review' || urgency === 'critical_enrollment' || urgency === 'priority_promotion')) {
      items.push({ ...base, key: `${row.session.id}-seats`, focus: 'enrollment', rank: urgency === 'go_no_go_review' ? 4 : urgency === 'critical_enrollment' ? 6 : 9, urgent: urgency !== 'priority_promotion',
        todo: urgency === 'go_no_go_review' ? 'Fill seats before the go decision' : urgency === 'critical_enrollment' ? 'Fill seats now' : 'Promote', why: row.promotion.why.urgency, href: `/marketing?tab=enrollment&q=${record}`, action: 'Open enrollment' })
    }
    const check = checks.get(row.session.id)
    if (check && !change && (check.state === 'publication_discrepancy' || check.state === 'verification_overdue')) {
      items.push({ ...base, key: `${row.session.id}-check`, focus: 'verification', rank: 8, urgent: check.state === 'publication_discrepancy', todo: check.state === 'publication_discrepancy' ? 'Correct the listing' : 'Check the listing again', why: check.why, href: `/marketing/verification?q=${record}`, action: 'Open verification' })
    }
  }
  for (const request of requests) {
    if (covered.has(request.id)) continue
    const days = daysBetween(today, request.needed_by)
    if (days > TODAY_RULES.requestWithin) continue
    const record = displayRequestNumber(request.request_number)
    const due = dueText({ status: 'new', needed_by: request.needed_by }, today)
    items.push({ key: request.id, focus: 'requests', rank: days < 0 ? 3 : days === 0 ? 5 : 10, urgent: due.urgent, todo: request.status === 'awaiting_info' ? 'Follow up on the missing information' : request.session_id ? 'Update the webshop' : 'Answer the request', record, title: request.title, dateKey: request.needed_by, when: due.text,
      why: request.status === 'awaiting_info' ? 'The request waits for an answer from the person who asked.' : ops && !request.assigned_to ? 'Nobody owns this request yet.' : request.session_id ? 'A session changed in the calendar.' : 'A colleague waits for the answer.', href: ops ? `/marketing/requests/${request.id}` : `/marketing?tab=queue&q=${record}`, action: 'Open request' })
  }
  return items.sort((a, b) => a.rank - b.rank || a.dateKey.localeCompare(b.dateKey) || a.record.localeCompare(b.record))
}

export interface MarketingChange {
  occurred_at: string
  change: string
  session_id: string | null
  request_id: string | null
  record_number: number
  title: string
  starts_at: string | null
  was_at: string | null
  amount: number | null
  note: string | null
  actor_name: string | null
}

export const CHANGE_LABELS: Record<string, string> = {
  moved: 'Rescheduled', cancelled: 'Cancelled', published: 'New on sale', unpublished: 'Taken back to draft', closed: 'Sales closed', no_go: 'No-go decided', go: 'Go decided',
  venue_seats: 'Venue or seats changed', enrollment: 'Enrollment', request: 'New request',
}
const CHANGE_ORDER = ['cancelled', 'no_go', 'unpublished', 'moved', 'published', 'venue_seats', 'closed', 'request', 'enrollment', 'go']
export const changeCounts = (changes: MarketingChange[]) => CHANGE_ORDER.map((key) => ({ key, count: changes.filter((item) => item.change === key).length })).filter((item) => item.count > 0)
