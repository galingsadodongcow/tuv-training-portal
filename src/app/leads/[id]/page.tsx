import { BackToList } from '@/components/ui/BackToList'
import { BackToCustomer } from '@/features/customers/CustomerReturn'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { MailboxImportPanel } from '@/features/mailbox/MailboxImportPanel'
import { getMailboxImport } from '@/features/mailbox/queries'
import { closeLeadAction, createQuotationAction, qualifyInquiryAction, updateFollowUpAction } from '@/features/sales/actions'
import { SalesContact } from '@/features/sales/SalesContact'
import { LeadOwner } from '@/features/sales/LeadOwner'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { NextStepBar } from '@/features/sales/RecordParts'
import { displayNumber, LEAD_CHANNELS, leadNextStep } from '@/features/sales/rules'
import { getFormRequests } from '@/features/salesForm/queries'
import { SalesFormPanel } from '@/features/salesForm/SalesFormPanel'
import { REQUEST_LABELS } from '@/features/salesForm/types'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { LeadCampaigns } from '@/features/marketing/LeadCampaigns'
import { canManageLead, canWriteSales, canManageMarketingAs } from '@/lib/permissions'

export const metadata = { title: 'Lead' }

export default async function LeadPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [{ id }, notice, workspace] = await Promise.all([params, searchParams, getCommercialWorkspace('contacts', 'courses', 'customers', 'inquiries', 'orders', 'profiles', 'quotations')])
  const inquiry = workspace.inquiries.find((item) => item.id === id)
  if (!inquiry) notFound()

  const [record, formRequests] = await Promise.all([getMailboxImport(id), getFormRequests(id)])
  const isOrder = record?.details.kind === 'order'
  // The request that opened this lead. Later registrations only bring names for its order.
  const formRequest = formRequests.find((item) => !item.order_line_id)
  const isRegistration = formRequest?.request_type === 'registration'
  const customer = workspace.customers.find((item) => item.id === inquiry.customer_id)
  const contact = workspace.contacts.find((item) => item.id === inquiry.contact_id)
  const course = workspace.courses.find((item) => item.id === inquiry.course_id)
  // Quotations and orders keep their own access rules, so these exist only for people allowed to open them.
  const quotation = workspace.quotations.find((item) => item.inquiry_id === id)
  const order = workspace.orders.find((item) => item.inquiry_id === id)
  const canWork = inquiry.owner_id !== null && canManageLead(profile, inquiry.owner_id)
  const readyToQuote = inquiry.status === 'qualified' || ((isOrder || isRegistration) && inquiry.status === 'new')

  return <AppShell profile={profile} active="leads">
    <div className="breadcrumb"><BackToList href="/leads">Leads</BackToList><span>/</span><span>{displayNumber('INQ', inquiry.inquiry_number)}</span></div>
    <BackToCustomer customerId={inquiry.customer_id} />
    <div className="page-heading"><div><p className="eyebrow">{isOrder ? 'Webshop order' : record ? 'Online enquiry' : formRequest ? REQUEST_LABELS[formRequest.request_type] : 'Lead'}</p><h1>{displayNumber('INQ', inquiry.inquiry_number)} · {customer?.name}</h1><p>{inquiry.channel ? LEAD_CHANNELS[inquiry.channel] : 'Channel not recorded'}</p></div><span className={`workflow-status status-${inquiry.status}`}>{inquiry.status}</span></div>
    <Notice message={notice.message} error={notice.error} />
    <NextStepBar step={leadNextStep(inquiry, { isOrder, isRegistration, hasQuotation: Boolean(quotation) })} />

    <div className="detail-layout">
      <section className="workspace-section" aria-labelledby="lead-title">
        <div className="section-heading"><h2 id="lead-title">Lead details</h2></div>
        <dl className="detail-grid">
          <div><dt>Customer</dt><dd><Link className="table-link" href={`/customers/${inquiry.customer_id}`}>{customer?.name}</Link></dd></div>
          <div><dt>Contact</dt><dd>{contact ? [contact.full_name, contact.email, contact.phone].filter(Boolean).join(' · ') : 'Not recorded'}</dd></div>
          <div><dt>Course</dt><dd>{course ? `${course.code} · ${course.title}` : isOrder ? 'See the webshop order' : 'To confirm'}</dd></div>
          <div><dt>Participants</dt><dd>{inquiry.participant_estimate ?? (isOrder ? 'See the webshop order' : 'Not recorded')}</dd></div>
          <div><dt>Next action</dt><dd>{inquiry.next_action ?? 'Not recorded'}</dd></div>
          <div><dt>Follow-up date</dt><dd>{inquiry.follow_up_on ? formatCalendarDay(inquiry.follow_up_on, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not recorded'}</dd></div>
          {inquiry.closed_reason ? <div className="detail-wide"><dt>Closed because</dt><dd>{inquiry.closed_reason}</dd></div> : null}
          {record ? null : <div className="detail-wide"><dt>Requirement</dt><dd>{inquiry.requirement_summary}</dd></div>}
        </dl>
      </section>
      <aside className="action-panel" aria-label="Lead actions">
        <h2>Sales owner</h2>
        <LeadOwner inquiry={inquiry} profile={profile} salesProfiles={workspace.profiles.filter((item) => item.role === 'sales')} returnTo={`/leads/${id}`} />
        {canWork && customer && !customer.sap_customer_number && !['won', 'lost'].includes(inquiry.status) ? <p className="td-warn" role="note">This customer has no SAP number yet. The order needs it. <Link className="table-link" href={`/customers/${customer.id}`}>Open customer</Link></p> : null}
        {canWork && inquiry.status === 'new' && !isOrder && !isRegistration ? <ActionForm name="leads-id-1" action={qualifyInquiryAction}><input type="hidden" name="inquiry_id" value={id} /><input type="hidden" name="return_to" value={`/leads/${id}`} /><SubmitButton>Qualify</SubmitButton></ActionForm> : null}
        {canWork && readyToQuote ? <ActionForm name="leads-id-2" action={createQuotationAction}><input type="hidden" name="inquiry_id" value={id} /><input type="hidden" name="return_to" value={`/leads/${id}`} /><SubmitButton>Create quote</SubmitButton></ActionForm> : null}
        {canWork && !['won', 'lost'].includes(inquiry.status) ? <details open={Boolean(inquiry.follow_up_on && inquiry.follow_up_on < currentManilaDate())}><summary>Next action and follow-up date</summary><ActionForm name="lead-follow-up" action={updateFollowUpAction} className="action-form"><input type="hidden" name="inquiry_id" value={id} /><input type="hidden" name="return_to" value={`/leads/${id}`} />
          <label className="field"><span>Next action</span><input name="next_action" minLength={3} maxLength={300} defaultValue={inquiry.next_action ?? ''} placeholder="Call to confirm dates" /></label>
          <label className="field"><span>Follow-up date</span><input name="follow_up_on" type="date" defaultValue={inquiry.follow_up_on ?? ''} /></label>
          <SubmitButton className="button-secondary">Save follow-up</SubmitButton></ActionForm></details> : null}
        {canWork && !order && inquiry.status !== 'lost' ? <SalesContact inquiryId={id} customerId={inquiry.customer_id} contactId={inquiry.contact_id} contacts={workspace.contacts} returnTo={`/leads/${id}`} /> : null}
        {canWork && !['won', 'lost'].includes(inquiry.status) ? <details><summary>Close this lead as lost</summary><ActionForm name="lead-close" action={closeLeadAction} className="action-form"><input type="hidden" name="inquiry_id" value={id} /><input type="hidden" name="return_to" value={`/leads/${id}`} />
          <label className="field"><span>Reason</span><textarea name="reason" rows={2} minLength={5} maxLength={1000} required /></label>
          <p className="form-help">{quotation ? 'The open quotation is recorded as declined with the same reason. ' : ''}A closed lead stays closed. Record a new inquiry if the customer returns.</p>
          <SubmitButton className="button-secondary">Close as lost</SubmitButton></ActionForm></details> : null}
        {quotation && canWork ? <Link className="button button-secondary" href={`/sales/quotes/${quotation.id}`}>Open {displayNumber('Q', quotation.quotation_number)}</Link> : null}
        {order ? <Link className="button button-secondary" href={`/sales/orders/${order.id}`}>Open {displayNumber('ORD', order.order_number)}</Link> : null}
      </aside>
    </div>
    <LeadCampaigns inquiryId={id} mayRecord={canWork || canManageMarketingAs(profile)} mayManageMarketing={canManageMarketingAs(profile)} />
    {record ? <MailboxImportPanel record={record} /> : null}
    <SalesFormPanel requests={formRequests} comparesBilling={canWriteSales(profile)} />
  </AppShell>
}
