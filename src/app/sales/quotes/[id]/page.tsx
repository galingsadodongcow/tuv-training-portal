import { BackToList } from '@/components/ui/BackToList'
import { BackToCustomer } from '@/features/customers/CustomerReturn'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import {
  addQuotationLineAction,
  convertQuotationAction,
  removeQuotationLineAction,
  transitionQuotationAction,
  updateQuotationDiscountAction,
  updateComplimentaryReasonAction,
} from '@/features/sales/actions'
import { getCommercialWorkspace, getQuotationMoment, getQuotationRejection } from '@/features/sales/queries'
import { ListPriceHint } from '@/features/sales/ListPriceHint'
import { SalesContact } from '@/features/sales/SalesContact'
import { currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { NextStepBar, RecordUnavailable } from '@/features/sales/RecordParts'
import { APPROVAL_BASIS_TEXT, differsFromWebshop, DISCOUNT_LIMIT_PERCENT, displayNumber, lineDiscount, quotationNextStep, quotationPricing, quotationTotals, shownQuotationStatus, totalsByCurrency } from '@/features/sales/rules'
import { MailboxImportPanel } from '@/features/mailbox/MailboxImportPanel'
import { getMailboxImport } from '@/features/mailbox/queries'
import { getFormRequests } from '@/features/salesForm/queries'
import { SalesFormPanel } from '@/features/salesForm/SalesFormPanel'
import { LEARNING_TYPES, LEARNING_TYPE_LABELS } from '@/features/training/types'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canApproveDiscount, canViewSales, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Quotation' }

const money = (amount: number, currency = 'PHP') => new Intl.NumberFormat('en-PH', { style: 'currency', currency }).format(amount)

export default async function QuotationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewSales(profile.role) && !canApproveDiscount(profile)) redirect('/?refused=1')
  const { id } = await params
  // Read before the figures. A change in between then makes the decision old, never the other way round.
  const seenAt = canApproveDiscount(profile) ? await getQuotationMoment(id) : null
  const [notice, workspace] = await Promise.all([searchParams, getCommercialWorkspace('contacts', 'courses', 'customers', 'orders', 'prices', 'profiles', 'quotationLines', 'quotations', 'sessions')])
  const quotation = workspace.quotations.find((item) => item.id === id)
  if (!quotation) return <AppShell profile={profile} active={canWriteSales(profile) ? 'sales' : 'overview'}><RecordUnavailable what="quotation" backHref={canWriteSales(profile) ? '/sales?tab=quotations' : '/overview'} backLabel={canWriteSales(profile) ? 'Back to quotations' : 'Back to reports'} /></AppShell>

  const [mailboxImport, formRequests, rejection] = await Promise.all([getMailboxImport(quotation.inquiry_id), getFormRequests(quotation.inquiry_id), quotation.approval_status === 'rejected' ? getQuotationRejection(quotation.id) : null])
  const webshopOrder = mailboxImport?.details.kind === 'order' ? mailboxImport.details : null
  const lines = workspace.quotationLines.filter((item) => item.quotation_id === id)
  const totals = quotationTotals(lines, Number(quotation.discount_percent))
  const byCurrency = totalsByCurrency(lines, Number(quotation.discount_percent))
  const pricing = quotationPricing(lines, Number(quotation.discount_percent))
  const belowList = (value: number | null) => value === null ? 'no list price' : value <= 0 ? 'at or above list' : `${value}% below list`
  const customer = workspace.customers.find((item) => item.id === quotation.customer_id)
  const contact = workspace.contacts.find((item) => item.id === quotation.contact_id)
  const owner = workspace.profiles.find((item) => item.id === quotation.owner_id)
  const courseName = new Map(workspace.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const sellable = workspace.sessions.filter((session) => session.offering_type === 'public' && session.publication_status === 'published' && ['scheduled', 'open'].includes(session.status))
  // Same course order as the course list, then by date.
  const sessionsByCourse = workspace.courses
    .map((course) => [course.id, sellable.filter((session) => session.course_id === course.id)] as const)
    .filter(([, sessions]) => sessions.length)
  const order = workspace.orders.find((item) => item.quotation_id === quotation.id)
  const canReview = canApproveDiscount(profile) && quotation.owner_id !== profile.id
  // A Manager opens a quotation to decide its discount and edits nothing else.
  const canEdit = canWriteSales(profile)
  const today = currentManilaDate()
  const status = shownQuotationStatus(quotation, today)

  return (
    <AppShell profile={profile} active={canEdit ? 'sales' : 'overview'}>
      <div className="breadcrumb">{canEdit ? <BackToList href="/sales?tab=quotations">Quotations</BackToList> : <BackToList href="/overview">Management reports</BackToList>}<span>/</span><span>{displayNumber('Q', quotation.quotation_number)}</span></div>
      <BackToCustomer customerId={quotation.customer_id} />
      <div className="page-heading"><div><h1>{displayNumber('Q', quotation.quotation_number)} · {customer?.name}</h1><p>Owned by {owner?.full_name ?? 'Sales'}{contact ? ` · Contact: ${contact.full_name}` : ''}{quotation.valid_until ? ` · Valid until ${formatCalendarDay(quotation.valid_until, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</p></div><div className="status-cluster"><span className={`workflow-status status-${quotation.approval_status}`}>{quotation.approval_status.replace('_', ' ')}</span><span className={`workflow-status status-${status}`}>{status}</span></div></div>
      <Notice message={notice.message} error={notice.error} />
      <NextStepBar step={quotationNextStep(quotation, { lineCount: lines.length, hasOrder: Boolean(order), today })} />

      {webshopOrder && differsFromWebshop(webshopOrder.netTotal, totals.subtotal) ? <div className="alert alert-error" role="alert">The webshop order total is {money(webshopOrder.netTotal)} excluding VAT. This quotation adds up to {money(totals.subtotal)}. Compare the lines with the webshop order below. A course missing from the catalogue is not added automatically.</div> : null}

      <div className="detail-layout">
        <section className="workspace-section" aria-labelledby="quote-lines-title">
          <div className="section-heading"><div><h2 id="quote-lines-title">Commercial lines</h2><p>These lines and prices are the offer. The order copies them.</p></div></div>
          {lines.length === 0 ? <EmptyState>No lines yet. Add at least one before submitting.</EmptyState> : <div className="table-wrap"><table className="stack-table"><thead><tr><th>Course</th><th>Modality</th><th>Participants</th><th>Delivery plan</th><th>Unit price</th><th>Line total</th><th><span className="sr-only">Action</span></th></tr></thead><tbody>{lines.map((line) => { const selectedSession = workspace.sessions.find((item) => item.id === line.session_id); return <tr key={line.id}><td data-label="Course">{courseName.get(line.course_id)}</td><td data-label="Modality">{LEARNING_TYPE_LABELS[line.learning_type]}</td><td data-label="Participants">{line.participant_count}</td><td data-label="Delivery plan"><span className="capitalize">{line.delivery_intent.replaceAll('_', ' ')}</span>{selectedSession ? <span className="cell-subtitle">{displayNumber('SES', selectedSession.session_number)} · {new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' }).format(new Date(selectedSession.starts_at))}</span> : null}</td><td data-label="Unit price">{money(Number(line.unit_price), line.currency)}<span className="cell-subtitle" data-testid="line-list-price" data-list-price={line.list_price ?? ''}>{line.list_price === null || line.list_price === undefined ? 'No approved list price' : `List ${money(Number(line.list_price), line.currency)} · net ${belowList(lineDiscount(line, Number(quotation.discount_percent)))}`}</span></td><td data-label="Line total">{money(Number(line.unit_price) * line.participant_count, line.currency)}</td><td className="cell-action">{canEdit && quotation.status === 'draft' ? <ActionForm name="sales-quotes-id-1" action={removeQuotationLineAction}><input type="hidden" name="quotation_id" value={quotation.id} /><input type="hidden" name="line_id" value={line.id} /><SubmitButton className="button-quiet button-small">Remove</SubmitButton></ActionForm> : null}</td></tr> })}</tbody></table></div>}

          {(byCurrency.length ? byCurrency : [{ currency: 'PHP', subtotal: 0, discount: 0, total: 0 }]).map((sum) => <div className="totals-panel" key={sum.currency}><div><span>Subtotal{byCurrency.length > 1 ? ` ${sum.currency}` : ''}</span><strong>{money(sum.subtotal, sum.currency)}</strong></div><div><span>Discount ({Number(quotation.discount_percent)}%)</span><strong>−{money(sum.discount, sum.currency)}</strong></div><div className="total-final"><span>Total{byCurrency.length > 1 ? ` ${sum.currency}` : ''}</span><strong>{money(sum.total, sum.currency)}</strong></div></div>)}
          {lines.length ? <p className="form-help" data-testid="effective-discount"><strong>Effective discount: {pricing.effective > 0 ? `${pricing.effective}%` : 'none'}.</strong> {APPROVAL_BASIS_TEXT[pricing.basis]} The effective discount compares the net price per seat with the approved list price. A lower unit price and a discount percent count together.</p> : null}

          {canEdit && quotation.status === 'draft' ? <ActionForm name="sales-quotes-id-2" action={addQuotationLineAction} className="workflow-form form-spaced">
            <input type="hidden" name="quotation_id" value={quotation.id} />
            <h3>Add course line</h3>
            <div className="field-grid field-grid-three">
              <label className="field"><span>Course</span><select name="course_id" required defaultValue=""><option value="" disabled>Choose course</option>{workspace.courses.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}</select></label>
              <label className="field"><span>Modality</span><select name="learning_type">{LEARNING_TYPES.map((type) => <option key={type} value={type}>{LEARNING_TYPE_LABELS[type]}</option>)}</select></label>
              <label className="field"><span>Participants</span><input name="participant_count" type="number" min="1" step="1" required /></label>
              <label className="field"><span>Unit price</span><input name="unit_price" inputMode="decimal" placeholder="45,000.00" required /></label>
              <label className="field"><span>Currency</span><input name="currency" defaultValue="PHP" minLength={3} maxLength={3} required /></label>
              <label className="field"><span>Delivery plan</span><select name="delivery_intent" defaultValue="operations_to_assign"><option value="operations_to_assign">Let Operations assign (recommended)</option><option value="existing_session">Reserve existing public session</option><option value="private_session">Create private session</option></select></label>
              <label className="field field-wide"><span>Public session <small>required only for existing-session delivery</small></span><select name="session_id" defaultValue=""><option value="">Choose a published public session</option>{sessionsByCourse.map(([courseId, sessions]) => <optgroup label={courseName.get(courseId) ?? 'Course unavailable'} key={courseId}>{sessions.map((session) => <option value={session.id} key={session.id}>{new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' }).format(new Date(session.starts_at))} · {session.learning_type} · {displayNumber('SES', session.session_number)}</option>)}</optgroup>)}</select></label>
            </div>
            <p className="form-help">An existing session must fit the course and the modality. The seats are reserved when the order is created.</p>
            <ListPriceHint prices={workspace.prices} />
            <SubmitButton>Add line</SubmitButton>
          </ActionForm> : null}
        </section>

        <aside className="action-panel" aria-label="Quotation actions">
          <h2>Quotation actions</h2>
          {canEdit && customer && !customer.sap_customer_number && ['draft', 'sent', 'accepted'].includes(quotation.status) ? <p className="td-warn" role="note">This customer has no SAP number. You can quote now. Operations receives the order only with the number. <Link className="table-link" href={`/customers/${customer.id}`}>Add it on the customer</Link></p> : null}
          {canEdit && quotation.status === 'draft' ? <ActionForm name="sales-quotes-id-3" action={updateQuotationDiscountAction} className="action-form"><input type="hidden" name="quotation_id" value={quotation.id} /><label className="field"><span>Discount percent</span><input name="discount_percent" type="number" min="0" max="100" step="0.01" defaultValue={Number(quotation.discount_percent)} /></label><SubmitButton className="button-secondary">Save discount</SubmitButton></ActionForm> : null}
          {canEdit && quotation.status === 'draft' && quotation.approval_status !== 'pending' ? <ActionForm name="sales-quotes-id-4" action={transitionQuotationAction}><input type="hidden" name="quotation_id" value={quotation.id} /><input type="hidden" name="transition" value="submit" /><SubmitButton disabled={!lines.length}>Submit quotation</SubmitButton></ActionForm> : null}
          {canEdit && quotation.status === 'draft' && (pricing.complimentary || quotation.complimentary_reason) ? <ActionForm name="sales-quotes-id-9" action={updateComplimentaryReasonAction} className="action-form"><input type="hidden" name="quotation_id" value={quotation.id} /><label className="field"><span>Reason for complimentary training <small>needed for a zero price</small></span><textarea name="complimentary_reason" rows={2} minLength={10} maxLength={500} defaultValue={quotation.complimentary_reason ?? ''} /></label><SubmitButton className="button-secondary">Save reason</SubmitButton></ActionForm> : null}
          {quotation.approval_status === 'pending' ? <p className="action-note">This price waits for a Manager. {APPROVAL_BASIS_TEXT[pricing.basis === 'within_limit' ? 'discount_above_limit' : pricing.basis]}{pricing.complimentary && !quotation.complimentary_reason ? ' Add the reason first. The Manager cannot approve a zero price without one.' : ''}{quotation.complimentary_reason ? ` Reason given: ${quotation.complimentary_reason}` : ''}</p> : null}
          {quotation.approval_status === 'rejected' ? <div className="action-note" role="note" aria-label="Discount decision">
            <p><strong>Price rejected</strong>{rejection ? <> on {formatCalendarDay(manilaDateKey(rejection.decidedAt), { day: 'numeric', month: 'short', year: 'numeric' })}{rejection.decidedBy ? ` by ${rejection.decidedBy}` : ''}{rejection.discountPercent !== null ? ` (${rejection.discountPercent}% below list was asked)` : ''}</> : null}.</p>
            {rejection ? <p><strong>Reason:</strong> {rejection.reason}</p> : null}
            {quotation.status === 'draft' ? <p>What to do: bring the net price to within {DISCOUNT_LIMIT_PERCENT}% of the list price or change the lines, then submit the quotation again. A larger price cut goes back to a Manager.</p> : null}
          </div> : null}
          {quotation.approval_status === 'pending' && canReview ? <div className="action-stack"><ActionForm name="sales-quotes-id-5" action={transitionQuotationAction}><input type="hidden" name="quotation_id" value={quotation.id} /><input type="hidden" name="transition" value="approve" /><input type="hidden" name="seen_at" value={seenAt ?? ''} /><SubmitButton>Approve and issue</SubmitButton></ActionForm><ActionForm name="sales-quotes-id-6" action={transitionQuotationAction} className="action-form"><input type="hidden" name="quotation_id" value={quotation.id} /><input type="hidden" name="transition" value="reject" /><input type="hidden" name="seen_at" value={seenAt ?? ''} /><label className="field"><span>Rejection reason</span><textarea name="reason" minLength={5} rows={2} required /></label><SubmitButton className="button-secondary">Reject price</SubmitButton></ActionForm></div> : null}
          {canEdit && quotation.status === 'sent' ? <ActionForm name="sales-quotes-id-7" action={transitionQuotationAction}><input type="hidden" name="quotation_id" value={quotation.id} /><input type="hidden" name="transition" value="accept" /><SubmitButton>Record customer acceptance</SubmitButton></ActionForm> : null}
          {canEdit && quotation.status === 'sent' ? <details><summary>The customer declined</summary><ActionForm name="sales-quotes-id-10" action={transitionQuotationAction} className="action-form"><input type="hidden" name="quotation_id" value={quotation.id} /><input type="hidden" name="transition" value="decline" /><label className="field"><span>Reason</span><textarea name="reason" rows={2} minLength={5} maxLength={1000} required /></label><p className="form-help">The lead closes as lost with the same reason.</p><SubmitButton className="button-secondary">Record as declined</SubmitButton></ActionForm></details> : null}
          {quotation.closed_reason ? <p className="action-note"><strong>Declined because:</strong> {quotation.closed_reason}</p> : null}
          {canEdit && quotation.status === 'accepted' && !order ? <ActionForm name="sales-quotes-id-8" action={convertQuotationAction}><input type="hidden" name="quotation_id" value={quotation.id} /><SubmitButton>Create order</SubmitButton></ActionForm> : null}
          {canEdit && order ? <Link className="button" href={`/sales/orders/${order.id}`}>Open {displayNumber('ORD', order.order_number)}</Link> : null}
          {canEdit && !order && ['draft', 'sent', 'accepted'].includes(quotation.status) ? <SalesContact inquiryId={quotation.inquiry_id} customerId={quotation.customer_id} contactId={quotation.contact_id} contacts={workspace.contacts} returnTo={`/sales/quotes/${quotation.id}`} /> : null}
          <p className="action-note">Every step stays in the history of this quotation.</p>
        </aside>
      </div>
      {mailboxImport ? <MailboxImportPanel record={mailboxImport} /> : null}
      <SalesFormPanel requests={formRequests} />
    </AppShell>
  )
}
