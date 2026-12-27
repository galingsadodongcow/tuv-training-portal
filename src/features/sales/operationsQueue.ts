import type { SalesOrder } from './types'

/** Where an order stands for Operations. */
export type QueueGroup = 'unassigned' | 'addressed' | 'returned' | 'accepted'

export interface QueueRow {
  order: SalesOrder
  group: QueueGroup
  /** The person the handoff is addressed to, or the accepted owner. Null in the shared queue. */
  holderId: string | null
  /** Whole days since Sales sent the order. Null when it was never sent. */
  waitingDays: number | null
  /** The requested start date has passed and the order is not accepted yet, or not completed yet. */
  startPassed: boolean
  mine: boolean
}

export const QUEUE_GROUP_TEXT: Record<QueueGroup, string> = {
  unassigned: 'Shared queue, no named person',
  addressed: 'Addressed to a named person',
  returned: 'Returned to Sales',
  accepted: 'Accepted, in delivery',
}

function dayNumber(dateKey: string): number {
  return Math.floor(Date.parse(`${dateKey}T00:00:00Z`) / 86_400_000)
}

/** The Operations view of the orders: who holds each one, how long it has waited, and whether its start date has passed. */
export function operationsQueue(orders: SalesOrder[], today: string, sentDateKey: (iso: string) => string, profileId: string): QueueRow[] {
  const rows: QueueRow[] = []
  for (const order of orders) {
    const group: QueueGroup | null = order.status === 'pending_operations' ? (order.operations_target_id ? 'addressed' : 'unassigned')
      : order.status === 'returned' && order.handoff_sent_at ? 'returned'
        : order.status === 'with_operations' || order.status === 'fulfillment' ? 'accepted' : null
    if (!group) continue
    const holderId = group === 'accepted' ? order.operations_owner_id : group === 'addressed' ? order.operations_target_id : null
    rows.push({
      order, group, holderId,
      waitingDays: order.handoff_sent_at ? Math.max(0, dayNumber(today) - dayNumber(sentDateKey(order.handoff_sent_at))) : null,
      startPassed: group !== 'returned' && Boolean(order.requested_start_date) && (order.requested_start_date as string) < today,
      mine: holderId === profileId,
    })
  }
  // Oldest handoff first. An order that was never sent has no place in the queue.
  return rows.sort((left, right) => (right.waitingDays ?? -1) - (left.waitingDays ?? -1) || left.order.order_number - right.order.order_number)
}

export type QueueFilter = 'all' | 'unassigned' | 'mine' | 'others' | 'overdue' | 'returned' | 'accepted'

export const QUEUE_FILTERS: Record<QueueFilter, string> = {
  all: 'Waiting for acceptance',
  unassigned: 'Unassigned',
  mine: 'Mine',
  others: 'With colleagues',
  overdue: 'Start date passed',
  returned: 'Returned to Sales',
  accepted: 'Accepted',
}

export function filterQueue(rows: QueueRow[], filter: QueueFilter): QueueRow[] {
  switch (filter) {
    case 'unassigned': return rows.filter((row) => row.group === 'unassigned')
    case 'mine': return rows.filter((row) => row.mine)
    case 'others': return rows.filter((row) => (row.group === 'addressed' || row.group === 'accepted') && !row.mine)
    case 'overdue': return rows.filter((row) => row.startPassed)
    case 'returned': return rows.filter((row) => row.group === 'returned')
    case 'accepted': return rows.filter((row) => row.group === 'accepted')
    default: return rows.filter((row) => row.group === 'unassigned' || row.group === 'addressed')
  }
}

export function queueCounts(rows: QueueRow[]): Record<QueueFilter, number> {
  const counts = {} as Record<QueueFilter, number>
  for (const filter of Object.keys(QUEUE_FILTERS) as QueueFilter[]) counts[filter] = filterQueue(rows, filter).length
  return counts
}
