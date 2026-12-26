import Link from 'next/link'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { displayNumber } from './rules'
import type { CommercialWorkspace } from './types'

type Query = Record<string, string | undefined>

const QUOTATION_COLUMNS = ['quotation', 'customer', 'owner', 'discount', 'approval', 'status'] as const
const ORDER_COLUMNS = ['order', 'customer', 'owner', 'requested', 'status'] as const
const QUOTATION_OPEN = ['draft', 'sent']
const ORDER_CLOSED = ['completed', 'cancelled']
const words = (value: string) => value.replaceAll('_', ' ')

function SummaryLine({ path, query, label, items, current }: { path: string; query: Query; label: string; items: { status: string; label: string; value: number }[]; current: string }) {
  return (
    <nav className="summary-line" aria-label={label}>
      {items.map((item) => <Link key={item.label} href={listHref(path, query, { status: item.status || undefined, page: undefined })} className={`summary-item${current === item.status ? ' summary-item-active' : ''}`} aria-current={current === item.status ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>)}
    </nav>
  )
}

/** Quotations: open ones first in view, search by number, customer or owner. */
export function QuotationList({ path, query, keep, workspace }: { path: string; query: Query; keep: Query; workspace: CommercialWorkspace }) {
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const state = readListState(query, QUOTATION_COLUMNS, { sort: 'quotation', dir: 'desc' })
  const search = query.q?.trim().toLowerCase() ?? ''
  const status = query.status ?? ''
  const all = { ...keep, ...query }
  const matching = workspace.quotations.filter((item) => {
    if (search && ![displayNumber('Q', item.quotation_number), customerName.get(item.customer_id), profileName.get(item.owner_id)].some((value) => value?.toLowerCase().includes(search))) return false
    if (!status) return QUOTATION_OPEN.includes(item.status)
    if (status === 'all') return true
    if (status === 'pending') return item.approval_status === 'pending'
    return item.status === status
  })
  const page = pageRows(sortRows(matching, (item) => {
    if (state.sort === 'customer') return customerName.get(item.customer_id)
    if (state.sort === 'owner') return profileName.get(item.owner_id)
    if (state.sort === 'discount') return Number(item.discount_percent)
    if (state.sort === 'approval') return item.approval_status
    if (state.sort === 'status') return item.status
    return item.quotation_number
  }, state.dir), state.page)
  const sortProps = { path, query: all, state }
  return (
    <>
      <SummaryLine path={path} query={all} label="Quotation counts" current={status} items={[
        { status: '', label: 'Open', value: workspace.quotations.filter((item) => QUOTATION_OPEN.includes(item.status)).length },
        { status: 'pending', label: 'Awaiting discount approval', value: workspace.quotations.filter((item) => item.approval_status === 'pending').length },
        { status: 'accepted', label: 'Accepted', value: workspace.quotations.filter((item) => item.status === 'accepted').length },
        { status: 'all', label: 'All', value: workspace.quotations.length },
      ]} />
      <AutoFilters path={path} keep={{ ...keep, sort: query.sort, dir: query.dir }} label="Find quotations">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, customer, owner" /></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Open</option><option value="draft">Draft</option><option value="sent">Sent</option><option value="pending">Awaiting discount approval</option><option value="accepted">Accepted</option><option value="declined">Declined</option><option value="expired">Expired</option><option value="all">All</option></select></label>
        {search || status ? <Link className="button button-secondary" href={listHref(path, { ...keep, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{workspace.quotations.length === 0 ? 'Create a quote from a qualified inquiry.' : 'No quotations match this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table"><thead><tr>
          <SortHeader {...sortProps} column="quotation">Quotation</SortHeader>
          <SortHeader {...sortProps} column="customer">Customer</SortHeader>
          <SortHeader {...sortProps} column="owner">Owner</SortHeader>
          <SortHeader {...sortProps} column="discount">Discount</SortHeader>
          <SortHeader {...sortProps} column="approval">Approval</SortHeader>
          <SortHeader {...sortProps} column="status">Status</SortHeader>
        </tr></thead><tbody>{page.rows.map((quotation) => <tr key={quotation.id}>
          <td data-label="Quotation"><Link className="code table-link" href={`/sales/quotes/${quotation.id}`}>{displayNumber('Q', quotation.quotation_number)}</Link></td>
          <td data-label="Customer">{customerName.get(quotation.customer_id)}</td>
          <td data-label="Owner">{profileName.get(quotation.owner_id) ?? '—'}</td>
          <td data-label="Discount">{Number(quotation.discount_percent)}%</td>
          <td data-label="Approval"><span className={`workflow-status status-${quotation.approval_status}`}>{words(quotation.approval_status)}</span></td>
          <td data-label="Status"><span className={`workflow-status status-${quotation.status}`}>{quotation.status}</span></td>
        </tr>)}</tbody></table></div>
      )}
      <Pager path={path} query={all} page={page} noun="quotations" />
    </>
  )
}

/** Orders: active ones in view, search by number, customer or owner. */
export function OrderList({ path, query, keep, workspace }: { path: string; query: Query; keep: Query; workspace: CommercialWorkspace }) {
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const state = readListState(query, ORDER_COLUMNS, { sort: 'order', dir: 'desc' })
  const search = query.q?.trim().toLowerCase() ?? ''
  const status = query.status ?? ''
  const all = { ...keep, ...query }
  const active = workspace.orders.filter((item) => !ORDER_CLOSED.includes(item.status))
  const matching = workspace.orders.filter((item) => {
    if (search && ![displayNumber('ORD', item.order_number), customerName.get(item.customer_id), profileName.get(item.sales_owner_id)].some((value) => value?.toLowerCase().includes(search))) return false
    if (!status) return !ORDER_CLOSED.includes(item.status)
    return status === 'all' || item.status === status
  })
  const page = pageRows(sortRows(matching, (item) => {
    if (state.sort === 'customer') return customerName.get(item.customer_id)
    if (state.sort === 'owner') return profileName.get(item.sales_owner_id)
    if (state.sort === 'requested') return item.requested_start_date
    if (state.sort === 'status') return item.status
    return item.order_number
  }, state.dir), state.page)
  const sortProps = { path, query: all, state }
  return (
    <>
      <SummaryLine path={path} query={all} label="Order counts" current={status} items={[
        { status: '', label: 'Active', value: active.length },
        { status: 'draft', label: 'To prepare', value: workspace.orders.filter((item) => item.status === 'draft').length },
        { status: 'returned', label: 'Returned by Operations', value: workspace.orders.filter((item) => item.status === 'returned').length },
        { status: 'all', label: 'All', value: workspace.orders.length },
      ]} />
      <AutoFilters path={path} keep={{ ...keep, sort: query.sort, dir: query.dir }} label="Find orders">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, customer, owner" /></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Active</option><option value="draft">Draft</option><option value="pending_operations">Pending operations</option><option value="returned">Returned</option><option value="with_operations">With operations</option><option value="fulfillment">Fulfillment</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="all">All</option></select></label>
        {search || status ? <Link className="button button-secondary" href={listHref(path, { ...keep, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{workspace.orders.length === 0 ? 'Accept a quotation, then convert it to an order.' : 'No orders match this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table"><thead><tr>
          <SortHeader {...sortProps} column="order">Order</SortHeader>
          <SortHeader {...sortProps} column="customer">Customer</SortHeader>
          <SortHeader {...sortProps} column="owner">Sales owner</SortHeader>
          <SortHeader {...sortProps} column="requested">Requested start</SortHeader>
          <SortHeader {...sortProps} column="status">Status</SortHeader>
        </tr></thead><tbody>{page.rows.map((order) => <tr key={order.id}>
          <td data-label="Order"><Link className="code table-link" href={`/sales/orders/${order.id}`}>{displayNumber('ORD', order.order_number)}</Link></td>
          <td data-label="Customer">{customerName.get(order.customer_id)}</td>
          <td data-label="Sales owner">{profileName.get(order.sales_owner_id) ?? '—'}</td>
          <td data-label="Requested start">{order.requested_start_date ?? 'Not set'}</td>
          <td data-label="Status"><span className={`workflow-status status-${order.status}`}>{words(order.status)}</span></td>
        </tr>)}</tbody></table></div>
      )}
      <Pager path={path} query={all} page={page} noun="orders" />
    </>
  )
}
