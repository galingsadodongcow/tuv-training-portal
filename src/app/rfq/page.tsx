import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { createBidAction } from '@/features/bids/actions'
import { getBidRequests } from '@/features/bids/queries'
import { BID_STATUS_LABELS, displayBidNumber, dueLabel, isAwaitingSubmission, isOpenBid, winRate } from '@/features/bids/rules'
import type { BidRequest } from '@/features/bids/types'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageLead, canApproveBids, canViewBids, canWriteSales } from '@/lib/permissions'

const money = (amount: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(amount)

export default async function BidsPage({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewBids(profile.role)) redirect('/')
  const [workspace, bids, notice] = await Promise.all([getCommercialWorkspace(), getBidRequests(), searchParams])
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const inquiryById = new Map(workspace.inquiries.map((item) => [item.id, item]))
  const taken = new Set(bids.map((item) => item.inquiry_id))
  const available = workspace.inquiries.filter((item) => item.owner_id && canManageLead(profile, item.owner_id) && !['won', 'lost'].includes(item.status) && !taken.has(item.id))
  const open = bids.filter(isOpenBid)
  const closed = bids.filter((item) => !isOpenBid(item))
  const waiting = bids.filter((item) => item.status === 'pending_approval')
  const urgent = bids.filter((item) => dueLabel(item, today)?.urgent)
  const submitted = bids.filter((item) => item.status === 'submitted')
  const rate = winRate(bids)

  const table = (items: BidRequest[]) => <div className="table-wrap"><table><thead><tr><th>Request</th><th>Customer / scope</th><th>Owner</th><th>Due</th><th>Amount</th><th>Status</th></tr></thead><tbody>{items.map((bid) => {
    const inquiry = inquiryById.get(bid.inquiry_id)
    const due = dueLabel(bid, today)
    return <tr key={bid.id}>
      <td><Link className="code table-link" href={`/rfq/${bid.id}`}>{displayBidNumber(bid)}</Link></td>
      <td><span className="cell-title">{inquiry ? customerName.get(inquiry.customer_id) : '—'}</span><span className="cell-subtitle">{bid.scope}</span></td>
      <td>{inquiry?.owner_id ? profileName.get(inquiry.owner_id) ?? '—' : '—'}</td>
      <td>{bid.due_on}{due ? <span className="cell-subtitle">{due.urgent ? <strong>{due.text}</strong> : due.text}</span> : null}</td>
      <td>{bid.response_amount !== null ? money(Number(bid.response_amount)) : '—'}</td>
      <td><span className={`workflow-status status-${bid.status}`}>{BID_STATUS_LABELS[bid.status]}</span></td>
    </tr>
  })}</tbody></table></div>

  return (
    <AppShell profile={profile} active="rfq">
      <div className="page-heading"><div><p className="eyebrow">RFQ and RFP</p><h1>Customer requests and responses</h1><p>Sales prepares the response. A manager approves it before it goes to the customer.</p></div><div className="summary-chip">{waiting.length} for approval</div></div>
      {notice.message ? <div className="alert alert-success" role="status">{notice.message}</div> : null}
      {notice.error ? <div className="alert alert-error" role="alert">{notice.error}</div> : null}
      <section className="metric-grid" aria-label="RFQ and RFP summary">
        <MetricCard label="To submit" value={bids.filter(isAwaitingSubmission).length} detail={`${urgent.length} due within 3 days or overdue`} />
        <MetricCard label="For approval" value={waiting.length} detail="Waiting for a manager" />
        <MetricCard label="With customers" value={submitted.length} detail={money(submitted.reduce((sum, item) => sum + Number(item.response_amount), 0))} />
        <MetricCard label="Win rate" value={rate === null ? '—' : `${Math.round(rate * 100)}%`} detail="Won out of won and lost" />
      </section>

      {canApproveBids(profile) ? <section className="workspace-section" aria-labelledby="bids-waiting"><div className="section-heading"><div><h2 id="bids-waiting">Waiting for your approval</h2><p>Open a request to approve or return its response.</p></div></div>{waiting.length ? table(waiting) : <EmptyState>No response waits for approval.</EmptyState>}</section> : null}

      <section className="workspace-section" aria-labelledby="bids-open"><div className="section-heading"><div><h2 id="bids-open">Open requests</h2><p>Earliest due date first.</p></div></div>{open.length ? table(open) : <EmptyState>No open requests.</EmptyState>}</section>

      {canWriteSales(profile) ? <section className="workspace-section" aria-labelledby="new-bid">
        <div className="section-heading"><div><h2 id="new-bid">Record a request</h2><p>Start from the inquiry, so the customer and Sales owner carry over.</p></div><Link className="table-link" href="/sales#new-inquiry">New inquiry</Link></div>
        {available.length ? <ActionForm name="rfq-1" action={createBidAction} className="workflow-form">
          <div className="field-grid field-grid-three">
            <label className="field"><span>Inquiry</span><select name="inquiry_id" required defaultValue=""><option value="" disabled>Choose inquiry</option>{available.map((item) => <option key={item.id} value={item.id}>{displayNumber('INQ', item.inquiry_number)} · {customerName.get(item.customer_id)} · {item.requirement_summary.slice(0, 60)}</option>)}</select></label>
            <label className="field"><span>Type</span><select name="kind" required defaultValue="rfq"><option value="rfq">RFQ, request for quotation</option><option value="rfp">RFP, request for proposal</option></select></label>
            <label className="field"><span>Due date</span><input name="due_on" type="date" required /></label>
            <label className="field field-wide"><span>Scope</span><textarea name="scope" rows={3} minLength={5} maxLength={2000} required /></label>
            <label className="field"><span>Customer reference <small>optional</small></span><input name="customer_reference" minLength={2} maxLength={100} /></label>
          </div>
          <SubmitButton>Record request</SubmitButton>
        </ActionForm> : <EmptyState>Record an inquiry with a Sales owner first.</EmptyState>}
      </section> : null}

      {closed.length ? <section className="workspace-section" aria-labelledby="bids-closed"><div className="section-heading"><div><h2 id="bids-closed">Closed requests</h2><p>Won, lost, and declined.</p></div></div>{table(closed)}</section> : null}
    </AppShell>
  )
}
