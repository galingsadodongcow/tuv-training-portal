import type { CommercialWorkspace, Inquiry, OrderStatus } from '@/features/sales/types'
import type { DeliveryScheduleBlock, DeliverySession, DeliveryWorkspace, Participant } from '@/features/delivery/types'
import { currentManilaDate, manilaDateKey, sessionDateKey } from '../delivery/calendar'
import { shownQuotationStatus } from '../sales/rules'
import type {
  CoursePerformanceRow,
  ManagementReport,
  OwnerRow,
  MonthlyDeliveryPoint,
  PipelinePoint,
  ReportingFilters,
  TrainerPerformanceRow,
} from './types'

const ORDER_STATUS_ORDER: OrderStatus[] = ['draft', 'pending_operations', 'returned', 'with_operations', 'fulfillment', 'completed', 'cancelled']
const ENROLLED_STATUSES = new Set(['registered', 'confirmed', 'completed', 'no_show'])
const COMMITTED_ORDER_STATUSES = new Set(['pending_operations', 'with_operations', 'fulfillment', 'completed'])

/** Compares on the Philippine business date, never on the UTC date of the timestamp. */
function inDateRange(value: string, from: string, to: string): boolean {
  const date = manilaDateKey(value)
  return (!from || date >= from) && (!to || date <= to)
}

function asPercent(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null
}

function sessionMonthKey(session: DeliverySession): string {
  return sessionDateKey(session).slice(0, 7)
}

