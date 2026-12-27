import { sessionDateKey } from './calendar'
import { displaySessionNumber, sessionRoomLimit, sessionSeatSummary } from './rules'
import type { DeliveryCourse, DeliveryScheduleBlock, DeliverySession, DeliveryWorkspace } from './types'

/** Everything the calendar, list and side panel show about one session, worked out once. */
export interface SessionView {
  session: DeliverySession
  course: DeliveryCourse | undefined
  number: string
  title: string
  mode: string
  /** PersCert: personal certification courses. Professional: all other trainings. */
  kind: CourseKind
  offering: string
  goLabel: string
  seats: { occupied: number; waitlisted: number; available: number }
  /** The usual most seats for this kind of training, or null when there is none. */
  seatLimit: { seats: number; label: string } | null
  trainerName: string | null
  venueName: string
  roomName: string | null
  customerName: string | null
  blocks: Pick<DeliveryScheduleBlock, 'starts_at' | 'ends_at' | 'trainer_id' | 'venue_id' | 'room_id'>[]
  /** Calendar days in Manila time, sorted, each once. */
  days: string[]
  issues: string[]
}

const MODE_LABEL: Record<string, string> = { classroom: 'Classroom', virtual: 'Online', onsite: 'Onsite', e_learning: 'E-learning' }
const OFFERING_LABEL: Record<string, string> = { public: 'Public', private: 'Private', internal: 'Internal' }
const GO_LABEL: Record<string, string> = { go: 'Go', no_go: 'No-Go', pending: 'Go/No-Go pending' }

export type CourseKind = 'perscert' | 'professional'

/**
 * PersCert courses by Alan's rule of 26 Dec 2026: CQI IRCA courses, data protection
 * certification courses, and any course with TÜV in its name. All others are Professional.
 * The rule reads names, so a renamed course changes class without a database change.
 */
export function courseKind(course: { code: string; title: string } | undefined, categoryName = ''): CourseKind {
  if (!course) return 'professional'
  const { code, title } = course
  const irca = /\b(cqi|irca)/i.test(title) || /irca/i.test(code) || /irca/i.test(categoryName)
  const tuv = /t[üu]v/i.test(title) || /perscert/i.test(code)
  const dataProtection = /(data (protection|privacy)|\bdpo\b)/i.test(title) && /certif/i.test(title)
  return irca || tuv || dataProtection ? 'perscert' : 'professional'
}

/**
 * The usual most seats of a public training: 10 for CQI IRCA courses, 20 for the rest.
 * Operations may go above it, so the screen warns and the save still goes through.
 * Private and internal sessions have no usual limit.
 */
export function usualSeatLimit(offering: string, course: { code: string; title: string } | undefined, categoryName = ''): { seats: number; label: string } | null {
  if (offering !== 'public' || !course) return null
  const irca = /\b(cqi|irca)/i.test(course.title) || /irca/i.test(course.code) || /irca/i.test(categoryName)
  return irca ? { seats: 10, label: 'CQI IRCA courses' } : { seats: 20, label: 'public trainings' }
}

/** The seminar number is the course code. Codes with TBC are placeholders from the calendar load, not real numbers. */
export function seminarNumber(course: { code: string } | undefined): string | null {
  const code = course?.code.trim()
  return code && !/(^|-)TBC(-|$)/i.test(code) ? code : null
}

/** Only https links leave the portal. */
export function webshopLink(course: { webshop_url?: string | null } | undefined): string | null {
  const url = course?.webshop_url?.trim()
  return url && /^https:\/\/\S+$/.test(url) ? url : null
}

export function kindLabel(kind: CourseKind): string {
  return kind === 'perscert' ? 'PersCert' : 'Professional'
}

export function modeLabel(value: string): string {
  return MODE_LABEL[value] ?? value
}

export function offeringLabel(value: string): string {
  return OFFERING_LABEL[value] ?? value
}

function isOpenForPlanning(session: DeliverySession): boolean {
  return session.status === 'scheduled' || session.status === 'open'
}

