import type { DeliveryOrder, DeliveryOrderLine, DeliverySession, Participant, SessionReservation } from './types'

export const ACTIVE_SEAT_STATUSES = ['registered', 'confirmed'] as const

export function displaySessionNumber(value: number): string {
  return `SES-${String(value).padStart(5, '0')}`
}

export function displayParticipantNumber(value: number): string {
  return `P-${String(value).padStart(5, '0')}`
}

export function sessionSeatSummary(session: DeliverySession, participants: Participant[], reservations: SessionReservation[] = []) {
  const roster = participants.filter((item) => item.session_id === session.id)
  const reserved = reservations.filter((item) => item.session_id === session.id && item.status !== 'released')
  const occupied = reserved.reduce((total, item) => total + item.confirmed_seats, 0)
    + roster.filter((item) => !item.order_line_id && ACTIVE_SEAT_STATUSES.includes(item.status as (typeof ACTIVE_SEAT_STATUSES)[number])).length
  const waitlisted = reserved.reduce((total, item) => total + item.waitlisted_seats, 0)
    + roster.filter((item) => !item.order_line_id && item.status === 'waitlisted').length
  return { occupied, waitlisted, available: Math.max(0, session.capacity - occupied) }
}

export function hasIncompleteOutcome(participant: Participant): boolean {
  return !['waitlisted', 'cancelled', 'transferred'].includes(participant.status)
    && (participant.attendance_status === 'pending' || participant.assessment_status === 'pending')
}

export function formatSessionDate(value: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
  }).format(new Date(value))
}

export function formatSessionTime(value: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

/** Date and time of a moment, in Manila time whatever the clock of the server. */
export function formatMoment(value: string): string {
  return new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

/** Date and time in Manila for a spreadsheet: 2027-03-16 09:00. Empty stays empty. */
export function manilaStamp(value: string | null): string | null {
  if (!value) return null
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

const ROSTER_RULES: [string, string][] = [
  ['participants_phone_check', 'Phone must be 5 to 40 characters.'],
  ['participants_email_check', 'Enter a complete email address, for example name@company.com.'],
  ['participants_full_name_check', 'The name must be 2 to 160 characters.'],
  ['participants_employee_reference_check', 'The employee reference has at most 80 characters.'],
  ['participants_session_email_active_key', 'This email is already on the roster of this session.'],
  ['participants_session_reference_active_key', 'This employee reference is already on the roster of this session.'],
  ['Choose an active customer for an unreserved public registration', 'Choose the customer of this person, or a seat allocation.'],
]

/** A refusal of the database in the words of the page. The first line names a rule or is a sentence already. */
export function refusalText(message: string): string {
  const line = message.split('\n')[0]
  const known = ROSTER_RULES.find(([part]) => line.includes(part))
  if (known) return known[1]
  return /violates (check|unique|foreign key|exclusion) constraint|violates row-level|duplicate key/.test(line) ? 'One value is not allowed or is already in use. Check the fields and save again.' : line
}

/** Said before and after a step that comes earlier than its training day. Null when the day is there. */
export function tooEarly(moment: string, now = new Date()): string | null {
  return manilaStamp(moment)!.slice(0, 10) > manilaStamp(now.toISOString())!.slice(0, 10) ? formatSessionDate(moment) : null
}

/** The order lines that hold a session. A cancelled session gives its line back. */
export function scheduledLines(sessions: Pick<DeliverySession, 'order_line_id' | 'status'>[]): Set<string | null> {
  return new Set(sessions.filter((item) => item.status !== 'cancelled').map((item) => item.order_line_id))
}

/** True while a new booking still fits: planned, not refused by a No-Go, and with a free seat. */
export function isBookable(session: Pick<DeliverySession, 'status' | 'go_status'>, available: number): boolean {
  return ['scheduled', 'open'].includes(session.status) && session.go_status !== 'no_go' && available > 0
}

/** Sessions a person moves to: the same course, still planned, and no private session of another customer. */
export function transferTargetsFor(participant: Pick<Participant, 'customer_id'>, targets: DeliverySession[], orders: Pick<DeliveryOrder, 'id' | 'customer_id'>[]): DeliverySession[] {
  return targets.filter((target) => target.offering_type !== 'private' || orders.find((item) => item.id === target.order_id)?.customer_id === participant.customer_id)
}

/** True when Operations still schedules a session of its own for this order line. The database refuses every other line. */
export function awaitsScheduling(line: DeliveryOrderLine, order: Pick<DeliveryOrder, 'status'> | undefined, scheduledLineIds: Set<string | null>): boolean {
  return !!order && ['with_operations', 'fulfillment'].includes(order.status)
    && !scheduledLineIds.has(line.id)
    && line.learning_type !== 'e_learning'
    // These seats are in a public session already.
    && line.delivery_intent !== 'existing_session'
}

export interface VenueSpace { id: string; venue_type: string; capacity: number | null }
export interface RoomSpace { id: string; capacity: number }

/** The seats a place holds: the smaller of venue and room. Virtual venues have no limit. */
export function roomLimit(venue: VenueSpace | undefined, room?: RoomSpace): number | null {
  if (!venue || venue.venue_type !== 'physical') return null
  const limits = [venue.capacity, room?.capacity].filter((value): value is number => typeof value === 'number')
  return limits.length ? Math.min(...limits) : null
}

/** The smallest place over all days of a session. */
export function sessionRoomLimit(blocks: { venue_id: string; room_id: string | null }[], venues: VenueSpace[], rooms: RoomSpace[]): number | null {
  const limits = blocks.map((block) => roomLimit(venues.find((venue) => venue.id === block.venue_id), rooms.find((room) => room.id === block.room_id))).filter((value): value is number => value !== null)
  return limits.length ? Math.min(...limits) : null
}

/** Published, Go recorded or open for registration: from here the seats must fit the room. */
export function isConfirmedSession(session: Pick<DeliverySession, 'publication_status' | 'go_status' | 'status'>): boolean {
  return session.publication_status === 'published' || session.go_status === 'go' || session.status === 'open'
}

/** The choice for own staff on an internal session. The database puts them on the one record of TÜV Rheinland. */
export const OWN_STAFF = 'TÜV Rheinland, own staff'
