import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { getBidRequests } from '@/features/bids/queries'
import { displayBidNumber, dueLabel, salesNextStep } from '@/features/bids/rules'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber, isOverdueInquiry, isUnassignedLead, LEAD_CHANNELS } from '@/features/sales/rules'
import { getTrainingCatalogue } from '@/features/training/queries'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate, hasIncompleteOutcome } from '@/features/delivery/rules'
import { getEvaluations } from '@/features/evaluations/queries'
import { EVALUATION_LABELS, evaluationState } from '@/features/evaluations/rules'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { displayRequestNumber, isOpenRequest, WEBSHOP_GAP_LABELS, webshopRows } from '@/features/marketing/rules'
import { getSessionPnls } from '@/features/pnl/queries'
import { catalogueMetrics, operationsReadiness } from '@/features/workspaces/derive'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canAssignLeads, canManageLead, canConfirmCosts, canConfirmRevenue, canManageMarketing, canViewMyWork, canViewPnl, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'My Work' }

export default async function MyWorkPage() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewMyWork(profile.role)) redirect('/')
  const isOperations = profile.role === 'operations' || profile.role === 'administrator'
  const [workspace, catalogue, delivery, pnls, bids, evaluationData, marketing] = await Promise.all([
    getCommercialWorkspace(),
    isOperations ? getTrainingCatalogue() : Promise.resolve(null),
    isOperations || canViewPnl(profile) ? getDeliveryWorkspace() : Promise.resolve(null),
    canViewPnl(profile) ? getSessionPnls() : Promise.resolve([]),
    canWriteSales(profile) ? getBidRequests() : Promise.resolve([]),
    isOperations ? getEvaluations() : Promise.resolve(null),
    canManageMarketing(profile.role) ? getMarketingWorkspace() : Promise.resolve(null),
  ])
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const pendingHandoffs = isOperations ? workspace.orders.filter((item) => item.status === 'pending_operations') : []
  const activeDelivery = isOperations ? workspace.orders.filter((item) => ['with_operations', 'fulfillment'].includes(item.status)) : []
  const returnedOrders = profile.role === 'sales' || profile.role === 'administrator' ? workspace.orders.filter((item) => item.status === 'returned') : []
  const overdueFollowUps = profile.role === 'sales' || profile.role === 'administrator' ? workspace.inquiries.filter((item) => isOverdueInquiry(item, today) && canManageLead(profile, item.owner_id)) : []
  const waitingDiscounts = workspace.quotations.filter((item) => item.approval_status === 'pending')
  const unassignedLeads = canWriteSales(profile) ? workspace.inquiries.filter(isUnassignedLead) : []
  const readiness = catalogue ? operationsReadiness(catalogue) : []
  const pnlBySession = new Map(pnls.map((item) => [item.session_id, item]))
  const pnlActions = (delivery?.sessions ?? []).filter((item) => item.status === 'completed').flatMap((session) => {
    const pnl = pnlBySession.get(session.id)
    if (pnl?.status === 'signed') return []
    const missing = [
      canConfirmRevenue(profile) && !pnl?.revenue_confirmed_at ? 'revenue' : null,
      canConfirmCosts(profile) && !pnl?.costs_confirmed_at ? 'costs' : null,
    ].filter(Boolean)
    return missing.length ? [{ session, missing: missing.join(' and '), reason: pnl?.return_reason }] : []
  })
  const inquiryById = new Map(workspace.inquiries.map((item) => [item.id, item]))
  const bidActions = bids.flatMap((bid) => {
    const nextStep = salesNextStep(bid)
    return nextStep ? [{ bid, nextStep, due: dueLabel(bid, today), customerId: inquiryById.get(bid.inquiry_id)?.customer_id }] : []
  })
  const evaluationActions = evaluationData && delivery ? delivery.sessions.filter((item) => item.status === 'completed').flatMap((session) => {
    const state = evaluationState(evaluationData.evaluations.find((item) => item.session_id === session.id), today)
    return state === 'completed' ? [] : [{ session, state }]
  }) : []
  const webshopActions = marketing && delivery ? webshopRows(delivery.sessions, marketing, new Date()).filter((row) => row.gaps.length) : []
  const marketingRequests = marketing ? marketing.requests.filter(isOpenRequest) : []
  const deliveryExceptions = isOperations && delivery ? delivery.sessions.filter((session) => session.status === 'in_progress' && delivery.participants.some((participant) => participant.session_id === session.id && hasIncompleteOutcome(participant))) : []
  const deliveryWaitlist = isOperations && delivery ? delivery.participants.filter((item) => item.status === 'waitlisted') : []
  const catalogueSummary = catalogue ? catalogueMetrics(catalogue) : null
  const totalActions = pendingHandoffs.length + returnedOrders.length + overdueFollowUps.length + unassignedLeads.length + pnlActions.length + bidActions.length + evaluationActions.length + webshopActions.length + marketingRequests.length + readiness.length + deliveryExceptions.length + deliveryWaitlist.length
  const isSales = profile.role === 'sales' || profile.role === 'administrator'
  // One count per queue on this page. Each links to its section.
  const queues = [
    { label: 'Unassigned leads', value: unassignedLeads.length, anchor: 'lead-assignment-title', show: canWriteSales(profile) },
    { label: 'Returned orders and overdue follow-ups', value: returnedOrders.length + overdueFollowUps.length, anchor: 'sales-actions-title', show: isSales },
    { label: 'RFQ and RFP responses', value: bidActions.length, anchor: 'bid-actions-title', show: canWriteSales(profile) },
    { label: 'Handoffs to decide', value: pendingHandoffs.length, anchor: 'handoff-title', show: isOperations },
    { label: 'Delivery actions', value: deliveryExceptions.length + deliveryWaitlist.length, anchor: 'delivery-actions-title', show: isOperations },
    { label: 'PnL to confirm', value: pnlActions.length, anchor: 'pnl-actions-title', show: canViewPnl(profile) },
    { label: 'Evaluations', value: evaluationActions.length, anchor: 'evaluation-actions-title', show: isOperations },
    { label: 'Marketing actions', value: webshopActions.length + marketingRequests.length, anchor: 'marketing-actions-title', show: canManageMarketing(profile.role) },
    { label: 'Setup gaps', value: readiness.length, anchor: 'readiness-title', show: isOperations },
  ]
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))

  return (
    <AppShell profile={profile} active="my-work">
      <div className="page-heading"><div><p className="eyebrow">My Work</p><h1>Items requiring action</h1><p>Every item is derived from its source record; completing the business action removes it from this queue.</p></div><div className="summary-chip">{totalActions} actions</div></div>
      <nav className="summary-line" aria-label="My Work summary">
        {queues.filter((item) => item.show).map((item) => item.value > 0
          ? <a key={item.label} className="summary-item" href={`#${item.anchor}`}><strong>{item.value}</strong> {item.label}</a>
          : <span key={item.label} className="summary-item summary-item-empty"><strong>0</strong> {item.label}</span>)}
        <span className="summary-item summary-item-empty"><strong>{waitingDiscounts.length}</strong> Discounts with the Business Owner</span>
      </nav>

      {canWriteSales(profile) ? <section className="workspace-section" aria-labelledby="lead-assignment-title"><div className="section-heading"><div><h2 id="lead-assignment-title">Unassigned leads</h2><p>New leads from every channel wait here until they have a Sales owner.</p></div></div>{unassignedLeads.length === 0 ? <EmptyState>Every lead has an owner.</EmptyState> : <div className="table-wrap"><table><thead><tr><th>Inquiry</th><th>Channel</th><th>Customer</th><th>Next step</th></tr></thead><tbody>{unassignedLeads.map((inquiry) => <tr key={inquiry.id}><td className="code">{displayNumber('INQ', inquiry.inquiry_number)}</td><td>{inquiry.channel ? LEAD_CHANNELS[inquiry.channel] : 'Not recorded'}</td><td>{customerName.get(inquiry.customer_id)}</td><td><Link className="table-link" href={`/leads/${inquiry.id}`}>{canAssignLeads(profile) ? 'Assign owner' : 'Open and take'}</Link></td></tr>)}</tbody></table></div>}</section> : null}

      {isOperations ? <section className="workspace-section" aria-labelledby="handoff-title"><div className="section-heading"><div><h2 id="handoff-title">Orders awaiting handoff decision</h2><p>Accept responsibility or return the order with one clear correction reason.</p></div></div>{pendingHandoffs.length === 0 ? <EmptyState>No orders are waiting for Operations.</EmptyState> : <div className="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Sales owner</th><th>Requested</th><th>Next step</th></tr></thead><tbody>{pendingHandoffs.map((order) => <tr key={order.id}><td><Link className="code table-link" href={`/sales/orders/${order.id}`}>{displayNumber('ORD', order.order_number)}</Link></td><td>{customerName.get(order.customer_id)}</td><td>{profileName.get(order.sales_owner_id) ?? '—'}</td><td>{order.requested_start_date}</td><td><Link className="table-link" href={`/sales/orders/${order.id}`}>Review handoff</Link></td></tr>)}</tbody></table></div>}</section> : null}

      {isOperations && activeDelivery.length ? <section className="workspace-section" aria-labelledby="delivery-title"><div className="section-heading"><div><h2 id="delivery-title">Active fulfillment</h2><p>Orders accepted by Operations and not yet completed.</p></div></div><div className="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Requested</th></tr></thead><tbody>{activeDelivery.map((order) => <tr key={order.id}><td><Link className="code table-link" href={`/sales/orders/${order.id}`}>{displayNumber('ORD', order.order_number)}</Link></td><td>{customerName.get(order.customer_id)}</td><td><span className={`workflow-status status-${order.status}`}>{order.status.replaceAll('_', ' ')}</span></td><td>{order.requested_start_date}</td></tr>)}</tbody></table></div></section> : null}

      {delivery && (deliveryExceptions.length || deliveryWaitlist.length) ? <section className="workspace-section" aria-labelledby="delivery-actions-title"><div className="section-heading"><div><h2 id="delivery-actions-title">Delivery actions</h2><p>Live participant and outcome exceptions derived from session records.</p></div></div><div className="table-wrap"><table><thead><tr><th>Attention</th><th>Session</th><th>Record</th><th>Required action</th></tr></thead><tbody>{deliveryExceptions.map((session) => <tr key={session.id}><td><span className="attention attention-blocked">Outcomes</span></td><td><Link className="code table-link" href={`/training/sessions/${session.id}`}>{displaySessionNumber(session.session_number)}</Link></td><td>{formatSessionDate(session.starts_at)}</td><td>Finish attendance and assessment before completion.</td></tr>)}{deliveryWaitlist.map((participant) => { const session = delivery.sessions.find((item) => item.id === participant.session_id); return <tr key={participant.id}><td><span className="attention attention-risk">Waitlist</span></td><td>{session ? <Link className="code table-link" href={`/training/sessions/${session.id}`}>{displaySessionNumber(session.session_number)}</Link> : '—'}</td><td>{participant.full_name}</td><td>Monitor capacity or transfer to another course session.</td></tr> })}</tbody></table></div></section> : null}

      {pnlActions.length ? <section className="workspace-section" aria-labelledby="pnl-actions-title"><div className="section-heading"><div><h2 id="pnl-actions-title">PnL to confirm</h2><p>Completed sessions need confirmed figures before a manager signs.</p></div></div><div className="table-wrap"><table><thead><tr><th>Session</th><th>Date</th><th>Required action</th></tr></thead><tbody>{pnlActions.map(({ session, missing, reason }) => <tr key={session.id}><td><Link className="code table-link" href={`/pnl/${session.id}`}>{displaySessionNumber(session.session_number)}</Link></td><td>{formatSessionDate(session.starts_at)}</td><td>Confirm {missing}{reason ? <span className="cell-subtitle">Returned: {reason}</span> : null}</td></tr>)}</tbody></table></div></section> : null}

      {webshopActions.length || marketingRequests.length ? <section className="workspace-section" aria-labelledby="marketing-actions-title"><div className="section-heading"><div><h2 id="marketing-actions-title">Marketing actions</h2><p>Webshop gaps and open requests from Sales and Operations.</p></div></div><div className="table-wrap"><table><thead><tr><th>Record</th><th>Date</th><th>Required action</th></tr></thead><tbody>{webshopActions.map(({ session, gaps }) => <tr key={session.id}><td><Link className="code table-link" href="/marketing#webshop-title">{displaySessionNumber(session.session_number)}</Link></td><td>{formatSessionDate(session.starts_at)}</td><td>{gaps.map((gap) => WEBSHOP_GAP_LABELS[gap]).join('. ')}</td></tr>)}{marketingRequests.map((request) => <tr key={request.id}><td><Link className="code table-link" href="/marketing#requests-title">{displayRequestNumber(request.request_number)}</Link></td><td>{request.needed_by}</td><td>{request.title}</td></tr>)}</tbody></table></div></section> : null}

      {evaluationActions.length ? <section className="workspace-section" aria-labelledby="evaluation-actions-title"><div className="section-heading"><div><h2 id="evaluation-actions-title">Evaluations to complete</h2><p>Completed sessions need a participant survey and an evaluation.</p></div></div><div className="table-wrap"><table><thead><tr><th>Session</th><th>Date</th><th>Survey</th><th>Next step</th></tr></thead><tbody>{evaluationActions.map(({ session, state }) => <tr key={session.id}><td><Link className="code table-link" href={`/evaluations/${session.id}`}>{displaySessionNumber(session.session_number)}</Link></td><td>{formatSessionDate(session.starts_at)}</td><td>{EVALUATION_LABELS[state]}</td><td>{state === 'not_started' ? 'Open the survey' : state === 'collecting' ? 'Wait for answers, then evaluate' : 'Record the evaluation'}</td></tr>)}</tbody></table></div></section> : null}

      {bidActions.length ? <section className="workspace-section" aria-labelledby="bid-actions-title"><div className="section-heading"><div><h2 id="bid-actions-title">RFQ and RFP responses</h2><p>Requests that wait for Sales, earliest due date first.</p></div></div><div className="table-wrap"><table><thead><tr><th>Request</th><th>Customer</th><th>Due</th><th>Required action</th></tr></thead><tbody>{bidActions.map(({ bid, nextStep, due, customerId }) => <tr key={bid.id}><td><Link className="code table-link" href={`/rfq/${bid.id}`}>{displayBidNumber(bid)}</Link></td><td>{customerId ? customerName.get(customerId) : '—'}</td><td>{bid.due_on}{due ? <span className="cell-subtitle">{due.urgent ? <strong>{due.text}</strong> : due.text}</span> : null}</td><td>{nextStep}{bid.status === 'drafting' && bid.return_reason ? <span className="cell-subtitle">Returned: {bid.return_reason}</span> : null}</td></tr>)}</tbody></table></div></section> : null}

      {profile.role === 'sales' || profile.role === 'administrator' ? <section className="workspace-section" aria-labelledby="sales-actions-title"><div className="section-heading"><div><h2 id="sales-actions-title">Commercial actions</h2><p>Returned orders and overdue follow-ups remain until their source records are corrected.</p></div></div>{!returnedOrders.length && !overdueFollowUps.length ? <EmptyState>No returned orders or overdue follow-ups.</EmptyState> : <div className="table-wrap"><table><thead><tr><th>Attention</th><th>Record</th><th>Customer</th><th>Required action</th></tr></thead><tbody>{returnedOrders.map((order) => <tr key={order.id}><td><span className="attention attention-blocked">Returned</span></td><td><Link className="code table-link" href={`/sales/orders/${order.id}`}>{displayNumber('ORD', order.order_number)}</Link></td><td>{customerName.get(order.customer_id)}</td><td>{order.operations_note ?? 'Correct and resend the handoff.'}</td></tr>)}{overdueFollowUps.map((inquiry) => <tr key={inquiry.id}><td><span className="attention attention-risk">Overdue</span></td><td className="code">{displayNumber('INQ', inquiry.inquiry_number)}</td><td>{customerName.get(inquiry.customer_id)}</td><td>{inquiry.next_action ?? 'Record the next commercial action.'}</td></tr>)}</tbody></table></div>}</section> : null}


      {catalogue && catalogueSummary ? <section className="workspace-section" aria-labelledby="readiness-title"><div className="section-heading"><div><h2 id="readiness-title">Configuration readiness</h2><p>{catalogueSummary.activeCourses} active courses · resolve only gaps that affect selling or scheduling.</p></div></div>{readiness.length === 0 ? <EmptyState>Catalogue, trainer competency, and venue setup are ready.</EmptyState> : <div className="table-wrap"><table><thead><tr><th>Attention</th><th>Item</th><th>Reason</th><th>Next step</th></tr></thead><tbody>{readiness.map((item) => <tr key={item.id}><td><span className={`attention attention-${item.severity}`}>{item.severity}</span></td><td className="cell-strong">{item.item}</td><td>{item.reason}</td><td><Link className="table-link" href="/administration">Open setup</Link></td></tr>)}</tbody></table></div>}</section> : null}
    </AppShell>
  )
}
