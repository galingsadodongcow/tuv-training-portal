import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { FocusBox } from '@/components/ui/FocusBox'
import { Notice } from '@/components/ui/Notice'
import { SortTable, type SortColumn } from '@/components/ui/SortTable'
import { currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { filterQueue, operationsQueue, QUEUE_FILTERS, queueCounts, type QueueFilter } from '@/features/sales/operationsQueue'
import { OpenButton } from '@/features/records/OpenButton'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewOrderQueue } from '@/lib/permissions'

export const metadata = { title: 'Order queue' }

const PATH = '/order-queue'
type Query = Record<string, string | undefined>
/** Age counts from the moment Sales sent the order. The most urgent order is the one with the earliest requested start. */
// The column shows the days an order waits, so the longest wait is the highest value.
const ORDERS = [['waited.desc', 'Oldest first'], ['waited.asc', 'Newest first'], ['start.asc', 'Most urgent first']] as const

const day = (dateKey: string | null) => dateKey ? formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set'

/**
 * The shared Operations queue. Every Operations person sees every order that Sales sent,
 * who holds it, how long it has waited, and what came back. Decisions are made in the panel beside the list, or on the order page.
 */
export default async function OrderQueuePage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewOrderQueue(profile.role)) redirect('/?refused=1')
  const [query, workspace] = await Promise.all([searchParams, getCommercialWorkspace('customers', 'orders', 'profiles')])
  const today = currentManilaDate()
  const rows = operationsQueue(workspace.orders, today, manilaDateKey, profile.id)
  const counts = queueCounts(rows)
  const view: QueueFilter = query.view && query.view in QUEUE_FILTERS ? query.view as QueueFilter : 'all'
  const shown = filterQueue(rows, view)
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const canAct = profile.role === 'operations' || profile.role === 'administrator'

  const decides = (row: (typeof rows)[number]) => canAct && (row.group === 'unassigned' || row.group === 'addressed')
  const waited = (days: number | null) => days === null ? 'Not sent' : days === 0 ? 'Sent today' : `${days} day${days === 1 ? '' : 's'}`
  // The oldest handoff this person decides without taking it from a colleague.
  const first = rows.find((row) => decides(row) && (row.group === 'unassigned' || row.mine))
  const note = view === 'returned' ? 'Sales holds these orders. They come back here when Sales sends them again.' : view === 'accepted' ? 'The named person holds the order. A colleague takes over on the order page, with a reason.' : 'A handoff addressed to a colleague needs a reason to take over.'

  const columns: SortColumn[] = [
    { label: <span className="sr-only">Show</span> }, { label: 'Order', sort: 'order', kind: 'number' }, { label: 'Customer', sort: 'customer' }, { label: 'Sales owner', sort: 'owner', className: 'col-extra' },
    { label: 'Requested start', sort: 'start', kind: 'due' }, view === 'returned' ? { label: 'Returned with' } : { label: 'Waiting', sort: 'waited', kind: 'number' }, { label: 'Held by', sort: 'holder' }, { label: 'Action', className: 'col-extra' },
  ]

  return (
    <AppShell profile={profile} active="order-queue">
      <div className="page-heading"><div>
        <h1>Order queue</h1>
        <p>Orders that Sales sent to Operations.{counts.overdue ? ` ${counts.overdue} with a start date that has passed.` : ''}</p>
      </div></div>
      <Notice message={query.message} error={query.error} />
      <FocusBox
        label="Queue views"
        figures={(Object.keys(QUEUE_FILTERS) as QueueFilter[]).map((key) => ({ key, label: QUEUE_FILTERS[key], value: counts[key], href: key === 'all' ? PATH : `${PATH}?view=${key}`, current: key === view }))}
        first={first ? {
          title: 'Decide first', what: displayNumber('ORD', first.order.order_number), context: customerName.get(first.order.customer_id),
          why: `Waiting: ${waited(first.waitingDays).toLowerCase()}. Requested start: ${day(first.order.requested_start_date)}.`,
          action: 'Review handoff', href: `/sales/orders/${first.order.id}`, open: `order:${first.order.id}`,
        } : undefined}
      />
      <section className="workspace-section" aria-labelledby="queue-title">
        <h2 id="queue-title" className="sr-only">{QUEUE_FILTERS[view]}</h2>
        {shown.length === 0 ? <EmptyState>{view === 'all' ? 'No order waits for acceptance.' : 'No order in this view.'}</EmptyState> : (
          <SortTable name="order-queue" label={`Order queue, ${QUEUE_FILTERS[view]}`} className="stack-table record-table" columns={columns} usual="waited.desc" choices={ORDERS} extra={{ waited: 'number' }} rows={shown.map((row) => ({
            id: row.order.id, sort: { order: row.order.order_number, customer: customerName.get(row.order.customer_id), owner: profileName.get(row.order.sales_owner_id), start: row.order.requested_start_date, waited: row.order.handoff_sent_at ? -Date.parse(row.order.handoff_sent_at) : null, holder: row.holderId ? profileName.get(row.holderId) : null }, row: (
              <tr key={row.order.id} data-open={`order:${row.order.id}`}>
                <td className="cell-open"><OpenButton open={`order:${row.order.id}`} label={displayNumber('ORD', row.order.order_number)} /></td>
                <td data-label="Order"><Link className="table-link code" href={`/sales/orders/${row.order.id}`}>{displayNumber('ORD', row.order.order_number)}</Link></td>
                <td data-label="Customer">{customerName.get(row.order.customer_id) ?? 'Customer'}</td>
                <td data-label="Sales owner" className="col-extra">{profileName.get(row.order.sales_owner_id) ?? 'Sales'}</td>
                <td data-label="Requested start">{day(row.order.requested_start_date)}{row.startPassed ? <span className="cell-subtitle"><span className="workflow-status status-rejected">Start date passed</span></span> : null}</td>
                <td data-label={view === 'returned' ? 'Returned with' : 'Waiting'}>{row.group === 'returned' ? row.order.operations_note ?? 'No reason recorded' : row.group === 'accepted' ? <span className="capitalize">{row.order.status === 'fulfillment' ? 'In fulfillment' : 'Accepted'}</span> : waited(row.waitingDays)}</td>
                <td data-label="Held by">{row.group === 'returned' ? 'Sales' : row.holderId ? <>{profileName.get(row.holderId) ?? 'A colleague who is no longer active'}{row.mine ? <span className="cell-subtitle">You</span> : null}</> : <span className="workflow-status status-pending">Shared queue</span>}</td>
                <td data-label="Action" className="cell-action col-extra"><Link className="button button-secondary button-small" href={`/sales/orders/${row.order.id}`} data-open={`order:${row.order.id}`} aria-label={`${decides(row) ? 'Review handoff' : 'Open order'} ${displayNumber('ORD', row.order.order_number)}`}>{decides(row) ? 'Review handoff' : 'Open order'}</Link></td>
              </tr>
            ) }))} />
        )}
        <p className="list-note">{note}</p>
      </section>
    </AppShell>
  )
}
