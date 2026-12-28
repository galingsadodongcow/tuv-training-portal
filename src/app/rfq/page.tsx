import { currentManilaDate } from '@/features/delivery/calendar'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { createBidAction } from '@/features/bids/actions'
import { getBidRequests } from '@/features/bids/queries'
import { DueDateField } from '@/features/bids/DueDateField'
import { BID_STATUS_LABELS, displayBidNumber, dueLabel, isAwaitingSubmission, isOpenBid, winRate } from '@/features/bids/rules'
import type { BidRequest } from '@/features/bids/types'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canManageLead, canViewBids, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'RFQ and RFP' }

const COLUMNS = ['request', 'customer', 'owner', 'due', 'amount', 'status', 'urgent'] as const
const ORDERS = [['due.asc', 'Earliest due date first'], ['urgent.asc', 'Most urgent first'], ['request.desc', 'Newest first'], ['request.asc', 'Oldest first'], ['amount.desc', 'Highest amount first']] as const
const money = (amount: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(amount)

type Search = { message?: string; error?: string; new?: string; q?: string; status?: string; sort?: string; dir?: string; page?: string }

export default async function BidsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewBids(profile.role)) redirect('/?refused=1')
  const [workspace, bids, params] = await Promise.all([getCommercialWorkspace('customers', 'inquiries', 'profiles'), getBidRequests(), searchParams])
  const { message, error, new: askedNew, ...query } = params
  const today = currentManilaDate()
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const inquiryById = new Map(workspace.inquiries.map((item) => [item.id, item]))
  const taken = new Set(bids.map((item) => item.inquiry_id))
  const available = workspace.inquiries.filter((item) => item.owner_id && canManageLead(profile, item.owner_id) && !['won', 'lost'].includes(item.status) && !taken.has(item.id))
  const maySell = canWriteSales(profile)
  const showNew = maySell && askedNew === '1'
  const customerOf = (bid: BidRequest) => { const inquiry = inquiryById.get(bid.inquiry_id); return inquiry ? customerName.get(inquiry.customer_id) : undefined }
  const ownerOf = (bid: BidRequest) => { const owner = inquiryById.get(bid.inquiry_id)?.owner_id; return owner ? profileName.get(owner) : undefined }

  const waiting = bids.filter((item) => item.status === 'pending_approval')
  const status = query.status || 'open'
  const search = query.q?.trim().toLowerCase() ?? ''
  const state = readListState(query, COLUMNS, { sort: 'due', dir: 'asc' })
  const matching = bids.filter((bid) => {
    if (search && ![displayBidNumber(bid), customerOf(bid), ownerOf(bid), bid.scope, bid.customer_reference].some((value) => value?.toLowerCase().includes(search))) return false
    if (status === 'open') return isOpenBid(bid)
    if (status === 'to_submit') return isAwaitingSubmission(bid)
    if (status === 'closed') return !isOpenBid(bid)
    return status === 'all' || bid.status === status
  })
  const page = pageRows(sortRows(matching, (bid) => {
    if (state.sort === 'request') return bid.request_number
    if (state.sort === 'customer') return customerOf(bid)
    if (state.sort === 'owner') return ownerOf(bid)
    if (state.sort === 'amount') return bid.response_amount === null ? null : Number(bid.response_amount)
    if (state.sort === 'status') return bid.status
    // A closed request has no urgency and stands behind the open ones.
    if (state.sort === 'urgent') return isOpenBid(bid) ? bid.due_on : null
    return bid.due_on
  }, state.dir), state.page)
  const urgent = bids.filter((item) => dueLabel(item, today)?.urgent)
  const submitted = bids.filter((item) => item.status === 'submitted')
  const rate = winRate(bids)
  const summary = [
    { status: 'open', label: 'Open', value: bids.filter(isOpenBid).length },
    { status: 'to_submit', label: `To submit, ${urgent.length} urgent`, value: bids.filter(isAwaitingSubmission).length },
    { status: 'pending_approval', label: 'For approval', value: waiting.length },
    { status: 'submitted', label: 'With customers', value: submitted.length },
    { status: 'closed', label: 'Closed', value: bids.filter((item) => !isOpenBid(item)).length },
  ]
  const all = { ...query }
  const sortProps = { path: '/rfq', query: all, state }

  return (
    <AppShell profile={profile} active="rfq">
      <div className="page-heading"><div><h1>Customer requests and responses</h1><p>Sales prepares the response. A manager approves it before it goes to the customer.</p></div>{maySell && !showNew ? <div className="heading-actions"><Link className="button" href="/rfq?new=1">Record a request</Link></div> : null}</div>
      <Notice message={message} error={error} />

      {showNew ? <section className="workspace-section" aria-labelledby="new-bid">
        <div className="section-heading"><div><h2 id="new-bid">Record a request</h2><p>Start from the inquiry, so the customer and Sales owner carry over.</p></div><div className="heading-actions"><Link className="table-link" href="/sales?new=1">New inquiry</Link><Link className="button button-secondary button-small" href="/rfq">Close</Link></div></div>
        {available.length ? <ActionForm name="rfq-1" action={createBidAction} className="workflow-form">
          <div className="field-grid field-grid-three">
            <label className="field"><span>Inquiry</span><select name="inquiry_id" required defaultValue=""><option value="" disabled>Choose inquiry</option>{available.map((item) => <option key={item.id} value={item.id}>{displayNumber('INQ', item.inquiry_number)} · {customerName.get(item.customer_id)} · {item.requirement_summary.slice(0, 60)}</option>)}</select></label>
            <label className="field"><span>Type</span><select name="kind" required defaultValue="rfq"><option value="rfq">RFQ, request for quotation</option><option value="rfp">RFP, request for proposal</option></select></label>
            <DueDateField today={today} />
            <label className="field field-wide"><span>Scope</span><textarea name="scope" rows={3} minLength={5} maxLength={2000} required /></label>
            <label className="field"><span>Customer reference <small>optional</small></span><input name="customer_reference" minLength={2} maxLength={100} /></label>
          </div>
          <SubmitButton>Record request</SubmitButton>
        </ActionForm> : <EmptyState>Record an inquiry with a Sales owner first.</EmptyState>}
      </section> : null}

      <section className="workspace-section" aria-labelledby="bids-title">
        <div className="section-heading"><div><h2 id="bids-title">Requests</h2><p>Win rate: {rate === null ? 'no decided request yet' : `${Math.round(rate * 100)}% of won and lost`}. With customers: {money(submitted.reduce((sum, item) => sum + Number(item.response_amount), 0))}.</p></div></div>
        <nav className="summary-line" aria-label="Request counts">
          {summary.map((item) => <Link key={item.status} href={listHref('/rfq', all, { status: item.status === 'open' ? undefined : item.status, page: undefined })} className={`summary-item${status === item.status ? ' summary-item-active' : ''}`} aria-current={status === item.status ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>)}
        </nav>
        <AutoFilters path="/rfq" label="Find requests">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, customer, owner, scope" /></label>
          <label className="field"><span>Status</span><select name="status" defaultValue={query.status ?? ''}><option value="">Open</option><option value="to_submit">To submit</option>{Object.entries(BID_STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}<option value="closed">Closed</option><option value="all">All</option></select></label>
          <SortSelect state={state} usual="due.asc" choices={ORDERS} />
          {search || query.status ? <Link className="button button-secondary" href={listHref('/rfq', { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>{bids.length === 0 ? 'No requests yet.' : 'No requests match this view.'}</EmptyState> : <div className="table-wrap"><table className="stack-table"><thead><tr>
          <SortHeader {...sortProps} column="request" kind="date">Request</SortHeader>
          <SortHeader {...sortProps} column="customer">Customer and scope</SortHeader>
          <SortHeader {...sortProps} column="owner">Owner</SortHeader>
          <SortHeader {...sortProps} column="due" kind="due">Due</SortHeader>
          <SortHeader {...sortProps} column="amount" kind="number">Amount</SortHeader>
          <SortHeader {...sortProps} column="status">Status</SortHeader>
        </tr></thead><tbody>{page.rows.map((bid) => {
          const due = dueLabel(bid, today)
          return <tr key={bid.id}>
            <td data-label="Request"><Link className="code table-link" href={`/rfq/${bid.id}`}>{displayBidNumber(bid)}</Link></td>
            <td data-label="Customer"><span className="cell-title">{customerOf(bid) ?? '—'}</span><span className="cell-subtitle">{bid.scope.length > 140 ? `${bid.scope.slice(0, 140)}…` : bid.scope}</span></td>
            <td data-label="Owner">{ownerOf(bid) ?? '—'}</td>
            <td data-label="Due">{bid.due_on}{due ? <span className="cell-subtitle">{due.urgent ? <strong>{due.text}</strong> : due.text}</span> : null}</td>
            <td data-label="Amount">{bid.response_amount !== null ? money(Number(bid.response_amount)) : '—'}</td>
            <td data-label="Status"><span className={`workflow-status status-${bid.status}`}>{BID_STATUS_LABELS[bid.status]}</span></td>
          </tr>
        })}</tbody></table></div>}
        <Pager path="/rfq" query={all} page={page} noun="requests" />
      </section>
    </AppShell>
  )
}
