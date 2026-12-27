import { addCalendarDays, sessionDateKey, startOfCalendarWeek } from '../delivery/calendar'
import { ACTIVE_SEAT_STATUSES } from '../delivery/rules'
import { seminarNumber, webshopLink } from '../delivery/sessionView'
import type { DeliverySession, DeliveryWorkspace } from '../delivery/types'
import { DEFAULT_THRESHOLDS, PROMOTION_QUEUE, promotionIndicators, type CapacityStatus, type PromotionIndicators, type PromotionThresholds, type PromotionUrgency } from './priority'
import { isOpenRequest, webshopGaps, isSellable, type WebshopGap } from './rules'
import type { MarketingRequest, MarketingWorkspace } from './types'

export const MARKETING_TABS = [
  { key: 'overview', label: 'Today' },
  { key: 'changes', label: 'Changes' },
  { key: 'changes', label: 'Changes' },
  { key: 'queue', label: 'Action queue' },
  { key: 'webshop', label: 'Webshop' },
  { key: 'products', label: 'Products' },
  { key: 'enrollment', label: 'Enrollment' },
  { key: 'plan', label: 'Plan' },
] as const
export type MarketingTab = (typeof MARKETING_TABS)[number]['key']

export function marketingTab(raw: string | undefined): MarketingTab {
  return MARKETING_TABS.find((item) => item.key === raw)?.key ?? 'overview'
}

/** Facts the webshop needs that the portal does not hold for this session's course. */
export type MissingFact = 'url' | 'seminar' | 'price'

export const MISSING_FACT_LABELS: Record<MissingFact, string> = {
  url: 'No webshop page on record',
  seminar: 'Seminar number not final',
  price: 'No standard price for this type',
}

/**
 * Where a public session stands against its own numbers. These are counts, not targets:
 * below the minimum, at or above it, no seat left, or people waiting.
 */
export type EnrollmentState = 'below_minimum' | 'minimum_reached' | 'full' | 'waitlist'

export const ENROLLMENT_LABELS: Record<EnrollmentState, string> = {
  below_minimum: 'Below minimum',
  minimum_reached: 'Minimum reached',
  full: 'Fully booked',
  waitlist: 'Waitlist',
}

export interface Enrollment {
  confirmed: number
  waitlisted: number
  minimum: number
  capacity: number
  available: number
  /** Confirmed seats as a share of capacity, 0 to 100, rounded down so that it never reads as a limit it has not reached. */
  percent: number
  /** Confirmed seats still missing to reach the minimum. */
  needed: number
  state: EnrollmentState
}

export function enrollment(session: Pick<DeliverySession, 'capacity' | 'minimum_participants'>, seats: { occupied: number; waitlisted: number }): Enrollment {
  const available = Math.max(0, session.capacity - seats.occupied)
  const needed = Math.max(0, session.minimum_participants - seats.occupied)
  const state: EnrollmentState = seats.waitlisted > 0 ? 'waitlist' : available === 0 ? 'full' : needed > 0 ? 'below_minimum' : 'minimum_reached'
  return {
    confirmed: seats.occupied, waitlisted: seats.waitlisted, minimum: session.minimum_participants, capacity: session.capacity, available,
    percent: session.capacity > 0 ? Math.min(100, Math.floor((seats.occupied / session.capacity) * 100)) : 0, needed, state,
  }
}

/** Whole days from one date key to another. Negative when the second is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** Seats per session, counted once for the whole list. */
export function seatCounts(delivery: Pick<DeliveryWorkspace, 'participants' | 'reservations'>): Map<string, { occupied: number; waitlisted: number }> {
  const counts = new Map<string, { occupied: number; waitlisted: number }>()
  const at = (sessionId: string) => {
    let entry = counts.get(sessionId)
    if (!entry) counts.set(sessionId, entry = { occupied: 0, waitlisted: 0 })
    return entry
  }
  for (const item of delivery.reservations) {
    if (item.status === 'released') continue
    const entry = at(item.session_id)
    entry.occupied += item.confirmed_seats
    entry.waitlisted += item.waitlisted_seats
  }
  for (const item of delivery.participants) {
    if (item.order_line_id || !item.session_id) continue
    if (ACTIVE_SEAT_STATUSES.includes(item.status as (typeof ACTIVE_SEAT_STATUSES)[number])) at(item.session_id).occupied += 1
    else if (item.status === 'waitlisted') at(item.session_id).waitlisted += 1
  }
  return counts
}

