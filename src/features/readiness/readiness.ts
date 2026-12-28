import { readListState, sortRows } from '../../lib/listState'
import { sessionDateKey } from '../delivery/calendar'
import { displaySessionNumber, roomLimit } from '../delivery/rules'
import type { DeliverySession, DeliveryWorkspace } from '../delivery/types'
import { DEFAULT_THRESHOLDS, promotionIndicators, URGENCY_LABELS, type PromotionThresholds } from '../marketing/priority'
import type { MarketingWorkspace } from '../marketing/types'
import { daysBetween, seatCounts } from '../marketing/workspace'

// Training readiness: one line per upcoming session, with a class and the reasons for it. Nothing is stored. Every
// class is worked out from the same records the Training calendar, Marketing and Data Quality read, so a corrected
// record changes the class on the next visit.

export const READINESS_CLASSES = ['blocked', 'critical', 'at_risk', 'attention', 'awaiting', 'ready', 'not_applicable'] as const
export type ReadinessClass = (typeof READINESS_CLASSES)[number]
export const READINESS_LABELS: Record<ReadinessClass, string> = {
  blocked: 'Blocked',
  critical: 'Critical',
  at_risk: 'At risk',
  attention: 'Requires attention',
  awaiting: 'Awaiting confirmation',
  ready: 'Ready',
  not_applicable: 'Not applicable',
}
/** Worst first. The class of a session is the worst class among its checks. */
const RANK: Record<ReadinessClass, number> = { blocked: 0, critical: 1, at_risk: 2, attention: 3, awaiting: 4, ready: 5, not_applicable: 6 }

export const READINESS_WINDOWS = [7, 14, 30, 60, 90] as const

export type ReadinessArea = 'trainer' | 'venue' | 'enrollment' | 'decision' | 'publication' | 'setup'
export const AREA_LABELS: Record<ReadinessArea, string> = { trainer: 'Trainer', venue: 'Venue', enrollment: 'Enrollment', decision: 'Go or no-go', publication: 'Webshop', setup: 'Course setup' }

export interface ReadinessReason {
  area: ReadinessArea
  level: Exclude<ReadinessClass, 'ready' | 'not_applicable'>
  text: string
  /** Who acts. */
  owner: 'Operations' | 'Marketing' | 'Sales'
}

export interface ReadinessRow {
  session: DeliverySession
  number: string
  dateKey: string
  days: number
  code: string
  title: string
  trainer: string | null
  venue: string
  confirmed: number
  minimum: number
  capacity: number
  cls: ReadinessClass
  reasons: ReadinessReason[]
  /** One line for the class: the worst reason, or why the session is ready or left out. */
  summary: string
}

/** The class a gap gets by the days left. The bands are the ones approved for promotion urgency. */
function byDays(days: number, thresholds: PromotionThresholds): ReadinessReason['level'] {
  if (days <= thresholds.reviewTo) return 'blocked'
  if (days <= thresholds.criticalTo) return 'critical'
  if (days <= thresholds.priorityTo) return 'at_risk'
  return 'attention'
}

const when = (days: number) => (days === 0 ? 'Starts today' : days === 1 ? 'Starts tomorrow' : `Starts in ${days} days`)

/** Which of the webshop sources gave an answer. A source that failed to load is left out of the checks, never read as empty. */
export interface WebshopKnown { listings: boolean; prices: boolean }
export type WebshopFacts = Pick<MarketingWorkspace, 'courses' | 'sessions' | 'prices'>

