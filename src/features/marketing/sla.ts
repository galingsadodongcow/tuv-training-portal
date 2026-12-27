/**
 * Service levels for Marketing requests, in Philippine business days. Weekends never count.
 * Other non-working days come from the list an administrator keeps. The portal holds no holiday calendar of its own.
 */
export type MarketingPriority = 'critical' | 'high' | 'normal' | 'low'

export const PRIORITY_LABELS: Record<MarketingPriority, string> = { critical: 'Critical', high: 'High', normal: 'Normal', low: 'Low' }
export const PRIORITY_ORDER: MarketingPriority[] = ['critical', 'high', 'normal', 'low']
/** Business days after the request date, as approved on 27 December 2026. Critical is due the same business day. Marketing settings may hold other values. */
export const SERVICE_DAYS: Record<MarketingPriority, number> = { critical: 0, high: 1, normal: 3, low: 5 }
export const SERVICE_TEXT: Record<MarketingPriority, string> = { critical: 'same business day', high: '1 business day', normal: '3 business days', low: '5 business days' }

const weekday = (dateKey: string) => new Date(`${dateKey}T00:00:00Z`).getUTCDay()
const next = (dateKey: string) => new Date(Date.parse(`${dateKey}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

export function isBusinessDay(dateKey: string, nonWorkingDays: ReadonlySet<string> = new Set()): boolean {
  const day = weekday(dateKey)
  return day !== 0 && day !== 6 && !nonWorkingDays.has(dateKey)
}

/** The due date for a priority, from the request date. A request made on a non-working day starts on the next business day. */
export function serviceDueDate(priority: MarketingPriority, from: string, nonWorkingDays: ReadonlySet<string> = new Set(), serviceDays: Record<MarketingPriority, number> = SERVICE_DAYS): string {
  let day = from
  while (!isBusinessDay(day, nonWorkingDays)) day = next(day)
  for (let left = serviceDays[priority]; left > 0;) {
    day = next(day)
    if (isBusinessDay(day, nonWorkingDays)) left -= 1
  }
  return day
}

export type DueGroup = 'overdue' | 'today' | 'week' | 'later'

/** Where an open request stands against today. "week" is the next seven calendar days. */
export function dueGroup(dueOn: string, today: string): DueGroup {
  if (dueOn < today) return 'overdue'
  if (dueOn === today) return 'today'
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
  return dueOn <= limit ? 'week' : 'later'
}
