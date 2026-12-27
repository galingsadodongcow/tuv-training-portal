import { BackToList } from '@/components/ui/BackToList'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { saveBidResponseAction, transitionBidAction } from '@/features/bids/actions'
import { getBidRequests } from '@/features/bids/queries'
import { BID_STATUS_LABELS, displayBidNumber, dueLabel, bidNextStep } from '@/features/bids/rules'
import { NextStepBar } from '@/features/sales/RecordParts'
import { formatSessionDate } from '@/features/delivery/rules'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canApproveBids, canViewBids, canViewSales, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'RFQ or RFP' }

export default async function BidPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewBids(profile.role)) redirect('/?refused=1')
  const [{ id }, notice, workspace, bids] = await Promise.all([params, searchParams, getCommercialWorkspace('customers', 'inquiries', 'profiles'), getBidRequests()])
  const bid = bids.find((item) => item.id === id)
  const inquiry = workspace.inquiries.find((item) => item.id === bid?.inquiry_id)
  if (!bid || !inquiry) notFound()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const customer = workspace.customers.find((item) => item.id === inquiry.customer_id)
  const names = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const due = dueLabel(bid, today)
  const number = displayBidNumber(bid)
  const maySell = canWriteSales(profile)
  const mayDecide = canApproveBids(profile)
  const mayEdit = maySell && ['received', 'drafting'].includes(bid.status)
  const amount = bid.response_amount !== null ? new Intl.NumberFormat('en-PH', { style: 'currency', currency: bid.currency }).format(Number(bid.response_amount)) : 'Not recorded'

  const step = (transition: string, label: string, options: { reason?: string; secondary?: boolean } = {}) => <ActionForm name="rfq-id-1" action={transitionBidAction} className="action-form">
    <input type="hidden" name="request_id" value={bid.id} /><input type="hidden" name="version" value={bid.version} /><input type="hidden" name="transition" value={transition} />
    {options.reason ? <label className="field"><span>{options.reason}</span><textarea name="reason" rows={2} minLength={5} maxLength={1000} required /></label> : null}
    <SubmitButton className={options.secondary ? 'button-secondary' : undefined}>{label}</SubmitButton>
  </ActionForm>

  const salesSteps = maySell ? <>
    {bid.status === 'approved' ? step('submit', 'Mark as submitted') : null}
    {bid.status === 'submitted' ? <>{step('won', 'Record as won')}{step('lost', 'Record as lost', { reason: 'Why we lost', secondary: true })}</> : null}
    {['pending_approval', 'approved'].includes(bid.status) ? step('reopen', 'Reopen to change', { secondary: true }) : null}
    {['received', 'drafting', 'approved'].includes(bid.status) ? <details><summary>Decline this request</summary>{step('no_bid', 'Record as no bid', { reason: 'Why we decline', secondary: true })}</details> : null}
  </> : null
  const decisionSteps = mayDecide && ['pending_approval', 'approved'].includes(bid.status) ? <>
    {bid.status === 'pending_approval' ? step('approve', 'Approve response') : null}
    {step('return', 'Return response', { reason: 'What needs to change', secondary: true })}
  </> : null

  return (
    <AppShell profile={profile} active="rfq">
      <div className="breadcrumb"><BackToList href="/rfq">RFQ and RFP</BackToList><span>/</span><span>{number}</span></div>
      <div className="page-heading"><div><p className="eyebrow">{number}</p><h1>{customer?.name}</h1><p>Due {bid.due_on}{due ? ` · ${due.text}` : ''} · Owner: {inquiry.owner_id ? names.get(inquiry.owner_id) ?? 'Inactive user' : 'Unassigned'}</p></div><span className={`workflow-status status-${bid.status}`}>{BID_STATUS_LABELS[bid.status]}</span></div>
      <Notice message={notice.message} error={notice.error} />
      <NextStepBar step={bidNextStep(bid)} />
      {bid.status === 'drafting' && bid.return_reason ? <div className="alert alert-error"><strong>Returned:</strong> {bid.return_reason}</div> : null}

      <div className="detail-layout">
        <section className="workspace-section" aria-labelledby="bid-response">
          <div className="section-heading"><div><h2 id="bid-response">Response</h2><p>Amount in Philippine pesos.</p></div>{canViewSales(profile.role) ? <Link className="table-link" href={`/leads/${inquiry.id}`}>{displayNumber('INQ', inquiry.inquiry_number)}</Link> : <span className="code">{displayNumber('INQ', inquiry.inquiry_number)}</span>}</div>
          {mayEdit ? <ActionForm name="rfq-id-2" action={saveBidResponseAction} className="workflow-form">
            <input type="hidden" name="request_id" value={bid.id} /><input type="hidden" name="version" value={bid.version} />
            <div className="field-grid">
              <label className="field field-wide"><span>Scope</span><textarea name="scope" rows={4} minLength={5} maxLength={2000} required defaultValue={bid.scope} /></label>
              <label className="field"><span>Response amount</span><input name="response_amount" inputMode="decimal" placeholder="450,000.00" defaultValue={bid.response_amount ?? ''} /></label>
              <label className="field"><span>Due date</span><input name="due_on" type="date" required defaultValue={bid.due_on} /></label>
              <label className="field"><span>Customer reference <small>optional</small></span><input name="customer_reference" minLength={2} maxLength={100} defaultValue={bid.customer_reference ?? ''} /></label>
              <label className="field"><span>Document link <small>optional</small></span><input name="document_url" type="url" maxLength={1000} placeholder="https://" defaultValue={bid.document_url ?? ''} /></label>
            </div>
            <div className="row-actions"><SubmitButton name="step" value="save">Save response</SubmitButton>{bid.status === 'drafting' && bid.response_amount !== null ? <SubmitButton name="step" value="request" className="button-secondary" pendingLabel="Sending…">Request approval</SubmitButton> : null}</div>
            {bid.status === 'drafting' && bid.response_amount !== null ? <p className="form-help">Request approval saves these fields first.</p> : null}
          </ActionForm> : <div className="form-spaced"><dl className="detail-grid">
            <div><dt>Scope</dt><dd>{bid.scope}</dd></div>
            <div><dt>Response amount</dt><dd>{amount}</dd></div>
            <div><dt>Customer reference</dt><dd>{bid.customer_reference ?? 'Not recorded'}</dd></div>
            <div><dt>Document</dt><dd>{bid.document_url ? <a className="table-link" href={bid.document_url} target="_blank" rel="noopener noreferrer">Open document</a> : 'Not linked'}</dd></div>
            <div><dt>Approved by</dt><dd>{bid.decided_by && bid.decided_at ? `${names.get(bid.decided_by) ?? 'Inactive user'}, ${formatSessionDate(bid.decided_at)}` : 'Not approved'}</dd></div>
            <div><dt>Submitted</dt><dd>{bid.submitted_at ? formatSessionDate(bid.submitted_at) : 'Not submitted'}</dd></div>
            {bid.outcome_reason ? <div><dt>Reason</dt><dd>{bid.outcome_reason}</dd></div> : null}
          </dl></div>}
        </section>

        <aside className="action-panel" aria-label="Request actions">
          <h2>Request actions</h2>
          {mayEdit && bid.response_amount === null ? <p className="action-note">Save a response amount, then request approval.</p> : null}
          {maySell && bid.status === 'pending_approval' ? <p className="action-note">A manager reviews this response.</p> : null}
          {maySell && bid.status === 'won' ? <p className="action-note">Create the quotation from <Link className="table-link" href={`/leads/${inquiry.id}`}>{displayNumber('INQ', inquiry.inquiry_number)}</Link>.</p> : null}
          {salesSteps}
          {decisionSteps}
          {!maySell && !decisionSteps ? <p className="action-note">{mayDecide && ['received', 'drafting'].includes(bid.status) ? 'Sales prepares this response before you approve it.' : 'No action is open to you.'}</p> : null}
          {maySell && ['lost', 'no_bid'].includes(bid.status) ? <p className="action-note">This request is closed.</p> : null}
        </aside>
      </div>
    </AppShell>
  )
}