export function readinessRows(delivery: DeliveryWorkspace, marketing: WebshopFacts, today: string, thresholds: PromotionThresholds = DEFAULT_THRESHOLDS, known: WebshopKnown = { listings: true, prices: true }): ReadinessRow[] {
  const course = new Map(delivery.courses.map((item) => [item.id, item]))
  const trainer = new Map(delivery.trainers.map((item) => [item.id, item.name]))
  const venue = new Map(delivery.venues.map((item) => [item.id, item]))
  const room = new Map(delivery.rooms.map((item) => [item.id, item]))
  const listing = new Map(marketing.sessions.map((item) => [item.session_id, item]))
  const product = new Map(marketing.courses.map((item) => [item.course_id, item]))
  const priced = new Set(marketing.prices.map((item) => `${item.course_id}|${item.learning_type}`))
  const blocks = Map.groupBy(delivery.scheduleBlocks, (item) => item.session_id)
  const seats = seatCounts(delivery)
  const qualifiedOn = (trainerId: string, courseId: string, dateKey: string) =>
    delivery.trainerCourses.some((item) => item.is_active && item.trainer_id === trainerId && item.course_id === courseId && (!item.qualified_until || item.qualified_until >= dateKey))

  // The times at which a trainer teaches, to find one trainer in two sessions at the same time.
  const open = delivery.sessions.filter((item) => item.status === 'scheduled' || item.status === 'open' || item.status === 'in_progress')
  const daysOf = (session: DeliverySession) => {
    const own = blocks.get(session.id)
    return own?.length
      ? own.map((block) => ({ trainer_id: block.trainer_id ?? session.trainer_id, dateKey: sessionDateKey(block), from: Date.parse(block.starts_at), to: Date.parse(block.ends_at) }))
      : [{ trainer_id: session.trainer_id, dateKey: sessionDateKey(session), from: Date.parse(session.starts_at), to: Date.parse(session.ends_at) }]
  }
  const teaching = new Map<string, { session: string; from: number; to: number }[]>()
  for (const session of open) {
    for (const day of daysOf(session)) {
      if (!day.trainer_id) continue
      const key = `${day.trainer_id}|${day.dateKey}`
      if (!teaching.has(key)) teaching.set(key, [])
      teaching.get(key)?.push({ session: session.id, from: day.from, to: day.to })
    }
  }

  const rows: ReadinessRow[] = []
  for (const session of delivery.sessions) {
    const dateKey = sessionDateKey(session)
    const days = daysBetween(today, dateKey)
    if (days < 0 || session.status === 'completed' || session.status === 'in_progress') continue
    const facts = course.get(session.course_id)
    const held = seats.get(session.id) ?? { occupied: 0, waitlisted: 0 }
    const place = venue.get(session.venue_id)
    const base = {
      session, number: displaySessionNumber(session.session_number), dateKey, days, code: facts?.code ?? '', title: facts?.title ?? 'Course unavailable',
      trainer: session.trainer_id ? trainer.get(session.trainer_id) ?? null : null, venue: place?.name ?? '', confirmed: held.occupied, minimum: session.minimum_participants, capacity: session.capacity,
    }
    if (session.status === 'cancelled') {
      rows.push({ ...base, cls: 'not_applicable', reasons: [], summary: 'The session is cancelled.' })
      continue
    }
    const reasons: ReadinessReason[] = []
    const add = (area: ReadinessArea, level: ReadinessReason['level'], text: string, owner: ReadinessReason['owner'] = 'Operations') => reasons.push({ area, level, text, owner })

    // Trainer.
    const teachingDays = daysOf(session)
    if (!session.trainer_id && teachingDays.every((day) => !day.trainer_id)) {
      add('trainer', byDays(days, thresholds), `No trainer assigned. ${when(days)}.`)
    } else {
      if (session.trainer_id && !trainer.has(session.trainer_id)) add('trainer', byDays(days, thresholds), 'The assigned trainer is no longer active.')
      const unqualified = [...new Set(teachingDays.filter((day) => day.trainer_id && trainer.has(day.trainer_id) && !qualifiedOn(day.trainer_id, session.course_id, day.dateKey)).map((day) => trainer.get(day.trainer_id as string) as string))]
      if (unqualified.length) add('trainer', days <= thresholds.criticalTo ? 'critical' : 'at_risk', `${unqualified.join(', ')}: no valid qualification for this course on the training day.`)
      if (teachingDays.some((day) => !day.trainer_id)) add('trainer', byDays(days, thresholds), 'A training day has no trainer.')
      const clash = teachingDays.filter((day) => day.trainer_id && teaching.get(`${day.trainer_id}|${day.dateKey}`)?.some((other) => other.session !== session.id && other.from < day.to && day.from < other.to))
      if (clash.length) add('trainer', days <= thresholds.criticalTo ? 'critical' : 'at_risk', `${trainer.get(clash[0].trainer_id as string) ?? 'The trainer'} teaches another session at the same time on ${clash[0].dateKey}.`)
    }

    // Venue and room.
    if (!place) add('venue', byDays(days, thresholds), 'The venue is not active or not set.')
    else if (place.venue_type === 'physical') {
      const space = session.room_id ? room.get(session.room_id) : undefined
      const limit = roomLimit(place, space)
      if (limit !== null && session.capacity > limit) add('venue', 'attention', `${session.capacity} seats planned, the ${space ? 'room' : 'venue'} holds ${limit}. Publication and Go are refused until the seats fit.`)
    }

    // Enrollment, with the approved promotion bands. A private session follows its order, not a minimum.
    if (session.offering_type === 'public') {
      const promotion = promotionIndicators({ confirmed: held.occupied, waitlisted: held.waitlisted, minimum: session.minimum_participants, capacity: session.capacity, days }, thresholds)
      const level: ReadinessReason['level'] | null = promotion.urgency === 'configuration' ? 'blocked'
        : promotion.urgency === 'go_no_go_review' ? 'critical'
        : promotion.urgency === 'critical_enrollment' ? 'at_risk'
        : promotion.urgency === 'priority_promotion' || promotion.urgency === 'promotion_required' ? 'attention' : null
      if (level) add('enrollment', level, `${URGENCY_LABELS[promotion.urgency]}. ${promotion.why.urgency}`, promotion.urgency === 'configuration' || promotion.urgency === 'go_no_go_review' ? 'Operations' : 'Marketing')
    } else if (held.occupied === 0 && days <= thresholds.priorityTo) {
      add('enrollment', days <= thresholds.reviewTo ? 'at_risk' : 'attention', 'No participant is named on the roster yet.', session.offering_type === 'private' ? 'Sales' : 'Operations')
    }

    // Go or no-go.
    if (session.go_status === 'no_go') add('decision', 'blocked', `Decision: no-go.${session.go_reason ? ` ${session.go_reason}` : ''} The session is still on the calendar.`)
    else if (session.go_status === 'pending' && days <= thresholds.criticalTo) add('decision', 'awaiting', `Go or no-go is not decided. ${when(days)}.`)

    // Webshop. The portal knows only what was recorded in it. A missing record is "not verified", never "not published".
    if (session.offering_type === 'public') {
      if (session.publication_status === 'draft') add('publication', days <= thresholds.priorityTo ? 'at_risk' : 'attention', 'The session is a draft in the portal and is not offered for sale.')
      else if (session.publication_status === 'published' && known.listings) {
        const record = listing.get(session.id)
        if (!record) add('publication', 'attention', 'No Docebo record in the portal. The webshop publication is not verified.', 'Marketing')
        else if (!record.is_live) add('publication', 'attention', 'The Docebo record in the portal is not marked live.', 'Marketing')
        else if (record.listed_starts_at === null || Date.parse(record.listed_starts_at) !== Date.parse(session.starts_at)) add('publication', 'attention', 'The date recorded for the Docebo listing differs from the calendar.', 'Marketing')
        if (!product.get(session.course_id)?.is_live) add('publication', 'attention', 'No live PIMCore product is recorded for the course.', 'Marketing')
      }
      if (known.prices && !priced.has(`${session.course_id}|${session.learning_type}`)) add('setup', 'attention', 'The course has no active standard price for this delivery type.')
    }
    if (!facts) add('setup', 'blocked', 'The course of this session is not available.')

    reasons.sort((a, b) => RANK[a.level] - RANK[b.level])
    const cls: ReadinessClass = reasons[0]?.level ?? 'ready'
    const summary = reasons[0]?.text ?? (session.go_status === 'go' ? 'Trainer, venue, seats and the go decision are in place.' : 'Trainer, venue and seats are in place.')
    rows.push({ ...base, cls, reasons, summary })
  }
  return rows.sort((a, b) => a.session.starts_at.localeCompare(b.session.starts_at) || a.session.session_number - b.session.session_number)
}

