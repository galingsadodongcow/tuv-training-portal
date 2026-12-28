import { BackToList } from '@/components/ui/BackToList'
import Link from 'next/link'
import { currentManilaDate, manilaDateKey } from '@/features/delivery/calendar'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { Notice } from '@/components/ui/Notice'
import { SortSelect } from '@/components/ui/SortSelect'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { RememberCustomer } from '@/features/customers/CustomerReturn'
import { CUSTOMER_TABS, customerAttention, customerReturnPath, customerTab } from '@/features/customers/customer360'
import { STAGE_LABELS, customerStage } from '@/features/customers/customerList'
import { archiveCustomerAction, createContactAction, updateContactAction, updateCustomerAction, updateSapNumberAction } from '@/features/sales/actions'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { RecordUnavailable } from '@/features/sales/RecordParts'
import { displayNumber, isOverdueInquiry, LEAD_CHANNELS, shownQuotationStatus } from '@/features/sales/rules'
import { BillingPanel } from '@/features/salesForm/BillingPanel'
import { getBilling } from '@/features/salesForm/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { pageRows, readListState, sortRows, type SortChoice } from '@/lib/listState'
import { canApproveDiscount, canAssignLeads, canManageLead, canViewCustomers, canViewSales, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Customer' }

const words = (value: string) => value.replaceAll('_', ' ')
const day = (value: string | null | undefined) => value ? manilaDateKey(value) : '—'

/** A record that this role does not open shows as text, not as a link into a refusal. */
function ActivityRow({ item }: { item: { code: string; href: string | null; title: string; at: string; detail: string } }) {
  const content = <><span className="code">{item.code}</span><div><strong>{item.title}</strong><p>{day(item.at)} · {item.detail}</p></div></>
  return item.href ? <Link className="timeline-item" href={item.href}>{content}</Link> : <div className="timeline-item">{content}</div>
}

const CONTACT_ORDERS = [['name.asc', 'Name, A to Z'], ['added.desc', 'Newest first'], ['added.asc', 'Oldest first']] as const
const BY_DATE: SortChoice[] = [['created.desc', 'Newest first'], ['created.asc', 'Oldest first']]
const URGENT: SortChoice = ['priority.asc', 'Most urgent first']
/** Columns and orders of each list. The first column is the usual one, newest first. Only open records have an urgency. */
const TAB_LISTS: Record<string, { columns: readonly string[]; orders: SortChoice[] }> = {
  leads: { columns: ['created', 'owner', 'followup', 'status', 'priority'], orders: [...BY_DATE, URGENT] },
  quotations: { columns: ['created', 'owner', 'discount', 'approval', 'valid', 'status', 'priority'], orders: [...BY_DATE, URGENT] },
  orders: { columns: ['created', 'owner', 'start', 'sent', 'status', 'priority'], orders: [...BY_DATE, URGENT] },
  training: { columns: ['starts', 'course', 'seats', 'status', 'order'], orders: [['starts.desc', 'Latest session first'], ['starts.asc', 'Earliest session first'], ['course.asc', 'Course, A to Z']] },
  activity: { columns: ['created'], orders: BY_DATE },
}

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string; edit?: string; add?: string; check?: string; sort?: string; dir?: string; page?: string; message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewCustomers(profile.role)) redirect('/?refused=1')
  const [{ id }, query, workspace] = await Promise.all([params, searchParams, getCommercialWorkspace('contacts', 'courses', 'customers', 'inquiries', 'orderLines', 'orders', 'profiles', 'quotations', 'reservations', 'sessions')])
  const customer = workspace.customers.find((item) => item.id === id)
  if (!customer) return <AppShell profile={profile} active="customers"><RecordUnavailable what="customer" backHref="/customers" backLabel="Open the customer directory" /></AppShell>

  const mayWrite = canWriteSales(profile)
  const mayOpenQuotes = canViewSales(profile.role) || canApproveDiscount(profile)
  const tab = customerTab(query.tab)
  const here = customerReturnPath(id, tab)
  const tabHref = (key: string) => customerReturnPath(id, key)
  const withParam = (path: string, param: string) => `${path}${path.includes('?') ? '&' : '?'}${param}`
  const contacts = workspace.contacts.filter((item) => item.customer_id === id)
  const inquiries = workspace.inquiries.filter((item) => item.customer_id === id)
  const quotations = workspace.quotations.filter((item) => item.customer_id === id)
  const orders = workspace.orders.filter((item) => item.customer_id === id)
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const contactName = new Map(contacts.map((item) => [item.id, item.full_name]))
  const courseName = new Map(workspace.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const now = new Date().toISOString()
  // Follow-ups and deadlines are business dates, so "today" is the day in Manila, as on My Work.
  const today = currentManilaDate()

  // Training history: the sessions the customer's order lines sit in. Seats, no participant names.
  const orderOf = new Map(orders.map((item) => [item.id, item]))
  const sessionOf = new Map(workspace.sessions.map((item) => [item.id, item]))
  const reservedSession = new Map(workspace.reservations.filter((item) => item.status !== 'released').map((item) => [item.order_line_id, item.session_id]))
  const trainings = workspace.orderLines.filter((line) => orderOf.has(line.order_id)).flatMap((line) => {
    const sessionId = line.session_id ?? reservedSession.get(line.id)
    if (!sessionId) return []
    return [{ line, order: orderOf.get(line.order_id)!, session: sessionOf.get(sessionId) }]
  }).sort((a, b) => (b.session?.starts_at ?? '').localeCompare(a.session?.starts_at ?? ''))
  const upcoming = trainings.filter((item) => item.session && item.session.starts_at > now && !['cancelled', 'completed'].includes(item.session.status)).length

  const stage = customerStage(customer, orders.length)
  const attention = customerAttention({ sapNumber: customer.sap_customer_number, ownCompany: customer.is_own_company, activeContacts: contacts.filter((item) => item.is_active).length, inquiries, quotations, orders, upcomingSessions: upcoming, today })
  const counts: Record<string, number | null> = { overview: null, contacts: contacts.length, leads: inquiries.length, quotations: quotations.length, orders: orders.length, training: trainings.length, activity: null }
  const activity = [
    ...inquiries.map((item) => ({ at: item.created_at, code: displayNumber('INQ', item.inquiry_number), href: `/leads/${item.id}`, title: `Lead recorded · ${item.status}`, detail: item.requirement_summary })),
    ...quotations.map((item) => ({ at: item.created_at, code: displayNumber('Q', item.quotation_number), href: mayOpenQuotes ? `/sales/quotes/${item.id}` : null, title: `Quotation created · ${shownQuotationStatus(item, today)}`, detail: `${Number(item.effective_discount_percent ?? item.discount_percent)}% below list · approval ${words(item.approval_status)}` })),
    ...orders.map((item) => ({ at: item.created_at, code: displayNumber('ORD', item.order_number), href: `/sales/orders/${item.id}`, title: `Order created · ${words(item.status)}`, detail: `Requested start ${item.requested_start_date ?? 'not set'}` })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const list = TAB_LISTS[tab] ?? TAB_LISTS.activity
  const state = readListState<string>(query, list.columns, { sort: list.columns[0], dir: 'desc' })
  const pagerQuery = { tab: tab === 'overview' ? undefined : tab, sort: query.sort, dir: query.dir, page: query.page }
  const sortProps = { path: `/customers/${id}`, query: pagerQuery, state }
  const sortBy = (rows: unknown[]) => rows.length > 1 ? <AutoFilters path={`/customers/${id}`} keep={{ tab }} label={`Sort ${tab}`}><SortSelect state={state} usual={`${list.columns[0]}.desc`} choices={list.orders} /></AutoFilters> : null
  const editingSap = mayWrite && query.edit === 'sap'
  // Tax numbers are for the people who sell to this customer. The database gives the row to nobody else.
  const ownLead = inquiries.find((item) => item.owner_id && canManageLead(profile, item.owner_id))
  const billing = tab === 'overview' && mayWrite && (ownLead || canManageLead(profile, null)) ? await getBilling(id) : undefined
  const editingDetails = mayWrite && query.edit === 'details'
  const mayArchive = canAssignLeads(profile)
  const editedContact = mayWrite && tab === 'contacts' ? contacts.find((item) => item.id === query.edit) : undefined
  const addingContact = mayWrite && query.add === 'contact'
  const tabTitle = CUSTOMER_TABS.find((item) => item.key === tab)!.label
  const stageClass = stage === 'archived' ? 'archived' : stage === 'customer' ? 'active' : 'new'

  return (
    <AppShell profile={profile} active="customers">
      <RememberCustomer id={id} name={customer.name} href={here} />
      <div className="breadcrumb"><BackToList href="/customers">Customers</BackToList><span>/</span><span>{customer.name}</span></div>
      <div className="page-heading">
        <div><h1>{customer.name}</h1>
          <p>SAP number: {customer.sap_customer_number ? <span className="code">{customer.sap_customer_number}</span> : customer.is_own_company ? 'not needed, own company' : 'not recorded'} · {customer.industry ?? 'Industry not recorded'} · <span className={`workflow-status status-${stageClass}`}>{STAGE_LABELS[stage]}</span></p></div>
        {mayWrite && stage !== 'archived' ? <div className="heading-actions">{!customer.sap_customer_number && !customer.is_own_company && orders.length ? <Link className="button" href={`/customers/${id}?edit=sap#sap-title`}>Add SAP number</Link> : <Link className="button" href={`/sales?new=1&customer=${id}`}>New inquiry</Link>}</div> : null}
      </div>
      <Notice message={query.message} error={query.error} />

      <nav className="summary-line" aria-label="Needs attention">
        {attention.length === 0 ? <span className="summary-item summary-item-empty">Nothing is waiting for this customer.</span>
          : attention.map((item) => <Link key={item.key} href={item.key === 'sap' && mayWrite ? `/customers/${id}?edit=sap#sap-title` : tabHref(item.tab)} className={`summary-item${item.urgent ? ' summary-item-urgent' : ''}`}>{item.label}</Link>)}
      </nav>

      <nav className="tabs" aria-label="Customer sections">
        {CUSTOMER_TABS.map((item) => <Link key={item.key} href={tabHref(item.key)} className={`tab${item.key === tab ? ' tab-active' : ''}`} aria-current={item.key === tab ? 'page' : undefined}>{item.label}{counts[item.key] !== null ? <> <span className="tab-count">{counts[item.key]}</span></> : null}</Link>)}
      </nav>

      {tab === 'overview' ? <>
        {customer.is_own_company ? null : <section className="workspace-section" aria-labelledby="sap-title">
          <div className="section-heading"><div><h2 id="sap-title">SAP customer number</h2><p>Sales records this number before an order goes to Operations.</p></div>
            <div className="heading-actions"><strong>{customer.sap_customer_number ?? 'Not recorded'}</strong>{mayWrite && !editingSap ? <Link className="button button-secondary button-small" href={`/customers/${id}?edit=sap#sap-title`}>{customer.sap_customer_number ? 'Edit SAP number' : 'Add SAP number'}</Link> : null}</div></div>
          {editingSap ? <ActionForm name="customers-id-1" action={updateSapNumberAction} className="search-form"><input type="hidden" name="customer_id" value={customer.id} /><label className="field"><span>{customer.sap_customer_number ? 'Correct the number' : 'Add the number'}</span><input name="sap_customer_number" inputMode="numeric" pattern="[0-9]{5,10}" title="5 to 10 digits" defaultValue={customer.sap_customer_number ?? ''} required /></label><SubmitButton className="button-secondary">Save SAP number</SubmitButton><Link className="button button-quiet" href={`/customers/${id}`}>Cancel</Link></ActionForm> : null}
        </section>}
        {billing !== undefined && !customer.is_own_company ? <BillingPanel customer={customer} billing={billing} contacts={contacts} people={workspace.profiles} salesOwner={(ownLead?.owner_id && profileName.get(ownLead.owner_id)) || profile.full_name} editing={query.edit === 'billing'} /> : null}
        <section className="workspace-section" aria-labelledby="details-title">
          <div className="section-heading"><div><h2 id="details-title">Company details</h2></div>{mayWrite && !editingDetails ? <Link className="button button-secondary button-small" href={`/customers/${id}?edit=details#details-title`}>Edit details</Link> : null}</div>
          {editingDetails ? <ActionForm name="customers-id-3" action={updateCustomerAction} className="workflow-form"><input type="hidden" name="customer_id" value={customer.id} />
            {(['name', 'email_domain', 'industry', 'address'] as const).map((key) => <input key={key} type="hidden" name={`seen_${key}`} value={customer[key] ?? ''} />)}
            <div className="field-grid"><label className="field"><span>Company name</span><input name="name" minLength={2} maxLength={160} defaultValue={customer.name} required /></label><label className="field"><span>Email domain</span><input name="email_domain" defaultValue={customer.email_domain ?? ''} placeholder="company.com" /></label><label className="field"><span>Industry</span><input name="industry" maxLength={100} defaultValue={customer.industry ?? ''} /></label><label className="field"><span>Address</span><input name="address" maxLength={500} defaultValue={customer.address ?? ''} /></label></div>
            {query.check === '1' ? <label className="check-field"><input type="checkbox" name="confirm_different" value="yes" /> <span>This is a different company</span></label> : null}
            <div className="row-actions"><SubmitButton>Save details</SubmitButton><Link className="button button-quiet" href={`/customers/${id}`}>Cancel</Link></div></ActionForm> : null}
          <dl className="detail-grid">
            <div><dt>Industry</dt><dd>{customer.industry ?? 'Not recorded'}</dd></div>
            <div><dt>Email domain</dt><dd>{customer.email_domain ?? 'Not recorded'}</dd></div>
            <div><dt>Main contact</dt><dd>{contacts.find((item) => item.is_active) ? <Link className="table-link" href={tabHref('contacts')}>{contacts.find((item) => item.is_active)!.full_name}</Link> : 'No active contact'}</dd></div>
            <div><dt>Status</dt><dd>{STAGE_LABELS[stage]}{stage === 'prospect' ? profile.role === 'sales' && !profile.is_sales_supervisor ? ' · no order of yours' : ' · no order yet' : stage === 'customer' ? ` · ${orders.length} ${orders.length === 1 ? 'order' : 'orders'}` : ''}</dd></div>
            <div className="detail-wide"><dt>Address</dt><dd>{customer.address ?? 'Not recorded'}</dd></div>
          </dl>
          {mayArchive && !customer.is_own_company ? <details><summary>{stage === 'archived' ? 'Restore this company' : 'Archive this company'}</summary><ActionForm name="customers-id-4" action={archiveCustomerAction} className="action-form"><input type="hidden" name="customer_id" value={customer.id} /><input type="hidden" name="step" value={stage === 'archived' ? 'restore' : 'archive'} /><p className="form-help">{stage === 'archived' ? 'The company returns to the directory and to every choice list.' : 'An archived company leaves the directory. Its history stays. Open leads and orders are closed first.'}</p><SubmitButton className="button-secondary">{stage === 'archived' ? 'Restore company' : 'Archive company'}</SubmitButton></ActionForm></details> : null}
        </section>
        <section className="workspace-section" aria-labelledby="recent-title">
          <div className="section-heading"><div><h2 id="recent-title">Latest activity</h2></div>{activity.length > 5 ? <Link className="table-link" href={tabHref('activity')}>All activity</Link> : null}</div>
          {activity.length === 0 ? <EmptyState>No leads, quotations or orders are visible to you for this customer.</EmptyState> : <div className="timeline-list">{activity.slice(0, 5).map((item) => <ActivityRow key={item.code} item={item} />)}</div>}
        </section>
      </> : null}

      {tab !== 'overview' ? <section className="workspace-section" aria-labelledby="tab-title">
        <div className="section-heading"><div><h2 id="tab-title">{tabTitle}</h2>{tab === 'training' ? <p>Sessions and seats from this customer’s orders.</p> : tab === 'activity' ? <p>Records you are allowed to see.</p> : null}</div>
          {tab === 'contacts' && mayWrite && !addingContact ? <Link className="button button-small" href={withParam(tabHref('contacts'), 'add=contact')}>Add contact</Link> : null}
          {tab === 'leads' && mayWrite && stage !== 'archived' ? <Link className="button button-small" href={`/sales?new=1&customer=${id}`}>New inquiry</Link> : null}
        </div>

        {tab === 'contacts' ? <>
          {addingContact ? <ActionForm name="customers-id-2" action={createContactAction} className="workflow-form"><input type="hidden" name="customer_id" value={customer.id} /><div className="field-grid field-grid-three"><label className="field"><span>Full name</span><input name="full_name" minLength={2} maxLength={120} required /></label><label className="field"><span>Job title</span><input name="job_title" maxLength={100} /></label><label className="field"><span>Email</span><input name="email" type="email" /></label><label className="field"><span>Phone</span><input name="phone" /></label></div><div className="row-actions"><SubmitButton>Save contact</SubmitButton><Link className="button button-quiet" href={tabHref('contacts')}>Cancel</Link></div></ActionForm> : null}
          {editedContact ? <ActionForm key={editedContact.id} name={`contact-${editedContact.id}`} action={updateContactAction} className="workflow-form" aria-label={`Edit ${editedContact.full_name}`}><input type="hidden" name="customer_id" value={customer.id} /><input type="hidden" name="contact_id" value={editedContact.id} />
            {(['full_name', 'job_title', 'email', 'phone'] as const).map((key) => <input key={key} type="hidden" name={`seen_${key}`} value={editedContact[key] ?? ''} />)}
            <div className="field-grid field-grid-three"><label className="field"><span>Full name</span><input name="full_name" minLength={2} maxLength={120} defaultValue={editedContact.full_name} required /></label><label className="field"><span>Job title</span><input name="job_title" maxLength={100} defaultValue={editedContact.job_title ?? ''} /></label><label className="field"><span>Email</span><input name="email" type="email" defaultValue={editedContact.email ?? ''} /></label><label className="field"><span>Phone</span><input name="phone" defaultValue={editedContact.phone ?? ''} /></label></div><div className="row-actions"><SubmitButton>Save contact</SubmitButton><Link className="button button-quiet" href={tabHref('contacts')}>Cancel</Link></div></ActionForm> : null}
          {contacts.length === 0 ? <EmptyState>No contacts yet.</EmptyState> : <SortTable name="customer-contacts" className="stack-table" columns={[{ label: 'Name', sort: 'name' }, { label: 'Role', sort: 'role' }, { label: 'Email', sort: 'email' }, { label: 'Phone' }, { label: 'Status', sort: 'status' }, ...(mayWrite ? [{ label: 'Actions' }] : [])]} usual="name.asc" choices={CONTACT_ORDERS} extra={{ added: 'date' }} rows={contacts.map((contact) => ({ id: contact.id, sort: { name: contact.full_name, role: contact.job_title, email: contact.email, status: contact.is_active ? 0 : 1, added: contact.created_at }, row: <tr><td data-label="Name" className="cell-strong">{contact.full_name}</td><td data-label="Role">{contact.job_title ?? '—'}</td><td data-label="Email">{contact.email ? <a className="table-link" href={`mailto:${contact.email}`}>{contact.email}</a> : '—'}</td><td data-label="Phone">{contact.phone ?? '—'}</td><td data-label="Status"><span className={`workflow-status status-${contact.is_active ? 'active' : 'archived'}`}>{contact.is_active ? 'active' : 'inactive'}</span></td>{mayWrite ? <td data-label="Actions"><div className="row-actions"><Link className="table-link" href={withParam(tabHref('contacts'), `edit=${contact.id}#tab-title`)} aria-label={`Edit ${contact.full_name}`}>Edit</Link>{mayArchive ? <ActionForm name={`archive-${contact.id}`} action={archiveCustomerAction}><input type="hidden" name="customer_id" value={customer.id} /><input type="hidden" name="contact_id" value={contact.id} /><input type="hidden" name="step" value={contact.is_active ? 'archive' : 'restore'} /><SubmitButton className="button-quiet button-small" aria-label={`${contact.is_active ? 'Archive' : 'Restore'} ${contact.full_name}`}>{contact.is_active ? 'Archive' : 'Restore'}</SubmitButton></ActionForm> : null}</div></td> : null}</tr> }))} />}
        </> : null}

        {tab === 'leads' ? (() => {
          const page = pageRows(sortRows(inquiries, (item) => state.sort === 'owner' ? item.owner_id && profileName.get(item.owner_id) : state.sort === 'followup' ? item.follow_up_on : state.sort === 'status' ? item.status : state.sort === 'priority' ? (['won', 'lost'].includes(item.status) ? null : item.follow_up_on) : item.created_at, state.dir), state.page)
          return inquiries.length === 0 ? <EmptyState>No leads are visible to you for this customer.</EmptyState> : <>{sortBy(inquiries)}<div className="table-wrap"><table className="stack-table"><thead><tr><SortHeader {...sortProps} column="created" kind="date">Lead</SortHeader><th scope="col">Requirement</th><SortHeader {...sortProps} column="owner">Sales owner</SortHeader><SortHeader {...sortProps} column="followup" kind="due">Follow-up</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader></tr></thead><tbody>{page.rows.map((item) => <tr key={item.id}><td data-label="Lead"><Link className="code table-link" href={`/leads/${item.id}`}>{displayNumber('INQ', item.inquiry_number)}</Link><span className="cell-subtitle">{day(item.created_at)}{item.channel ? ` · ${LEAD_CHANNELS[item.channel]}` : ''}</span></td><td data-label="Requirement"><span className="cell-clip" title={item.requirement_summary}>{item.requirement_summary}</span><span className="cell-subtitle">{item.course_id ? courseName.get(item.course_id) ?? 'Course' : 'Course to confirm'}{item.contact_id && contactName.get(item.contact_id) ? ` · ${contactName.get(item.contact_id)}` : ''}</span></td><td data-label="Sales owner">{item.owner_id ? profileName.get(item.owner_id) ?? 'Former sales member' : 'Unassigned'}</td><td data-label="Follow-up">{item.follow_up_on ?? '—'}{isOverdueInquiry(item, today) ? <span className="cell-subtitle cell-warning">Overdue</span> : null}</td><td data-label="Status"><span className={`workflow-status status-${item.status}`}>{item.status}</span></td></tr>)}</tbody></table></div><Pager path={`/customers/${id}`} query={pagerQuery} page={page} noun="leads" /></>
        })() : null}

        {tab === 'quotations' ? (() => {
          const page = pageRows(sortRows(quotations, (item) => state.sort === 'owner' ? profileName.get(item.owner_id) : state.sort === 'discount' ? Number(item.effective_discount_percent ?? item.discount_percent) : state.sort === 'approval' ? item.approval_status : state.sort === 'valid' ? item.valid_until : state.sort === 'status' ? shownQuotationStatus(item, today) : state.sort === 'priority' ? (['draft', 'sent'].includes(item.status) ? item.valid_until : null) : item.created_at, state.dir), state.page)
          return quotations.length === 0 ? <EmptyState>No quotations are visible to you for this customer.</EmptyState> : <>{sortBy(quotations)}<div className="table-wrap"><table className="stack-table"><thead><tr><SortHeader {...sortProps} column="created" kind="date">Quotation</SortHeader><SortHeader {...sortProps} column="owner">Sales owner</SortHeader><SortHeader {...sortProps} column="discount" kind="number">Below list</SortHeader><SortHeader {...sortProps} column="approval">Approval</SortHeader><SortHeader {...sortProps} column="valid" kind="due">Valid until</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader></tr></thead><tbody>{page.rows.map((item) => <tr key={item.id}><td data-label="Quotation">{mayOpenQuotes ? <Link className="code table-link" href={`/sales/quotes/${item.id}`}>{displayNumber('Q', item.quotation_number)}</Link> : <span className="code">{displayNumber('Q', item.quotation_number)}</span>}<span className="cell-subtitle">{day(item.created_at)}</span></td><td data-label="Sales owner">{profileName.get(item.owner_id) ?? 'Former sales member'}</td><td data-label="Below list">{Number(item.effective_discount_percent ?? item.discount_percent)}%</td><td data-label="Approval">{words(item.approval_status)}</td><td data-label="Valid until">{item.valid_until ?? '—'}</td><td data-label="Status"><span className={`workflow-status status-${shownQuotationStatus(item, today)}`}>{shownQuotationStatus(item, today)}</span></td></tr>)}</tbody></table></div><Pager path={`/customers/${id}`} query={pagerQuery} page={page} noun="quotations" /></>
        })() : null}

        {tab === 'orders' ? (() => {
          const page = pageRows(sortRows(orders, (item) => state.sort === 'owner' ? profileName.get(item.sales_owner_id) : state.sort === 'start' ? item.requested_start_date : state.sort === 'sent' ? item.handoff_sent_at : state.sort === 'status' ? item.status : state.sort === 'priority' ? (['completed', 'cancelled'].includes(item.status) ? null : item.requested_start_date) : item.created_at, state.dir), state.page)
          return orders.length === 0 ? <EmptyState>No orders are visible to you for this customer.</EmptyState> : <>{sortBy(orders)}<div className="table-wrap"><table className="stack-table"><thead><tr><SortHeader {...sortProps} column="created" kind="date">Order</SortHeader><SortHeader {...sortProps} column="owner">Sales owner</SortHeader><SortHeader {...sortProps} column="start" kind="due">Requested start</SortHeader><SortHeader {...sortProps} column="sent" kind="date">Sent to Operations</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader></tr></thead><tbody>{page.rows.map((item) => <tr key={item.id}><td data-label="Order"><Link className="code table-link" href={`/sales/orders/${item.id}`}>{displayNumber('ORD', item.order_number)}</Link><span className="cell-subtitle">{day(item.created_at)}</span></td><td data-label="Sales owner">{profileName.get(item.sales_owner_id) ?? 'Former sales member'}</td><td data-label="Requested start">{item.requested_start_date ?? '—'}</td><td data-label="Sent to Operations">{day(item.handoff_sent_at)}</td><td data-label="Status"><span className={`workflow-status status-${item.status}`}>{words(item.status)}</span></td></tr>)}</tbody></table></div><Pager path={`/customers/${id}`} query={pagerQuery} page={page} noun="orders" /></>
        })() : null}

        {tab === 'training' ? (() => {
          const page = pageRows(sortRows(trainings, ({ line, order, session }) => state.sort === 'course' ? courseName.get(line.course_id) : state.sort === 'seats' ? line.participant_count : state.sort === 'status' ? session?.status : state.sort === 'order' ? order.order_number : session?.starts_at, state.dir), state.page)
          return trainings.length === 0 ? <EmptyState>No training is scheduled or delivered for this customer yet.</EmptyState> : <>{sortBy(trainings)}<div className="table-wrap"><table className="stack-table"><thead><tr><th scope="col">Session</th><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="starts" kind="date">Starts</SortHeader><SortHeader {...sortProps} column="seats" kind="number">Seats</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader><SortHeader {...sortProps} column="order" kind="date">Order</SortHeader></tr></thead><tbody>{page.rows.map(({ line, order, session }) => <tr key={line.id}><td data-label="Session">{session ? <span className="code">{displayNumber('SES', session.session_number)}</span> : <span className="muted">Not visible to you</span>}</td><td data-label="Course">{courseName.get(line.course_id) ?? 'Course'}<span className="cell-subtitle">{words(line.learning_type)}</span></td><td data-label="Starts">{day(session?.starts_at)}</td><td data-label="Seats">{line.participant_count}</td><td data-label="Status">{session ? <span className={`workflow-status status-${session.status}`}>{words(session.status)}</span> : '—'}</td><td data-label="Order"><Link className="code table-link" href={`/sales/orders/${order.id}`}>{displayNumber('ORD', order.order_number)}</Link></td></tr>)}</tbody></table></div><Pager path={`/customers/${id}`} query={pagerQuery} page={page} noun="trainings" /></>
        })() : null}

        {tab === 'activity' ? (() => {
          const page = pageRows(sortRows(activity, (item) => item.at, state.dir), state.page)
          return activity.length === 0 ? <EmptyState>No leads, quotations or orders are visible to you for this customer.</EmptyState> : <>{sortBy(activity)}<div className="timeline-list">{page.rows.map((item) => <ActivityRow key={item.code} item={item} />)}</div><Pager path={`/customers/${id}`} query={pagerQuery} page={page} noun="records" /></>
        })() : null}
      </section> : null}
    </AppShell>
  )
}
