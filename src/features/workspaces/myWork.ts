/** One line of My Work: what needs attention, why, who holds the next step, when, and where to do it. */
export interface WorkItem {
  id: string
  queue: WorkQueue
  /** The record as the person knows it: a number, a course, a count of records. */
  what: string
  /** Customer, course or other context under the record. */
  context: string | null
  why: string
  /** Who holds the next step. */
  owner: string
  /** Date key of the deadline, when the record has one. */
  due: string | null
  /** The moment the work came in, as far as the record holds it: recorded, sent, released, or the last training day. A line for many records has none. */
  since: string | null
  /** Label of the link that opens the place where the work is done. */
  action: string
  href: string
  /** The work needs the fields of the full page, so the action goes straight there and not to the panel. */
  onPage?: boolean
  /** The next step is with someone else. The person only follows it. */
  waiting: boolean
}

export const WORK_QUEUES = {
  leads: 'Leads without an owner',
  sales: 'Returned orders and follow-ups',
  quotations: 'Quotations and orders to finish',
  bids: 'RFQ and RFP responses',
  handoffs: 'Handoffs to decide',
  delivery: 'Delivery',
  pnl: 'PnL to confirm',
  evaluations: 'Evaluations',
  marketing: 'Marketing',
  setup: 'Setup gaps',
  approvals: 'With a Manager',
  fulfillment: 'Orders with Operations',
} as const
export type WorkQueue = keyof typeof WORK_QUEUES

export const WORK_WHEN = { overdue: 'Overdue', today: 'Due today', upcoming: 'Upcoming', undated: 'No due date' } as const
export type WorkWhen = keyof typeof WORK_WHEN

export function workWhen(item: Pick<WorkItem, 'due'>, today: string): WorkWhen {
  if (!item.due) return 'undated'
  return item.due < today ? 'overdue' : item.due === today ? 'today' : 'upcoming'
}

const WHEN_ORDER: Record<WorkWhen, number> = { overdue: 0, today: 1, upcoming: 2, undated: 3 }

/** Columns the work list sorts by. */
export const WORK_COLUMNS = ['due', 'since', 'record', 'owner'] as const
export type WorkColumn = (typeof WORK_COLUMNS)[number]
export const WORK_ORDERS = [['due.asc', 'Most urgent first'], ['since.desc', 'Newest first'], ['since.asc', 'Oldest first']] as const

/** The value of a line in a column. Due dates count up, so overdue lines come before today and later ones. */
export function workValue(item: Pick<WorkItem, 'due' | 'since' | 'what' | 'owner'>, column: WorkColumn): string | null {
  return column === 'since' ? item.since : column === 'record' ? item.what : column === 'owner' ? item.owner : item.due
}

/** Overdue first, then by due date. Items without a date keep the order they were built in. */
export function sortWork<Item extends Pick<WorkItem, 'due'>>(items: Item[], today: string): Item[] {
  return items.map((item, index) => ({ item, index, when: WHEN_ORDER[workWhen(item, today)] }))
    .sort((a, b) => a.when - b.when || (a.item.due ?? '').localeCompare(b.item.due ?? '') || a.index - b.index)
    .map((entry) => entry.item)
}

export interface WorkFilter { queue?: string; when?: string; search?: string }

export function filterWork(items: WorkItem[], filter: WorkFilter, today: string): WorkItem[] {
  const needle = filter.search?.trim().toLowerCase() ?? ''
  return items.filter((item) => (!filter.queue || item.queue === filter.queue)
    && (!filter.when || workWhen(item, today) === filter.when)
    && (!needle || [item.what, item.context, item.why, item.owner, WORK_QUEUES[item.queue]].some((value) => value?.toLowerCase().includes(needle))))
}

export function workCounts(items: WorkItem[], today: string): { when: Record<WorkWhen, number>; queue: Partial<Record<WorkQueue, number>> } {
  const when: Record<WorkWhen, number> = { overdue: 0, today: 0, upcoming: 0, undated: 0 }
  const queue: Partial<Record<WorkQueue, number>> = {}
  for (const item of items) {
    when[workWhen(item, today)] += 1
    queue[item.queue] = (queue[item.queue] ?? 0) + 1
  }
  return { when, queue }
}

/** Many records with the same gap become one line with a count, so a long list cannot bury the rest. */
export function groupedLine(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`
}