export interface ReadinessView { from?: string; to?: string; within?: number; cls?: string; area?: string; owner?: string; offering?: string; search?: string; only?: string }

/** The counts of the Overview, as filters of the list. Each one opens the sessions it counted. */
export const READINESS_ONLY = { open: 'Scheduled or open', minimum: 'Below minimum seats', decision: 'No go or no-go decision', trainer: 'No trainer on the session' } as const

function inOnly(row: ReadinessRow, only: string | undefined): boolean {
  if (!only) return true
  if (row.session.status !== 'scheduled' && row.session.status !== 'open') return false
  if (only === 'minimum') return row.confirmed < row.minimum
  if (only === 'decision') return row.session.go_status === 'pending'
  if (only === 'trainer') return !row.session.trainer_id
  return true
}

export function inWindow(row: ReadinessRow, view: Pick<ReadinessView, 'from' | 'to' | 'within'>): boolean {
  if (view.from || view.to) return (!view.from || row.dateKey >= view.from) && (!view.to || row.dateKey <= view.to)
  return row.days <= (view.within ?? 30)
}

export function matchesReadiness(row: ReadinessRow, view: ReadinessView): boolean {
  if (!inWindow(row, view)) return false
  if (!inOnly(row, view.only)) return false
  if (view.cls && row.cls !== view.cls) return false
  if (view.area && !row.reasons.some((reason) => reason.area === view.area)) return false
  if (view.owner && !row.reasons.some((reason) => reason.owner === view.owner)) return false
  if (view.offering && row.session.offering_type !== view.offering) return false
  const words = (view.search ?? '').trim().toLowerCase()
  return !words || [row.number, row.code, row.title, row.trainer ?? '', row.venue].some((text) => text.toLowerCase().includes(words))
}