function monthLabel(key: string): string {
  return new Intl.DateTimeFormat('en-PH', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${key}-01T12:00:00Z`))
}

function participantIsEnrolled(participant: Participant): boolean {
  return ENROLLED_STATUSES.has(participant.status)
}

function participantOutcomeIsComplete(participant: Participant): boolean {
  return participantIsEnrolled(participant)
    && participant.attendance_status !== 'pending'
    && participant.assessment_status !== 'pending'
}

function orderLineValue(participantCount: number, unitPrice: number): number {
  return participantCount * unitPrice
}

function buildMonthlyDelivery(sessions: DeliverySession[], participants: Participant[], seats: (session: DeliverySession) => number = (session) => session.capacity): MonthlyDeliveryPoint[] {
  // Each month key is worked out once per session: a time zone conversion is the slow part here.
  const byMonth = new Map<string, DeliverySession[]>()
  for (const session of sessions) {
    const key = sessionMonthKey(session)
    byMonth.set(key, [...(byMonth.get(key) ?? []), session])
  }
  const rosters = bySession(participants)
  return [...byMonth.keys()].sort().map((key) => {
    const monthSessions = (byMonth.get(key) ?? []).filter((session) => session.status !== 'cancelled')
    return {
      key,
      label: monthLabel(key),
      sessions: monthSessions.length,
      enrolled: monthSessions.reduce((total, session) => total + (rosters.get(session.id) ?? []).filter(participantIsEnrolled).length, 0),
      capacity: monthSessions.reduce((total, session) => total + seats(session), 0),
    }
  })
}

function bySession(participants: Participant[]): Map<string, Participant[]> {
  const rosters = new Map<string, Participant[]>()
  for (const participant of participants) {
    const roster = rosters.get(participant.session_id)
    if (roster) roster.push(participant)
    else rosters.set(participant.session_id, [participant])
  }
  return rosters
}

export function buildManagementReport(
  commercial: Pick<CommercialWorkspace, 'inquiries' | 'orderLines' | 'orders' | 'profiles' | 'quotationLines' | 'quotations' | 'reservations'>,
  delivery: DeliveryWorkspace,
  filters: ReportingFilters,
  today = currentManilaDate(),
): ManagementReport {
  // How an order line reaches a session: the line names the session, a seat reservation joins them,
  // or the session was created for the line or for the order (private training).
  const reservations = [...new Map([...(commercial.reservations ?? []), ...(delivery.reservations ?? [])].map((item) => [item.id, item])).values()]
    .filter((item) => item.status !== 'released')
  const commercialOrderLines = commercial.orderLines
  const lineOrderId = new Map<string, string>()
  for (const line of delivery.orderLines ?? []) lineOrderId.set(line.id, line.order_id)
  for (const line of commercialOrderLines) lineOrderId.set(line.id, line.order_id)
  const orderCustomer = new Map<string, string>()
  for (const order of delivery.orders ?? []) orderCustomer.set(order.id, order.customer_id)
  for (const order of commercial.orders) orderCustomer.set(order.id, order.customer_id)

  const sessionLines = new Map<string, Set<string>>()
  const sessionOrders = new Map<string, Set<string>>()
  const link = (map: Map<string, Set<string>>, sessionId: string | null | undefined, id: string | null | undefined) => {
    if (!sessionId || !id) return
    map.set(sessionId, (map.get(sessionId) ?? new Set()).add(id))
  }
  for (const line of [...(delivery.orderLines ?? []), ...commercialOrderLines]) link(sessionLines, line.session_id, line.id)
  for (const reservation of reservations) link(sessionLines, reservation.session_id, reservation.order_line_id)
  for (const session of delivery.sessions) {
    link(sessionLines, session.id, session.order_line_id)
    link(sessionOrders, session.id, session.order_id)
  }
  for (const [sessionId, lines] of sessionLines) for (const lineId of lines) link(sessionOrders, sessionId, lineOrderId.get(lineId))

  const blocksOf = new Map<string, DeliveryScheduleBlock[]>()
  for (const block of delivery.scheduleBlocks ?? []) blocksOf.set(block.session_id, [...(blocksOf.get(block.session_id) ?? []), block])
  const participantsOf = bySession(delivery.participants)

  const sessionHasCustomer = (session: DeliverySession, customerId: string) =>
    [...(sessionOrders.get(session.id) ?? [])].some((orderId) => orderCustomer.get(orderId) === customerId)
    || (participantsOf.get(session.id) ?? []).some((participant) => participant.customer_id === customerId)
  // Trainer and venue are read block by block. A block without its own trainer takes the session's trainer.
  // With both filters set, one and the same block must have that trainer and that venue:
  // day 1 with trainer A in venue 1 and day 2 with trainer B in venue 2 is no match for "trainer A in venue 2".
  interface ResourceUnit { trainerId: string | null; venueId: string | null; block: DeliveryScheduleBlock | null }
  const unitsOf = (session: DeliverySession): ResourceUnit[] => {
    const blocks = blocksOf.get(session.id) ?? []
    return blocks.length ? blocks.map((block) => ({ trainerId: block.trainer_id ?? session.trainer_id, venueId: block.venue_id ?? session.venue_id, block }))
      : [{ trainerId: session.trainer_id, venueId: session.venue_id, block: null }]
  }
  const unitInScope = (unit: ResourceUnit) => (!filters.trainerId || unit.trainerId === filters.trainerId) && (!filters.venueId || unit.venueId === filters.venueId)
  const scopedUnits = (session: DeliverySession) => unitsOf(session).filter(unitInScope)

  const sessions = delivery.sessions.filter((session) => inDateRange(sessionDateKey(session), filters.from, filters.to)
    && (!filters.customerId || sessionHasCustomer(session, filters.customerId))
    && (!filters.courseId || session.course_id === filters.courseId)
    && ((!filters.trainerId && !filters.venueId) || scopedUnits(session).length > 0))
  const sessionIds = new Set(sessions.map((session) => session.id))
  // With a customer filter, only that customer's people count. Other companies in a public session stay out.
  const participants = delivery.participants.filter((participant) => sessionIds.has(participant.session_id)
    && (!filters.customerId || participant.customer_id === filters.customerId))
  // The people in scope per session, so that no figure below walks the whole list once per session.
  const scopedRoster = bySession(participants)
  const rosterOf = (session: DeliverySession) => scopedRoster.get(session.id) ?? []

  // Seats in scope. With a customer filter on a session shared by several companies, the seats are
  // the ones that customer reserved, or the people it registered when no reservation exists.
  const seatsInScope = (session: DeliverySession): number => {
    if (!filters.customerId || session.offering_type !== 'public') return session.capacity
    const reserved = reservations.filter((item) => item.session_id === session.id && orderCustomer.get(lineOrderId.get(item.order_line_id) ?? '') === filters.customerId)
      .reduce((total, item) => total + item.requested_seats, 0)
    return reserved || rosterOf(session).filter(participantIsEnrolled).length
  }

  const resourceFilter = Boolean(filters.trainerId || filters.venueId)
  const linesInSessionScope = new Set<string>()
  const ordersInSessionScope = new Set<string>()
  for (const session of sessions) {
    for (const lineId of sessionLines.get(session.id) ?? []) linesInSessionScope.add(lineId)
    for (const orderId of sessionOrders.get(session.id) ?? []) ordersInSessionScope.add(orderId)
  }
  // A private session may name its order without naming the line. Then every line of that order belongs to it.
  const ordersLinkedWithoutLine = new Set(sessions.filter((session) => session.order_id && !session.order_line_id && !(sessionLines.get(session.id)?.size)).map((session) => session.order_id as string))
  const lineMatchesResource = (line: { id: string; order_id: string }) => !resourceFilter || linesInSessionScope.has(line.id) || ordersLinkedWithoutLine.has(line.order_id)

  const orderIdsForCourse = new Set(commercialOrderLines.filter((line) => !filters.courseId || line.course_id === filters.courseId).map((line) => line.order_id))
  const orders = commercial.orders.filter((order) => inDateRange(order.created_at, filters.from, filters.to)
    && (!filters.customerId || order.customer_id === filters.customerId)
    && (!filters.courseId || orderIdsForCourse.has(order.id))
    && (!resourceFilter || ordersInSessionScope.has(order.id)))
  const orderIds = new Set(orders.map((order) => order.id))
  const scopedLines = commercialOrderLines.filter((line) => orderIds.has(line.order_id) && (!filters.courseId || line.course_id === filters.courseId) && lineMatchesResource(line))
  const availableCurrencies = Array.from(new Set(scopedLines.map((line) => line.currency))).sort()
  // The chosen currency stays, also when the scope holds no record in it. Another currency is never shown in its place.
  const currency = filters.currency || (availableCurrencies.includes('PHP') ? 'PHP' : availableCurrencies[0] ?? 'PHP')
  const orderLines = scopedLines.filter((line) => line.currency === currency)
  // Orders that carry value in this currency. Counts beside a money figure use the same orders.
  const currencyOrderIds = new Set(orderLines.map((line) => line.order_id))
  const inquiries = commercial.inquiries.filter((inquiry) => inDateRange(inquiry.created_at, filters.from, filters.to) && (!filters.customerId || inquiry.customer_id === filters.customerId) && (!filters.courseId || inquiry.course_id === filters.courseId))

  const quotationIdsForCourse = new Set((commercial.quotationLines ?? []).filter((item) => item.course_id === filters.courseId).map((item) => item.quotation_id))
  const quotations = commercial.quotations.filter((quotation) => inDateRange(quotation.created_at, filters.from, filters.to) && (!filters.customerId || quotation.customer_id === filters.customerId)
    && (!filters.courseId || quotationIdsForCourse.has(quotation.id)))
  const enrolledParticipants = participants.filter(participantIsEnrolled)
  // An outcome is due once the training has started. A session of next month is not behind. An outcome on record always counts.
  const startedSessionIds = new Set(sessions.filter((session) => session.status === 'in_progress' || session.status === 'completed').map((session) => session.id))
  const outcomesDue = enrolledParticipants.filter((participant) => startedSessionIds.has(participant.session_id) || participantOutcomeIsComplete(participant))
  const completedOutcomes = outcomesDue.filter(participantOutcomeIsComplete)
  const waitlisted = participants.filter((participant) => participant.status === 'waitlisted').length
  const capacity = sessions.filter((session) => session.status !== 'cancelled').reduce((total, session) => total + seatsInScope(session), 0)
  const closedInquiries = inquiries.filter((inquiry) => ['won', 'lost'].includes(inquiry.status))
  const wonInquiries = closedInquiries.filter((inquiry) => inquiry.status === 'won').length
  const committedOrderIds = new Set(orders.filter((order) => COMMITTED_ORDER_STATUSES.has(order.status) && currencyOrderIds.has(order.id)).map((order) => order.id))
  const committedValue = orderLines.filter((line) => committedOrderIds.has(line.order_id)).reduce((total, line) => total + orderLineValue(line.participant_count, line.unit_price), 0)
  const activeSessions = sessions.filter((session) => ['scheduled', 'open', 'in_progress'].includes(session.status)).length
  const activeOrders = orders.filter((order) => !['completed', 'cancelled'].includes(order.status)).length
  // Seats and people of the same sessions: a cancelled session adds neither seats nor people.
  const runningSessionIds = new Set(sessions.filter((session) => session.status !== 'cancelled').map((session) => session.id))
  const seatedParticipants = enrolledParticipants.filter((participant) => runningSessionIds.has(participant.session_id)).length
  const seatUtilization = asPercent(seatedParticipants, capacity)
  const outcomeCompletion = asPercent(completedOutcomes.length, outcomesDue.length)
  const conversionRate = asPercent(wonInquiries, closedInquiries.length)

  const pipeline: PipelinePoint[] = ORDER_STATUS_ORDER.map((status) => {
    const statusOrders = orders.filter((order) => order.status === status && currencyOrderIds.has(order.id))
    const statusOrderIds = new Set(statusOrders.map((order) => order.id))
    return {
      key: status,
      label: status.replaceAll('_', ' '),
      count: statusOrders.length,
      value: orderLines.filter((line) => statusOrderIds.has(line.order_id)).reduce((total, line) => total + orderLineValue(line.participant_count, line.unit_price), 0),
    }
  }).filter((point) => point.count > 0)

  const courses: CoursePerformanceRow[] = delivery.courses.map((course) => {
    const courseSessions = sessions.filter((session) => session.course_id === course.id && session.status !== 'cancelled')
    const courseParticipants = courseSessions.flatMap(rosterOf)
    const courseEnrolled = courseParticipants.filter(participantIsEnrolled)
    const courseCapacity = courseSessions.reduce((total, session) => total + seatsInScope(session), 0)
    return {
      id: course.id,
      code: course.code,
      title: course.title,
      sessions: courseSessions.length,
      enrolled: courseEnrolled.length,
      capacity: courseCapacity,
      utilization: asPercent(courseEnrolled.length, courseCapacity),
      completedOutcomes: courseParticipants.filter(participantOutcomeIsComplete).length,
      certificates: courseParticipants.filter((participant) => participant.certificate_status === 'issued').length,
    }
  }).filter((row) => row.sessions > 0).sort((a, b) => b.sessions - a.sessions || b.enrolled - a.enrolled)

  const hours = (startsAt: string, endsAt: string) => Math.max(0, new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 3_600_000
  const courseMinutes = new Map(delivery.courses.map((course) => [course.id, course.duration_minutes]))
  const trainers: TrainerPerformanceRow[] = delivery.trainers.map((trainer) => {
    // A trainer counts for a session through the blocks that are inside the trainer and venue filters.
    const unitsFor = (session: DeliverySession) => scopedUnits(session).filter((unit) => unit.trainerId === trainer.id)
    const trainerSessions = sessions.filter((session) => session.status !== 'cancelled' && unitsFor(session).length > 0)
    const trainerParticipants = trainerSessions.flatMap(rosterOf)
    // Scheduled hours come from the schedule blocks, each counted for the trainer of that block.
    // Nights and gaps between training days are not delivery time.
    const deliveryHours = trainerSessions.reduce((total, session) => {
      const units = unitsFor(session)
      if (units.some((unit) => unit.block)) return total + units.reduce((sum, unit) => sum + (unit.block ? hours(unit.block.starts_at, unit.block.ends_at) : 0), 0)
      // No block on record: a session inside one day counts as scheduled, a longer one by the course duration.
      const elapsed = hours(session.starts_at, session.ends_at)
      return total + (elapsed <= 24 ? elapsed : (courseMinutes.get(session.course_id) ?? 0) / 60)
    }, 0)
    return {
      id: trainer.id,
      name: trainer.name,
      sessions: trainerSessions.length,
      deliveryHours,
      elapsedHours: trainerSessions.reduce((total, session) => total + hours(session.starts_at, session.ends_at), 0),
      enrolled: trainerParticipants.filter(participantIsEnrolled).length,
      waitlisted: trainerParticipants.filter((participant) => participant.status === 'waitlisted').length,
    }
  }).filter((row) => row.sessions > 0).sort((a, b) => b.deliveryHours - a.deliveryHours)

  const courseName = new Map(delivery.courses.map((course) => [course.id, course.title]))
  const toFollowUp = sessions.filter((session) => session.status !== 'cancelled').map((session) => {
    const roster = rosterOf(session)
    return {
      id: session.id,
      sessionNumber: session.session_number,
      course: courseName.get(session.course_id) ?? 'Course unavailable',
      startsAt: session.starts_at,
      status: session.status,
      enrolled: roster.filter(participantIsEnrolled).length,
      capacity: seatsInScope(session),
      waitlisted: roster.filter((participant) => participant.status === 'waitlisted').length,
      pendingOutcomes: !startedSessionIds.has(session.id) ? 0 : roster.filter((participant) => participantIsEnrolled(participant) && !participantOutcomeIsComplete(participant)).length,
    }
  }).filter((item) => item.waitlisted > 0 || item.pendingOutcomes > 0 || item.enrolled >= item.capacity).sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
  const followUps = toFollowUp.slice(0, 10)

  return {
    mode: 'live',
    currency,
    availableCurrencies,
    metrics: [
      { label: 'Committed value', value: committedValue, detail: `${currency} · orders sent to Operations, accepted or delivered`, format: 'currency' },
      { label: 'Active orders', value: activeOrders, detail: `${orders.length} orders in the selected scope`, format: 'number' },
      { label: 'Active sessions', value: activeSessions, detail: `${sessions.length} sessions in the selected scope`, format: 'number' },
      { label: 'Seat utilization', value: seatUtilization ?? '—', detail: `${seatedParticipants} enrolled / ${capacity} seats`, format: 'percent' },
      { label: 'Outcome completion', value: outcomeCompletion ?? '—', detail: `${completedOutcomes.length} of ${outcomesDue.length} outcomes finalized in started sessions`, format: 'percent' },
      { label: 'Inquiry conversion', value: conversionRate ?? '—', detail: `${wonInquiries} won / ${closedInquiries.length} closed inquiries`, format: 'percent' },
    ],
    monthlyDelivery: buildMonthlyDelivery(sessions, participants, seatsInScope),
    pipeline,
    outcomes: [
      { key: 'completed', label: 'Outcomes complete', count: completedOutcomes.length },
      { key: 'pending', label: 'Outcomes pending', count: outcomesDue.length - completedOutcomes.length },
      { key: 'waitlisted', label: 'Waitlisted', count: waitlisted },
      { key: 'certificates', label: 'Certificates issued', count: participants.filter((participant) => participant.certificate_status === 'issued').length },
    ],
    courses,
    trainers,
    followUps,
    followUpTotal: toFollowUp.length,
    funnel: (['new', 'qualified', 'quoted', 'won', 'lost'] as const).map((key) => ({ key, label: key.charAt(0).toUpperCase() + key.slice(1), count: inquiries.filter((inquiry) => inquiry.status === key).length })),
    quotes: (['draft', 'sent', 'accepted', 'declined', 'expired'] as const).map((key) => ({ key, label: key.charAt(0).toUpperCase() + key.slice(1), count: quotations.filter((quotation) => shownQuotationStatus(quotation, today) === key).length })),
    sessionStatus: (['scheduled', 'open', 'in_progress', 'completed', 'cancelled'] as const).map((key) => ({ key, label: (key.charAt(0).toUpperCase() + key.slice(1)).replaceAll('_', ' '), count: sessions.filter((session) => session.status === key).length })),
    owners: ownerRows(inquiries, commercial.profiles),
    committedOrders: committedOrderIds.size,
    committedValue,
    scope: { inquiryIds: inquiries.map((inquiry) => inquiry.id), sessionIds: sessions.map((session) => session.id) },
    sourceCounts: { inquiries: inquiries.length, orders: orders.length, sessions: sessions.length, participants: participants.length },
  }
}

/** Leads per owner in the scope. Leads without an owner form one row. */
export function ownerRows(inquiries: Pick<Inquiry, 'owner_id' | 'status'>[], profiles: { id: string; full_name: string }[]): OwnerRow[] {
  const name = new Map(profiles.map((profile) => [profile.id, profile.full_name]))
  const ids = Array.from(new Set(inquiries.map((inquiry) => inquiry.owner_id ?? '')))
  return ids.map((id) => {
    const rows = inquiries.filter((inquiry) => (inquiry.owner_id ?? '') === id)
    const won = rows.filter((inquiry) => inquiry.status === 'won').length
    const lost = rows.filter((inquiry) => inquiry.status === 'lost').length
    return { id: id || 'unassigned', name: id ? name.get(id) ?? 'A colleague' : 'No owner yet', leads: rows.length, open: rows.length - won - lost, won, lost, conversion: won + lost ? won / (won + lost) : null }
  }).sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name))
}

export function buildSimulationReport(): ManagementReport {
  return {
    mode: 'simulation',
    currency: 'PHP',
    availableCurrencies: ['PHP'],
    metrics: [
      { label: 'Committed value', value: 2_486_000, detail: 'PHP · simulated orders sent to Operations, accepted or delivered', format: 'currency' },
      { label: 'Active orders', value: 18, detail: '32 simulated orders in scope', format: 'number' },
      { label: 'Active sessions', value: 11, detail: '26 simulated sessions in scope', format: 'number' },
      { label: 'Seat utilization', value: 0.82, detail: '318 enrolled / 386 seats', format: 'percent' },
      { label: 'Outcome completion', value: 0.88, detail: '280 of 318 outcomes finalized', format: 'percent' },
      { label: 'Inquiry conversion', value: 0.64, detail: '23 won / 36 closed inquiries', format: 'percent' },
    ],
    monthlyDelivery: [
      { key: '2026-04', label: 'Apr 26', sessions: 3, enrolled: 34, capacity: 48 },
      { key: '2026-05', label: 'May 26', sessions: 4, enrolled: 51, capacity: 62 },
      { key: '2026-06', label: 'Jun 26', sessions: 5, enrolled: 63, capacity: 72 },
      { key: '2026-07', label: 'Jul 26', sessions: 4, enrolled: 49, capacity: 58 },
      { key: '2026-08', label: 'Aug 26', sessions: 5, enrolled: 66, capacity: 78 },
      { key: '2026-09', label: 'Sep 26', sessions: 5, enrolled: 55, capacity: 68 },
    ],
    pipeline: [
      { key: 'draft', label: 'draft', count: 5, value: 310_000 },
      { key: 'pending_operations', label: 'pending operations', count: 4, value: 428_000 },
      { key: 'with_operations', label: 'with operations', count: 7, value: 790_000 },
      { key: 'fulfillment', label: 'fulfillment', count: 11, value: 1_036_000 },
      { key: 'completed', label: 'completed', count: 5, value: 660_000 },
    ],
    outcomes: [
      { key: 'completed', label: 'Outcomes complete', count: 280 },
      { key: 'pending', label: 'Outcomes pending', count: 38 },
      { key: 'waitlisted', label: 'Waitlisted', count: 14 },
      { key: 'certificates', label: 'Certificates issued', count: 244 },
    ],
    courses: [
      { id: 'sim-1', code: 'WHS-101', title: 'Workplace Safety Fundamentals', sessions: 8, enrolled: 112, capacity: 128, utilization: 0.875, completedOutcomes: 101, certificates: 93 },
      { id: 'sim-2', code: 'LDR-201', title: 'Frontline Leadership', sessions: 7, enrolled: 84, capacity: 98, utilization: 0.857, completedOutcomes: 76, certificates: 68 },
      { id: 'sim-3', code: 'QMS-110', title: 'Quality Management Essentials', sessions: 6, enrolled: 71, capacity: 90, utilization: 0.789, completedOutcomes: 61, certificates: 55 },
      { id: 'sim-4', code: 'TEC-301', title: 'Technical Trainer Certification', sessions: 5, enrolled: 51, capacity: 70, utilization: 0.729, completedOutcomes: 42, certificates: 28 },
    ],
    trainers: [
      { id: 'sim-t1', name: 'Maria Santos', sessions: 8, deliveryHours: 56, enrolled: 108, waitlisted: 6 },
      { id: 'sim-t2', name: 'Daniel Reyes', sessions: 7, deliveryHours: 49, enrolled: 86, waitlisted: 3 },
      { id: 'sim-t3', name: 'Patricia Lim', sessions: 6, deliveryHours: 42, enrolled: 72, waitlisted: 5 },
      { id: 'sim-t4', name: 'Roberto Cruz', sessions: 5, deliveryHours: 35, enrolled: 52, waitlisted: 0 },
    ],
    followUps: [
      { id: 'sim-s1', sessionNumber: 10021, course: 'Workplace Safety Fundamentals', startsAt: '2026-09-07T01:00:00Z', status: 'open', enrolled: 20, capacity: 20, waitlisted: 4, pendingOutcomes: 20 },
      { id: 'sim-s2', sessionNumber: 10022, course: 'Frontline Leadership', startsAt: '2026-09-12T01:00:00Z', status: 'scheduled', enrolled: 16, capacity: 16, waitlisted: 2, pendingOutcomes: 16 },
      { id: 'sim-s3', sessionNumber: 10018, course: 'Quality Management Essentials', startsAt: '2026-08-28T01:00:00Z', status: 'completed', enrolled: 18, capacity: 20, waitlisted: 0, pendingOutcomes: 3 },
    ],
    sourceCounts: { inquiries: 48, orders: 32, sessions: 26, participants: 332 },
  }
}
