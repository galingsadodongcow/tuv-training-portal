import Link from 'next/link'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { ExportLink } from '@/components/ui/ExportLink'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { listHref } from '@/lib/listState'
import { formatCalendarDay } from '@/features/delivery/calendar'
import { OpenButton } from '@/features/records/OpenButton'
import { displayNumber } from './rules'
import { ORDER_ORDERS, QUOTATION_ORDERS, type OrderListData, type QuotationListData } from './listQueries'

type Query = Record<string, string | undefined>

const words = (value: string) => value.replaceAll('_', ' ')
const shortDay = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })
/** The end date of an offer matters until the customer answers. */
const OPEN_QUOTATION = ['draft', 'sent', 'expired']

function SummaryLine({ path, query, label, items, current }: { path: string; query: Query; label: string; items: { status: string; label: string; value: number }[]; current: string }) {
  return (
    <nav className="summary-line" aria-label={label}>
      {items.map((item) => <Link key={item.label} href={listHref(path, query, { status: item.status || undefined, page: undefined })} className={`summary-item${current === item.status ? ' summary-item-active' : ''}`} aria-current={current === item.status ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>)}
    </nav>
  )
}

/** Quotations: open ones first in view, search by number, customer or owner. */
export function QuotationList({ path, query, keep, data }: { path: string; query: Query; keep: Query; data: QuotationListData }) {
  const { page, counts, state } = data
  const search = query.q?.trim() ?? ''
  const status = query.status ?? ''
  const all = { ...keep, ...query }
  const sortProps = { path, query: all, state }
  return (
    <>
      <SummaryLine path={path} query={all} label="Quotation counts" current={status} items={[
        { status: '', label: 'Open', value: counts.open },
        { status: 'pending', label: 'Awaiting discount approval', value: counts.pending },
        { status: 'accepted', label: 'Accepted', value: counts.accepted },
        { status: 'all', label: 'All', value: counts.all },
      ]} />
      <AutoFilters path={path} keep={keep} label="Find quotations">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, customer, owner" /></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Open</option><option value="draft">Draft</option><option value="sent">Sent</option><option value="pending">Awaiting discount approval</option><option value="accepted">Accepted</option><option value="declined">Declined</option><option value="expired">Expired</option><option value="all">All</option></select></label>
        <SortSelect state={state} usual="quotation.desc" choices={QUOTATION_ORDERS} />
        {search || status ? <Link className="button button-secondary" href={listHref(path, { ...keep, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        <ExportLink kind="quotations" query={query} total={page.total} />
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{counts.all === 0 ? 'Create a quote from a qualified inquiry.' : 'No quotations match this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table record-table" aria-label="Quotations"><thead><tr>
          <th scope="col"><span className="sr-only">Show</span></th>
          <SortHeader {...sortProps} column="quotation" kind="date">Quotation</SortHeader>
          <SortHeader {...sortProps} column="customer">Customer</SortHeader>
          <SortHeader {...sortProps} column="owner">Owner</SortHeader>
          <SortHeader {...sortProps} column="discount" kind="number" className="col-extra">Below list</SortHeader>
          <SortHeader {...sortProps} column="approval">Approval</SortHeader>
          <SortHeader {...sortProps} column="status">Status</SortHeader>
        </tr></thead><tbody>{page.rows.map((quotation) => <tr key={quotation.id} data-open={`quote:${quotation.id}`}>
          <td className="cell-open"><OpenButton open={`quote:${quotation.id}`} label={displayNumber('Q', quotation.quotation_number)} /></td>
          <td data-label="Quotation"><Link className="code table-link" href={`/sales/quotes/${quotation.id}`}>{displayNumber('Q', quotation.quotation_number)}</Link></td>
          <td data-label="Customer">{quotation.customer_name}</td>
          <td data-label="Owner">{quotation.owner_name ?? '—'}</td>
          <td data-label="Below list" className="col-extra">{Number(quotation.effective_discount_percent ?? quotation.discount_percent)}%</td>
          <td data-label="Approval"><span className={`workflow-status status-${quotation.approval_status}`}>{words(quotation.approval_status)}</span></td>
          <td data-label="Status"><span className={`workflow-status status-${quotation.status}`}>{quotation.status}</span>{quotation.valid_until && OPEN_QUOTATION.includes(quotation.status) ? <span className="cell-subtitle">{quotation.status === 'expired' ? 'Ended' : 'Valid until'} {shortDay(quotation.valid_until)}</span> : null}</td>
        </tr>)}</tbody></table></div>
      )}
      <Pager path={path} query={all} page={page} noun="quotations" />
    </>
  )
}

/** Orders: active ones in view, search by number, customer or owner. */
export function OrderList({ path, query, keep, data }: { path: string; query: Query; keep: Query; data: OrderListData }) {
  const { page, counts, state } = data
  const search = query.q?.trim() ?? ''
  const status = query.status ?? ''
  const all = { ...keep, ...query }
  const sortProps = { path, query: all, state }
  return (
    <>
      <SummaryLine path={path} query={all} label="Order counts" current={status} items={[
        { status: '', label: 'Active', value: counts.active },
        { status: 'draft', label: 'To prepare', value: counts.draft },
        { status: 'returned', label: 'Returned by Operations', value: counts.returned },
        { status: 'all', label: 'All', value: counts.all },
      ]} />
      <AutoFilters path={path} keep={keep} label="Find orders">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, customer, owner" /></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Active</option><option value="draft">Draft</option><option value="pending_operations">Pending operations</option><option value="returned">Returned</option><option value="with_operations">With operations</option><option value="fulfillment">Fulfillment</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="all">All</option></select></label>
        <SortSelect state={state} usual="order.desc" choices={ORDER_ORDERS} />
        {search || status ? <Link className="button button-secondary" href={listHref(path, { ...keep, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        <ExportLink kind="orders" query={query} total={page.total} />
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{counts.all === 0 ? 'Accept a quotation, then convert it to an order.' : 'No orders match this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table record-table" aria-label="Orders"><thead><tr>
          <th scope="col"><span className="sr-only">Show</span></th>
          <SortHeader {...sortProps} column="order" kind="date">Order</SortHeader>
          <SortHeader {...sortProps} column="customer">Customer</SortHeader>
          <SortHeader {...sortProps} column="owner">Sales owner</SortHeader>
          <SortHeader {...sortProps} column="requested" kind="due">Requested start</SortHeader>
          <SortHeader {...sortProps} column="status">Status</SortHeader>
        </tr></thead><tbody>{page.rows.map((order) => <tr key={order.id} data-open={`order:${order.id}`}>
          <td className="cell-open"><OpenButton open={`order:${order.id}`} label={displayNumber('ORD', order.order_number)} /></td>
          <td data-label="Order"><Link className="code table-link" href={`/sales/orders/${order.id}`}>{displayNumber('ORD', order.order_number)}</Link></td>
          <td data-label="Customer">{order.customer_name}</td>
          <td data-label="Sales owner">{order.owner_name ?? '—'}</td>
          <td data-label="Requested start" className="cell-nowrap">{order.requested_start_date ? shortDay(order.requested_start_date) : <span className="muted">Not set</span>}</td>
          <td data-label="Status"><span className={`workflow-status status-${order.status}`}>{words(order.status)}</span></td>
        </tr>)}</tbody></table></div>
      )}
      <Pager path={path} query={all} page={page} noun="orders" />
    </>
  )
}