export function buildSessionViews(workspace: DeliveryWorkspace, sessions: DeliverySession[]): SessionView[] {
  const courseById = new Map(workspace.courses.map((item) => [item.id, item]))
  const categoryName = new Map(workspace.categories.map((item) => [item.id, item.name]))
  const trainerName = new Map(workspace.trainers.map((item) => [item.id, item.name]))
  const venueName = new Map(workspace.venues.map((item) => [item.id, item.name]))
  const roomName = new Map(workspace.rooms.map((item) => [item.id, item.name]))
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const orderCustomer = new Map(workspace.orders.map((item) => [item.id, item.customer_id]))
  const blocksBySession = Map.groupBy(workspace.scheduleBlocks, (item) => item.session_id)
  const participantsBySession = Map.groupBy(workspace.participants, (item) => item.session_id)
  const reservationsBySession = Map.groupBy(workspace.reservations, (item) => item.session_id)

  return sessions.map((session) => {
    const course = courseById.get(session.course_id)
    const ownBlocks = blocksBySession.get(session.id)
    const blocks = ownBlocks?.length ? ownBlocks : [{ starts_at: session.starts_at, ends_at: session.ends_at, trainer_id: session.trainer_id, venue_id: session.venue_id, room_id: session.room_id }]
    const seats = sessionSeatSummary(session, participantsBySession.get(session.id) ?? [], reservationsBySession.get(session.id) ?? [])
    const issues: string[] = []
    if (isOpenForPlanning(session)) {
      if (!session.trainer_id) issues.push('No trainer assigned')
      if (seats.occupied < session.minimum_participants) issues.push(`Below minimum: ${seats.occupied} of ${session.minimum_participants}`)
      if (session.go_status === 'pending') issues.push('Go/No-Go not decided')
      if (session.offering_type === 'public' && session.publication_status === 'draft') issues.push('Not published')
    }
    const limit = usualSeatLimit(session.offering_type, course, categoryName.get(course?.category_id ?? ''))
    if (isOpenForPlanning(session) && limit && session.capacity > limit.seats) issues.push(`Seats above the usual ${limit.seats} for ${limit.label}: ${session.capacity}`)
    const placeLimit = sessionRoomLimit(blocks, workspace.venues, workspace.rooms)
    if (isOpenForPlanning(session) && placeLimit !== null && session.capacity > placeLimit) issues.push(`Seats above the room: ${session.capacity} planned, ${placeLimit} fit`)
    if (seats.waitlisted) issues.push(`${seats.waitlisted} on the waitlist`)
    return {
      session,
      course,
      number: displaySessionNumber(session.session_number),
      title: course?.title ?? 'Course unavailable',
      mode: modeLabel(session.learning_type),
      kind: courseKind(course, categoryName.get(course?.category_id ?? '')),
      offering: offeringLabel(session.offering_type),
      goLabel: GO_LABEL[session.go_status] ?? session.go_status,
      seats,
      seatLimit: limit,
      trainerName: session.trainer_id ? trainerName.get(session.trainer_id) ?? null : null,
      venueName: venueName.get(session.venue_id) ?? 'Venue unavailable',
      roomName: session.room_id ? roomName.get(session.room_id) ?? null : null,
      customerName: session.order_id ? customerName.get(orderCustomer.get(session.order_id) ?? '') ?? null : null,
      blocks,
      days: Array.from(new Set(blocks.map(sessionDateKey))).sort(),
      issues,
    }
  })
}

/** True when every word of the search appears in the course, session number, customer, trainer or venue. */
export function matchesSearch(view: SessionView, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const haystack = [view.title, view.course?.code, view.number, view.customerName, view.trainerName, view.venueName].filter(Boolean).join(' ').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

export interface TrainerClash {
  trainerId: string
  day: string
  sessionNumber: string
}

/**
 * Other sessions that already hold a trainer at the times of this session.
 * It reads the same schedule blocks the database checks, so it can warn before a save.
 * The database stays the final check.
 */
export function trainerClashes(target: SessionView, all: SessionView[]): Map<string, TrainerClash> {
  const clashes = new Map<string, TrainerClash>()
  for (const other of all) {
    if (other.session.id === target.session.id || other.session.status === 'cancelled') continue
    for (const block of other.blocks) {
      if (!block.trainer_id || clashes.has(block.trainer_id)) continue
      const start = new Date(block.starts_at).getTime()
      const end = new Date(block.ends_at).getTime()
      const overlap = target.blocks.some((own) => new Date(own.starts_at).getTime() < end && start < new Date(own.ends_at).getTime())
      if (overlap) clashes.set(block.trainer_id, { trainerId: block.trainer_id, day: sessionDateKey(block), sessionNumber: other.number })
    }
  }
  return clashes
}

export interface SameTimeBooking {
  sessionNumber: string
  title: string
  day: string
}

type PlannedBlock = SessionView['blocks'][number]

/**
 * Other sessions that hold the same trainer or the same venue and room at the times of
 * these blocks. Used to name the clash after the database refused a save, so it never
 * decides anything itself. At most three are returned.
 */
export function bookedAtSameTime(blocks: PlannedBlock[], all: SessionView[], exceptSessionId: string, check: 'trainer' | 'place'): SameTimeBooking[] {
  const found: SameTimeBooking[] = []
  for (const other of all) {
    if (other.session.id === exceptSessionId || other.session.status === 'cancelled') continue
    const hit = other.blocks.find((theirs) => blocks.some((own) => {
      const overlap = new Date(own.starts_at).getTime() < new Date(theirs.ends_at).getTime() && new Date(theirs.starts_at).getTime() < new Date(own.ends_at).getTime()
      if (!overlap) return false
      if (check === 'trainer') return Boolean(own.trainer_id) && theirs.trainer_id === own.trainer_id
      return theirs.venue_id === own.venue_id && (!own.room_id || !theirs.room_id || theirs.room_id === own.room_id)
    }))
    if (hit) found.push({ sessionNumber: other.number, title: other.title, day: sessionDateKey(hit) })
    if (found.length === 3) break
  }
  return found
}

/** The same blocks, moved so that the first one starts on another day. */
export function blocksMovedTo(blocks: PlannedBlock[], fromDay: string, toDay: string): PlannedBlock[] {
  const shift = Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)
  if (!Number.isFinite(shift)) return blocks
  const move = (stamp: string) => new Date(new Date(stamp).getTime() + shift).toISOString()
  return blocks.map((block) => ({ ...block, starts_at: move(block.starts_at), ends_at: move(block.ends_at) }))
}

const STATUS_LABEL: Record<string, string> = { scheduled: 'Scheduled', open: 'Open', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' }

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status.replaceAll('_', ' ')
}
