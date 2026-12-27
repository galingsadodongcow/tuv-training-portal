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
