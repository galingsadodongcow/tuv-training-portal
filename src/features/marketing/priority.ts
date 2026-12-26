/**
 * Promotion and capacity indicators for a public session, by the thresholds the project owner approved
 * on 27 December 2026. Each indicator stands on its own: a session has an urgency, a capacity status,
 * a waitlist flag, a go or no-go state and a publication state at the same time.
 */
export interface PromotionThresholds {
  /** Days before start. Above `promotionTo` a session below minimum is only scheduled. */
  promotionTo: number
  priorityTo: number
  criticalTo: number
  reviewTo: number
  /** Share of capacity, in percent. */
  nearlyFull: number
  lastSeats: number
}

export const DEFAULT_THRESHOLDS: PromotionThresholds = { promotionTo: 60, priorityTo: 30, criticalTo: 14, reviewTo: 7, nearlyFull: 80, lastSeats: 90 }

export type PromotionUrgency = 'configuration' | 'minimum_achieved' | 'scheduled' | 'promotion_required' | 'priority_promotion' | 'critical_enrollment' | 'go_no_go_review' | 'started'
export type CapacityStatus = 'configuration' | 'available' | 'nearly_full' | 'last_seats' | 'fully_booked'

export const URGENCY_LABELS: Record<PromotionUrgency, string> = {
  configuration: 'Check setup',
  minimum_achieved: 'Minimum achieved',
  scheduled: 'Scheduled',
  promotion_required: 'Promotion required',
  priority_promotion: 'Priority promotion',
  critical_enrollment: 'Critical enrollment',
  go_no_go_review: 'Go/No-Go review',
  started: 'Started',
}

export const CAPACITY_LABELS: Record<CapacityStatus, string> = {
  configuration: 'Check setup',
  available: 'Available',
  nearly_full: 'Nearly full',
  last_seats: 'Last seats',
  fully_booked: 'Fully booked',
}

/** Most urgent first. Used to sort and to pick what the overview shows. */
export const URGENCY_ORDER: PromotionUrgency[] = ['go_no_go_review', 'critical_enrollment', 'priority_promotion', 'promotion_required', 'configuration', 'scheduled', 'minimum_achieved', 'started']
export const PROMOTION_QUEUE: PromotionUrgency[] = ['go_no_go_review', 'critical_enrollment', 'priority_promotion', 'promotion_required']

export interface PromotionInput {
  confirmed: number
  waitlisted: number
  minimum: number
  capacity: number
  /** Whole days from today to the start date, in the Philippine business calendar. */
  days: number
}

export interface PromotionIndicators {
  urgency: PromotionUrgency
  capacity: CapacityStatus
  waitlist: boolean
  /** Confirmed seats as a share of capacity, 0 to 100. Null when the capacity is not usable. */
  percent: number | null
  /** Confirmed seats still missing to reach the minimum. */
  needed: number
  /** One sentence per indicator, with the numbers used. */
  why: { urgency: string; capacity: string; waitlist: string }
}

const people = (count: number) => `${count} ${count === 1 ? 'seat' : 'seats'}`

/** A minimum or capacity the rules cannot use: missing, not whole, below one, or a minimum above the capacity. */
export function configurationFault(minimum: number, capacity: number): string | null {
  if (!Number.isInteger(capacity) || capacity < 1) return 'The session has no usable capacity.'
  if (!Number.isInteger(minimum) || minimum < 1) return 'The session has no usable minimum.'
  if (minimum > capacity) return `The minimum (${minimum}) is above the capacity (${capacity}).`
  return null
}

export function promotionIndicators(input: PromotionInput, thresholds: PromotionThresholds = DEFAULT_THRESHOLDS): PromotionIndicators {
  const fault = configurationFault(input.minimum, input.capacity)
  const waitlist = input.waitlisted > 0
  const waitlistWhy = waitlist ? `${people(input.waitlisted)} on the waitlist.` : 'Nobody is on the waitlist.'
  if (fault) {
    return { urgency: 'configuration', capacity: 'configuration', waitlist, percent: null, needed: 0, why: { urgency: `${fault} Operations sets these on the session.`, capacity: fault, waitlist: waitlistWhy } }
  }
  const needed = Math.max(0, input.minimum - input.confirmed)
  const share = (input.confirmed / input.capacity) * 100
  const percent = Math.min(100, Math.round(share))
  const capacity: CapacityStatus = input.confirmed >= input.capacity ? 'fully_booked' : share >= thresholds.lastSeats ? 'last_seats' : share >= thresholds.nearlyFull ? 'nearly_full' : 'available'
  const seats = `${input.confirmed} of ${input.capacity} seats confirmed (${percent}%).`
  const capacityWhy = capacity === 'fully_booked' ? `${seats} No seat is left.`
    : capacity === 'last_seats' ? `${seats} At or above ${thresholds.lastSeats}%.`
    : capacity === 'nearly_full' ? `${seats} At or above ${thresholds.nearlyFull}% and below ${thresholds.lastSeats}%.`
    : `${seats} Below ${thresholds.nearlyFull}%.`

  let urgency: PromotionUrgency
  let urgencyWhy: string
  const gap = `${input.confirmed} confirmed against a minimum of ${input.minimum}, ${needed} more needed.`
  const when = input.days === 0 ? 'Starts today.' : input.days === 1 ? 'Starts tomorrow.' : `Starts in ${input.days} days.`
  if (needed === 0) {
    urgency = 'minimum_achieved'
    urgencyWhy = `${input.confirmed} confirmed against a minimum of ${input.minimum}.`
  } else if (input.days < 0) {
    urgency = 'started'
    urgencyWhy = `The session has started. ${gap}`
  } else if (input.days > thresholds.promotionTo) {
    urgency = 'scheduled'
    urgencyWhy = `${when} More than ${thresholds.promotionTo} days away. ${gap}`
  } else if (input.days > thresholds.priorityTo) {
    urgency = 'promotion_required'
    urgencyWhy = `${when} Between ${thresholds.priorityTo + 1} and ${thresholds.promotionTo} days. ${gap}`
  } else if (input.days > thresholds.criticalTo) {
    urgency = 'priority_promotion'
    urgencyWhy = `${when} Between ${thresholds.criticalTo + 1} and ${thresholds.priorityTo} days. ${gap}`
  } else if (input.days > thresholds.reviewTo) {
    urgency = 'critical_enrollment'
    urgencyWhy = `${when} Between ${thresholds.reviewTo + 1} and ${thresholds.criticalTo} days. ${gap}`
  } else {
    urgency = 'go_no_go_review'
    urgencyWhy = `${when} ${thresholds.reviewTo} days or fewer. ${gap} Operations decides go or no-go.`
  }
  return { urgency, capacity, waitlist, percent, needed, why: { urgency: urgencyWhy, capacity: capacityWhy, waitlist: waitlistWhy } }
}