export interface MarketingRow {
  session: DeliverySession
  dateKey: string
  days: number
  code: string
  title: string
  /** Null when the course code is a placeholder from the calendar load. */
  seminar: string | null
  webshopUrl: string | null
  venue: string
  sellable: boolean
  productLive: boolean
  pimcoreId: string | null
  listingLive: boolean
  doceboId: string | null
  gaps: WebshopGap[]
  missing: MissingFact[]
  enrollment: Enrollment
  /** Promotion urgency, capacity and waitlist as separate indicators, each with its reason. */
  promotion: PromotionIndicators
  /** Open request that a change of this session created. */
  changeRequest: MarketingRequest | null
}

/** One line per public session that sells, or that the webshop still shows by mistake. Soonest first. */
export function marketingRows(delivery: DeliveryWorkspace, marketing: MarketingWorkspace, now: Date, today: string, thresholds: PromotionThresholds = DEFAULT_THRESHOLDS): MarketingRow[] {
  const course = new Map(delivery.courses.map((item) => [item.id, item]))
  const venue = new Map(delivery.venues.map((item) => [item.id, item.name]))
  const product = new Map(marketing.courses.map((item) => [item.course_id, item]))
  const listing = new Map(marketing.sessions.map((item) => [item.session_id, item]))
  const priced = new Set(marketing.prices.map((item) => `${item.course_id}|${item.learning_type}`))
  const change = new Map(marketing.requests.filter((item) => item.session_id && isOpenRequest(item)).map((item) => [item.session_id as string, item]))
  const seats = seatCounts(delivery)
  const rows: MarketingRow[] = []
  for (const session of delivery.sessions) {
    if (session.offering_type !== 'public') continue
    const sellable = isSellable(session, now)
    const gaps = webshopGaps(session, product.get(session.course_id), listing.get(session.id), now)
    if (!sellable && !gaps.length) continue
    const facts = course.get(session.course_id)
    const dateKey = sessionDateKey(session)
    const held = seats.get(session.id) ?? { occupied: 0, waitlisted: 0 }
    const missing: MissingFact[] = []
    if (sellable) {
      if (!webshopLink(facts)) missing.push('url')
      if (!seminarNumber(facts)) missing.push('seminar')
      if (!priced.has(`${session.course_id}|${session.learning_type}`)) missing.push('price')
    }
    rows.push({
      session, dateKey, days: daysBetween(today, dateKey), code: facts?.code ?? '', title: facts?.title ?? 'Unknown course',
      seminar: seminarNumber(facts), webshopUrl: webshopLink(facts), venue: venue.get(session.venue_id) ?? '',
      sellable, productLive: Boolean(product.get(session.course_id)?.is_live), pimcoreId: product.get(session.course_id)?.pimcore_id ?? null,
      listingLive: Boolean(listing.get(session.id)?.is_live), doceboId: listing.get(session.id)?.docebo_id ?? null,
      gaps, missing, enrollment: enrollment(session, held), changeRequest: change.get(session.id) ?? null,
      promotion: promotionIndicators({ confirmed: held.occupied, waitlisted: held.waitlisted, minimum: session.minimum_participants, capacity: session.capacity, days: daysBetween(today, dateKey) }, thresholds),
    })
  }
  return rows.sort((a, b) => a.session.starts_at.localeCompare(b.session.starts_at) || a.session.session_number - b.session.session_number)
}

/** Search over what a person reads in the row. */
export function matchesRow(row: MarketingRow, search: string): boolean {
  const needle = search.trim().toLowerCase()
  if (!needle) return true
  return [`ses-${String(row.session.session_number).padStart(5, '0')}`, row.code, row.title, row.venue, row.doceboId, row.pimcoreId].some((value) => value?.toLowerCase().includes(needle))
}

