import { BackToList } from '@/components/ui/BackToList'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { BackToCustomer } from '@/features/customers/CustomerReturn'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { manilaDateKey } from '@/features/delivery/calendar'
import { formatMoment, formatSessionDate } from '@/features/delivery/rules'
import { prepareOrderAction, rebookOrderLineAction, setOrderOperationsOwnerAction, transitionOrderAction } from '@/features/sales/actions'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { SalesContact } from '@/features/sales/SalesContact'
import { NextStepBar, RecordUnavailable } from '@/features/sales/RecordParts'
import { displayNumber, lostItsSession, needsAnotherSession, orderNextStep, sessionsForRebooking, totalsByCurrency } from '@/features/sales/rules'
import { MailboxImportPanel } from '@/features/mailbox/MailboxImportPanel'
import { getMailboxImport } from '@/features/mailbox/queries'
import { BillingPanel } from '@/features/salesForm/BillingPanel'
import { getBilling, getFormRequests } from '@/features/salesForm/queries'
import { SalesFormPanel } from '@/features/salesForm/SalesFormPanel'
import { LEARNING_TYPE_LABELS } from '@/features/training/types'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageLead, canViewSales, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Order' }

const money = (amount: number, currency = 'PHP') => new Intl.NumberFormat('en-PH', { style: 'currency', currency }).format(amount)

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [{ id }, notice, workspace] = await Promise.all([params, searchParams, getCommercialWorkspace('contacts', 'courses', 'customers', 'orderLines', 'orders', 'profiles', 'reservations', 'sessions')])
  const order = workspace.orders.find((item) => item.id === id)
  if (!order) return <AppShell profile={profile} active={profile.role === 'operations' ? 'my-work' : 'sales'}><RecordUnavailable what="order" backHref={profile.role === 'sales' || profile.role === 'administrator' ? '/sales?tab=orders' : '/my-work'} backLabel={profile.role === 'sales' || profile.role === 'administrator' ? 'Back to orders' : 'Back to My Work'} /></AppShell>

  const [mailboxImport, formRequests] = await Promise.all([getMailboxImport(order.inquiry_id), getFormRequests(order.inquiry_id)])
  const lines = workspace.orderLines.filter((item) => item.order_id === id)
  const customer = workspace.customers.find((item) => item.id === order.customer_id)
  // Finance needs the billing details until SAP holds the customer.
  const billing = customer && !customer.sap_customer_number && order.status !== 'cancelled' && canManageLead(profile, order.sales_owner_id) ? await getBilling(customer.id) : undefined
  const contact = workspace.contacts.find((item) => item.id === order.contact_id)
  const salesOwner = workspace.profiles.find((item) => item.id === order.sales_owner_id)
  const operationsOwner = workspace.profiles.find((item) => item.id === order.operations_owner_id)
  const operationsTarget = workspace.profiles.find((item) => item.id === order.operations_target_id)
  const operationsPeople = workspace.profiles.filter((item) => ['administrator', 'operations'].includes(item.role))
  const courseName = new Map(workspace.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const activeArea = profile.role === 'operations' ? 'my-work' : profile.role === 'manager' || profile.role === 'auditor' ? 'overview' : 'sales'
  const isOperations = profile.role === 'operations' || profile.role === 'administrator'
  const isSalesWriter = canWriteSales(profile)
  // The booked session or the registration names the start date, so Sales does not type it again.
  const bookedStart = lines.flatMap((line) => workspace.sessions.find((item) => item.id === line.session_id)?.starts_at ?? []).map(manilaDateKey).sort()[0]
  const requestedStart = formRequests.length ? bookedStart ?? formRequests.find((item) => !item.order_line_id && item.request_type === 'registration')?.starts_on : undefined
  // A handoff addressed to a colleague is taken over with a reason.
  const takesOver = Boolean(order.operations_target_id) && order.operations_target_id !== profile.id
  // Who holds the order now: the person addressed while it waits, the accepted owner after that.
  const heldBy = order.status === 'pending_operations' ? order.operations_target_id : order.operations_owner_id
  const canReaddress = (order.status === 'pending_operations' && (isOperations || isSalesWriter)) || (['with_operations', 'fulfillment'].includes(order.status) && isOperations)

  const linesToRebook = isOperations && ['with_operations', 'fulfillment'].includes(order.status) ? lines.filter((line) => needsAnotherSession(line, workspace.sessions, workspace.reservations)) : []

  return (
    <AppShell profile={profile} active={activeArea}>
      <div className="breadcrumb">{profile.role === 'operations' ? <BackToList href="/my-work">My Work</BackToList> : canViewSales(profile.role) ? <BackToList href="/sales?tab=orders">Orders</BackToList> : <span>Orders</span>}<span>/</span><span>{displayNumber('ORD', order.order_number)}</span></div>
      <BackToCustomer customerId={order.customer_id} />
      <div className="page-heading"><div><h1>{displayNumber('ORD', order.order_number)} · {customer?.name}</h1><p>Sales owner: {salesOwner?.full_name ?? '—'} · Operations owner: {operationsOwner?.full_name ?? 'Not accepted'}</p></div><span className={`workflow-status status-${order.status}`}>{order.status.replaceAll('_', ' ')}</span></div>
      <Notice message={notice.message} error={notice.error} />
      <NextStepBar step={orderNextStep(order, lostItsSession(lines, workspace.sessions, workspace.reservations))} />
      {order.status === 'returned' && order.operations_note ? <div className="alert alert-error" role="alert"><strong>Returned for correction:</strong> {order.operations_note}</div> : null}

      {order.status === 'cancelled' && order.operations_note ? <div className="alert alert-error" role="note"><strong>Cancelled:</strong> {order.operations_note}</div> : null}

      <div className="detail-layout">
        <div>
          <section className="workspace-section" aria-labelledby="order-lines-title">
            <div className="section-heading"><div><h2 id="order-lines-title">Order lines</h2><p>Copied from the accepted quotation.</p></div></div>
            {lines.length === 0 ? <EmptyState>No order lines are available.</EmptyState> : <div className="table-wrap"><table className="stack-table"><thead><tr><th>Course</th><th>Modality</th><th>Participants</th><th>Delivery</th><th>Reservation</th><th>Unit price</th><th>Total</th></tr></thead><tbody>{lines.map((line) => { const reservation = workspace.reservations.find((item) => item.order_line_id === line.id && item.status !== 'released'); const selectedSession = workspace.sessions.find((item) => item.id === line.session_id); return <tr key={line.id}><td data-label="Course">{courseName.get(line.course_id)}</td><td data-label="Modality">{LEARNING_TYPE_LABELS[line.learning_type]}</td><td data-label="Participants">{line.participant_count}</td><td data-label="Delivery"><span className="capitalize">{line.delivery_intent.replaceAll('_', ' ')}</span>{selectedSession ? <span className="cell-subtitle"><Link className="table-link" href={`/training/sessions/${selectedSession.id}`}>{displayNumber('SES', selectedSession.session_number)}</Link></span> : null}</td><td data-label="Reservation">{reservation ? <><span className={`workflow-status status-${reservation.status}`}>{reservation.status}</span><span className="cell-subtitle">{reservation.confirmed_seats} confirmed · {reservation.waitlisted_seats} waiting</span></> : line.learning_type === 'e_learning' ? 'Operations sends access' : selectedSession?.status === 'cancelled' ? line.delivery_intent === 'existing_session' ? 'Session cancelled. Operations books another session.' : 'Session cancelled. Operations schedules again.' : 'Operations to schedule'}</td><td data-label="Unit price">{money(Number(line.unit_price), line.currency)}</td><td data-label="Total">{money(Number(line.unit_price) * line.participant_count, line.currency)}</td></tr> })}</tbody></table></div>}
            <div className="totals-panel">{totalsByCurrency(lines).map((sum, index, all) => <div className="total-final" key={sum.currency}><span>Order total{all.length > 1 ? ` ${sum.currency}` : ''}</span><strong>{money(sum.total, sum.currency)}</strong></div>)}</div>
          </section>

          {linesToRebook.length ? <section className="workspace-section" aria-labelledby="rebook-title">
            <div className="section-heading"><div><h2 id="rebook-title">Book another session</h2><p>The session of {linesToRebook.length === 1 ? 'this line' : 'these lines'} was cancelled. Agree on the new dates with the customer first. The price stays.</p></div></div>
            {linesToRebook.map((line) => { const choices = sessionsForRebooking(line, workspace.sessions, new Date()); const what = `${courseName.get(line.course_id)} · ${LEARNING_TYPE_LABELS[line.learning_type]} · ${line.participant_count} seat${line.participant_count === 1 ? '' : 's'}`; return choices.length ? <ActionForm key={line.id} name={`sales-orders-id-9-${line.id}`} action={rebookOrderLineAction} className="search-form"><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="order_line_id" value={line.id} /><label className="field"><span>{what}</span><select name="session_id" defaultValue="" required><option value="" disabled>Choose a session</option>{choices.map((item) => <option value={item.id} key={item.id}>{displayNumber('SES', item.session_number)} · {formatSessionDate(item.starts_at)}</option>)}</select></label><SubmitButton>Book these seats</SubmitButton></ActionForm> : <p key={line.id}>{what}: no other published session is open for this course and modality. <Link className="table-link" href="/training">Create and publish one</Link>, then return here.</p> })}
          </section> : null}

          <section className="workspace-section" aria-labelledby="handoff-facts-title">
            <div className="section-heading"><div><h2 id="handoff-facts-title">Handoff facts</h2><p>Operations receives the order when all of these are there.</p></div></div>
            <dl className="detail-grid"><div><dt>Customer contact</dt><dd>{contact ? `${contact.full_name}${contact.email ? ` · ${contact.email}` : ''}` : 'Missing'}</dd></div><div><dt>SAP customer number</dt><dd>{customer?.sap_customer_number ?? <>Missing · <Link className="table-link" href={`/customers/${order.customer_id}`}>Open customer</Link></>}</dd></div><div><dt>Requested start</dt><dd>{order.requested_start_date ?? 'Missing'}</dd></div><div><dt>Addressed to</dt><dd>{operationsTarget?.full_name ?? 'Shared Operations queue'}</dd></div><div><dt>Accepted owner</dt><dd>{operationsOwner?.full_name ?? 'Not accepted'}</dd></div><div className="detail-wide"><dt>Delivery notes</dt><dd>{order.delivery_notes ?? 'Missing'}</dd></div><div><dt>Sent to Operations</dt><dd>{order.handoff_sent_at ? formatMoment(order.handoff_sent_at) : 'Not yet'}</dd></div><div><dt>Reviewed</dt><dd>{order.reviewed_at ? formatMoment(order.reviewed_at) : 'Not yet'}</dd></div></dl>
          </section>
        </div>

        <aside className="action-panel" aria-label="Order actions">
          <h2>Order actions</h2>
          {isSalesWriter && ['draft', 'returned'].includes(order.status) ? <SalesContact inquiryId={order.inquiry_id} customerId={order.customer_id} contactId={order.contact_id} contacts={workspace.contacts} returnTo={`/sales/orders/${order.id}`} /> : null}
          {isSalesWriter && ['draft', 'returned'].includes(order.status) ? <ActionForm name="sales-orders-id-1" action={prepareOrderAction} className="action-form"><input type="hidden" name="order_id" value={order.id} /><label className="field"><span>Requested start date</span><input name="requested_start_date" type="date" defaultValue={order.requested_start_date ?? requestedStart ?? ''} required /></label><label className="field"><span>Operations person <small>optional</small></span><RecordSelect name="operations_target_id" defaultValue={order.operations_target_id ?? ''}><option value="">Shared Operations queue</option>{workspace.profiles.filter((item) => ['administrator', 'operations'].includes(item.role)).map((item) => <option value={item.id} key={item.id}>{item.full_name}</option>)}</RecordSelect></label><label className="field"><span>Delivery notes</span><textarea name="delivery_notes" rows={5} minLength={10} maxLength={1000} defaultValue={order.delivery_notes ?? ''} required /></label><div className="row-actions"><SubmitButton name="step" value="save" className="button-secondary">Save preparation</SubmitButton><SubmitButton name="step" value="send" pendingLabel="Sending…">Send to Operations</SubmitButton></div><p className="form-help">Send to Operations saves these fields first.</p></ActionForm> : null}
          {isOperations && order.status === 'pending_operations' ? <div className="action-stack"><ActionForm name="sales-orders-id-3" action={transitionOrderAction} className="action-form"><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="transition" value="accept" />{takesOver ? <label className="field"><span>Why you take this handoff <small>addressed to {operationsTarget?.full_name ?? 'a colleague'}</small></span><textarea name="reason" minLength={5} maxLength={500} rows={2} required /></label> : null}<SubmitButton>{takesOver ? 'Take over and accept' : 'Accept handoff'}</SubmitButton></ActionForm><ActionForm name="sales-orders-id-4" action={transitionOrderAction} className="action-form"><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="transition" value="return" /><label className="field"><span>Correction required</span><textarea name="reason" minLength={5} rows={3} required /></label><SubmitButton className="button-secondary">Return to Sales</SubmitButton></ActionForm></div> : null}
          {isOperations && order.status === 'with_operations' ? <ActionForm name="sales-orders-id-5" action={transitionOrderAction}><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="transition" value="start" /><SubmitButton>Start fulfillment</SubmitButton></ActionForm> : null}
          {isOperations && order.status === 'fulfillment' ? <ActionForm name="sales-orders-id-6" action={transitionOrderAction}><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="transition" value="complete" /><SubmitButton>Complete order</SubmitButton></ActionForm> : null}
          {canReaddress ? <details><summary>{order.status === 'pending_operations' ? 'Change who the handoff is addressed to' : 'Move this order to a colleague'}</summary><ActionForm name={`sales-orders-id-8-${order.status}`} action={setOrderOperationsOwnerAction} className="action-form"><input type="hidden" name="order_id" value={order.id} /><label className="field"><span>Operations person</span><select name="owner_id" defaultValue="" required={order.status !== 'pending_operations'}>{order.status === 'pending_operations' ? <option value="">Shared Operations queue</option> : <option value="" disabled>Choose a person</option>}{operationsPeople.filter((item) => item.id !== heldBy).map((item) => <option value={item.id} key={item.id}>{item.full_name}{item.id === profile.id ? ' (you)' : ''}</option>)}</select></label><label className="field"><span>Reason</span><textarea name="reason" minLength={5} maxLength={500} rows={2} required placeholder="For example: on leave until Friday" /></label><SubmitButton className="button-secondary">Save and record</SubmitButton></ActionForm></details> : null}
          {(isSalesWriter || isOperations) && !['completed', 'cancelled'].includes(order.status) ? <details><summary>Cancel order</summary><ActionForm name="sales-orders-id-7" action={transitionOrderAction} className="action-form"><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="transition" value="cancel" /><label className="field"><span>Reason</span><textarea name="reason" minLength={5} rows={3} required /></label><SubmitButton>Cancel and release seats</SubmitButton></ActionForm></details> : null}
          {!isSalesWriter && !isOperations ? <p className="action-note">This is a read-only oversight view.</p> : null}
          <p className="action-note">Every step stays in the history of this order.</p>
        </aside>
      </div>
      {mailboxImport ? <MailboxImportPanel record={mailboxImport} /> : null}
      <SalesFormPanel requests={formRequests} comparesBilling={billing !== undefined} roster={isOperations ? { orderId: order.id, open: !['completed', 'cancelled'].includes(order.status), sessions: workspace.sessions.map((item) => ({ id: item.id, label: displayNumber('SES', item.session_number), startsOn: manilaDateKey(item.starts_at) })) } : undefined} />
      {customer && billing !== undefined ? <BillingPanel customer={customer} billing={billing} contacts={workspace.contacts} people={workspace.profiles} salesOwner={salesOwner?.full_name ?? ''} /> : null}
    </AppShell>
  )
}