export function classCounts(rows: ReadinessRow[]): Record<ReadinessClass, number> {
  const counts = Object.fromEntries(READINESS_CLASSES.map((key) => [key, 0])) as Record<ReadinessClass, number>
  for (const row of rows) counts[row.cls] += 1
  return counts
}

/** Sessions per class for each standard window, for the handover and the page summary. */
export function windowSummary(rows: ReadinessRow[]): { days: number; total: number; counts: Record<ReadinessClass, number> }[] {
  return READINESS_WINDOWS.map((days) => {
    const inside = rows.filter((row) => row.days <= days)
    return { days, total: inside.length, counts: classCounts(inside) }
  })
}

/** Worst class first, then the soonest start. */
export function sortReadiness(rows: ReadinessRow[]): ReadinessRow[] {
  return [...rows].sort((a, b) => RANK[a.cls] - RANK[b.cls] || a.session.starts_at.localeCompare(b.session.starts_at) || a.session.session_number - b.session.session_number)
}

export const READINESS_COLUMNS = ['class', 'start', 'session', 'trainer', 'seats'] as const

/** The list in the order of the address. The page and its file use the same one. */
export function orderReadiness(rows: ReadinessRow[], query: { sort?: string; dir?: string }): ReadinessRow[] {
  const state = readListState({ sort: query.sort, dir: query.dir }, READINESS_COLUMNS, { sort: 'class', dir: 'asc' })
  return sortRows(sortReadiness(rows), (row) => state.sort === 'start' ? row.session.starts_at : state.sort === 'session' ? row.title : state.sort === 'trainer' ? row.trainer : state.sort === 'seats' ? row.confirmed : RANK[row.cls], state.dir)
}