const WEBSHOP_GAPS: WebshopGap[] = ['listing', 'product', 'dates', 'remove']
const MISSING_FACTS: MissingFact[] = ['url', 'seminar', 'price']

export interface WebshopView { search?: string; month?: string; within?: number; gap?: string }

/**
 * The one rule for the Webshop list. Every figure that opens this list counts with the same rule
 * and the same values, so a figure and its list always agree.
 */
export function matchesWebshopView(row: MarketingRow, view: WebshopView): boolean {
  if (!matchesRow(row, view.search ?? '')) return false
  if (view.month && !row.dateKey.startsWith(view.month)) return false
  if (view.within && !(row.sellable && row.days <= view.within)) return false
  const gap = view.gap ?? ''
  if (!gap) return true
  if (gap === 'any') return row.gaps.length > 0
  if (gap === 'ready') return row.sellable && row.gaps.length === 0
  if (WEBSHOP_GAPS.includes(gap as WebshopGap)) return row.gaps.includes(gap as WebshopGap)
  if (MISSING_FACTS.includes(gap as MissingFact)) return row.missing.includes(gap as MissingFact)
  return true
}

export interface EnrollmentView { search?: string; within?: number; state?: EnrollmentState | ''; urgency?: PromotionUrgency | 'queue' | ''; capacity?: CapacityStatus | ''; waitlist?: boolean }

/** The one rule for the Enrollment list. Sessions on sale only. Fully booked and waitlist are separate states. */
export function matchesEnrollmentView(row: MarketingRow, view: EnrollmentView): boolean {
  if (!row.sellable) return false
  if (!matchesRow(row, view.search ?? '')) return false
  if (view.within && row.days > view.within) return false
  if (view.urgency === 'queue' ? !PROMOTION_QUEUE.includes(row.promotion.urgency) : view.urgency && row.promotion.urgency !== view.urgency) return false
  if (view.capacity && row.promotion.capacity !== view.capacity) return false
  if (view.waitlist && !row.promotion.waitlist) return false
  return !view.state || row.enrollment.state === view.state
}

export const REQUEST_VIEWS = ['open', 'new', 'in_progress', 'overdue', 'done', 'declined', 'cancelled', 'all'] as const
export type RequestView = (typeof REQUEST_VIEWS)[number]

export function matchesRequestView(request: Pick<MarketingRequest, 'status' | 'needed_by'>, view: RequestView, today: string): boolean {
  if (view === 'all') return true
  if (view === 'open') return isOpenRequest(request)
  if (view === 'overdue') return isOpenRequest(request) && request.needed_by < today
  return request.status === view
}

/** Why a request is in the queue and when it is due, in words. */
export function dueText(request: Pick<MarketingRequest, 'status' | 'needed_by'>, today: string): { text: string; urgent: boolean } {
  if (!isOpenRequest(request)) return { text: request.needed_by, urgent: false }
  const days = daysBetween(today, request.needed_by)
  if (days < 0) return { text: `${-days} ${days === -1 ? 'day' : 'days'} overdue`, urgent: true }
  if (days === 0) return { text: 'Due today', urgent: true }
  return { text: days === 1 ? 'Due tomorrow' : `Due in ${days} days`, urgent: false }
}

export interface PlanWeek { start: string; end: string; rows: MarketingRow[]; requests: MarketingRequest[] }

/** Public sessions and open requests by week, Monday to Sunday, from the week of `from`. Empty weeks are kept so the plan has no holes. */
export function planWeeks(rows: MarketingRow[], requests: MarketingRequest[], from: string, weeks: number): PlanWeek[] {
  const first = startOfCalendarWeek(from)
  return Array.from({ length: weeks }, (_, index) => {
    const start = addCalendarDays(first, index * 7)
    const end = addCalendarDays(start, 6)
    return {
      start, end,
      rows: rows.filter((row) => row.dateKey >= start && row.dateKey <= end),
      requests: requests.filter((item) => isOpenRequest(item) && item.needed_by >= start && item.needed_by <= end),
    }
  })
}
