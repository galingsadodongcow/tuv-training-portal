import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { Notice } from '@/components/ui/Notice'
import { currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { filterQueue, operationsQueue, QUEUE_FILTERS, queueCounts, type QueueFilter } from '@/features/sales/operationsQueue'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewOrderQueue } from '@/lib/permissions'

export const metadata = { title: 'Order queue' }

const PATH = '/order-queue'
type Query = Record<string, string | undefined>

const day = (dateKey: string | null) => dateKey ? formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set'

/**
 * The shared Operations queue. Every Operations person sees every order that Sales sent,
 * who holds it, how long it has waited, and what came back. Decisions are made on the order page.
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

  return (
    <AppShell profile={profile} active="order-queue">
      <div className="page-heading"><div>
        <p className="eyebrow">Operations</p>
        <h1>Order queue</h1>
        <p>{counts.all} waiting for acceptance: {counts.unassigned} in the shared queue, {counts.all - counts.unassigned} addressed to a person. {counts.overdue} with a start date that has passed. {counts.returned} returned to Sales. {counts.accepted} accepted.</p>
      </div></div>
      <Notice message={query.message} error={query.error} />
      <nav className="tabs" aria-label="Queue views">
        {(Object.keys(QUEUE_FILTERS) as QueueFilter[]).map((key) => (
          <Link key={key} href={key === 'all' ? PATH : `${PATH}?view=${key}`} className={key === view ? 'tab tab-active' : 'tab'} aria-current={key === view ? 'page' : undefined}>{QUEUE_FILTERS[key]} ({counts[key]})</Link>
        ))}
      </nav>
      <section className="workspace-section" aria-labelledby="queue-title">
        <div className="section-heading"><div>
          <h2 id="queue-title">{QUEUE_FILTERS[view]}</h2>
          <p>{view === 'returned' ? 'Sales holds these orders. They come back here when Sales sends them again.' : view === 'accepted' ? 'The named person holds the order. A colleague takes over on the order page, with a reason.' : 'Any Operations person accepts or returns a handoff. A handoff addressed to a colleague is taken over with a reason. The oldest handoff is first.'}</p>
        </div></div>
        {shown.length === 0 ? <EmptyState>{view === 'all' ? 'No order waits for acceptance.' : 'No order in this view.'}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table" aria-label={`Order queue, ${QUEUE_FILTERS[view]}`}><thead><tr>
            <th scope="col">Order</th><th scope="col">Customer</th><th scope="col">Sales owner</th><th scope="col">Requested start</th><th scope="col">{view === 'returned' ? 'Returned with' : 'Waiting'}</th><th scope="col">Held by</th><th scope="col">Action</th>
          </tr></thead><tbody>
            {shown.map((row) => (
              <tr key={row.order.id}>
                <td data-label="Order"><Link className="table-link code" href={`/sales/orders/${row.order.id}`}>{displayNumber('ORD', row.order.order_number)}</Link></td>
                <td data-label="Customer">{customerName.get(row.order.customer_id) ?? 'Customer'}</td>
                <td data-label="Sales owner">{profileName.get(row.order.sales_owner_id) ?? 'Sales'}</td>
                <td data-label="Requested start">{day(row.order.requested_start_date)}{row.startPassed ? <span className="cell-subtitle"><span className="workflow-status status-rejected">Start date passed</span></span> : null}</td>
                <td data-label={view === 'returned' ? 'Returned with' : 'Waiting'}>{row.group === 'returned' ? row.order.operations_note ?? 'No reason recorded' : row.group === 'accepted' ? <span className="capitalize">{row.order.status === 'fulfillment' ? 'In fulfillment' : 'Accepted'}</span> : row.waitingDays === null ? 'Not sent' : row.waitingDays === 0 ? 'Sent today' : `${row.waitingDays} day${row.waitingDays === 1 ? '' : 's'}`}</td>
                <td data-label="Held by">{row.group === 'returned' ? 'Sales' : row.holderId ? <>{profileName.get(row.holderId) ?? 'A colleague who is no longer active'}{row.mine ? <span className="cell-subtitle">You</span> : null}</> : <span className="workflow-status status-pending">Shared queue</span>}</td>
                <td data-label="Action" className="cell-action"><Link className="button button-secondary button-small" href={`/sales/orders/${row.order.id}`} aria-label={`${canAct && (row.group === 'unassigned' || row.group === 'addressed') ? 'Review handoff' : 'Open order'} ${displayNumber('ORD', row.order.order_number)}`}>{canAct && (row.group === 'unassigned' || row.group === 'addressed') ? 'Review handoff' : 'Open order'}</Link></td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </section>
    </AppShell>
  )
}
