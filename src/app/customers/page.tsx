import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { Notice } from '@/components/ui/Notice'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { CUSTOMER_COLUMNS, STAGE_LABELS, customerStage, findLookalikes, matchesCustomerSearch, matchesStage } from '@/features/customers/customerList'
import { createCustomerAction } from '@/features/sales/actions'
import { getCustomerDirectoryData } from '@/features/sales/queries'
import type { Contact } from '@/features/sales/types'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canViewCustomers, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Customers' }

const PATH = '/customers'
const CLOSED = ['won', 'lost']

type Query = { q?: string; stage?: string; industry?: string; sap?: string; sort?: string; dir?: string; page?: string; new?: string; check?: string; message?: string; error?: string }

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewCustomers(profile.role)) redirect('/')
  const [workspace, query] = await Promise.all([getCustomerDirectoryData(), searchParams])
  const mayWrite = canWriteSales(profile)
  const search = query.q?.trim() ?? ''
  const stage = query.stage ?? ''
  const industry = query.industry ?? ''
  const missingSap = query.sap === 'missing'
  const state = readListState(query, CUSTOMER_COLUMNS, { sort: 'customer', dir: 'asc' })

  // Count once per customer, so a long directory stays quick.
  const contactsOf = new Map<string, Contact[]>()
  for (const contact of workspace.contacts) contactsOf.set(contact.customer_id, [...(contactsOf.get(contact.customer_id) ?? []), contact])
  const openLeads = new Map<string, number>()
  // The lead a row opens when a company has exactly one open lead.
  const firstOpenLead = new Map<string, string>()
  for (const inquiry of workspace.inquiries) if (!CLOSED.includes(inquiry.status)) {
    openLeads.set(inquiry.customer_id, (openLeads.get(inquiry.customer_id) ?? 0) + 1)
    if (!firstOpenLead.has(inquiry.customer_id)) firstOpenLead.set(inquiry.customer_id, inquiry.id)
  }
  const orderCount = new Map<string, number>()
  for (const order of workspace.orders) orderCount.set(order.customer_id, (orderCount.get(order.customer_id) ?? 0) + 1)

  const rows = workspace.customers.map((customer) => {
    const contacts = contactsOf.get(customer.id) ?? []
    const orders = orderCount.get(customer.id) ?? 0
    return { customer, contacts, activeContacts: contacts.filter((item) => item.is_active).length, leads: openLeads.get(customer.id) ?? 0, orders, stage: customerStage(customer, orders) }
  })
  const current = rows.filter((row) => row.stage !== 'archived')
  const industries = [...new Set(workspace.customers.map((item) => item.industry?.trim()).filter((item): item is string => Boolean(item)))].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
  const matching = rows.filter((row) => matchesCustomerSearch(row.customer, row.contacts, search) && matchesStage(row.stage, stage)
    && (!industry || row.customer.industry?.trim() === industry) && (!missingSap || !row.customer.sap_customer_number))
  const sorted = sortRows(matching, (row) => {
    if (state.sort === 'sap') return row.customer.sap_customer_number
    if (state.sort === 'industry') return row.customer.industry
    if (state.sort === 'contacts') return row.activeContacts
    if (state.sort === 'leads') return row.leads
    if (state.sort === 'orders') return row.orders
    if (state.sort === 'status') return STAGE_LABELS[row.stage]
    return row.customer.name
  }, state.dir)
  const page = pageRows(sorted, state.page)

  const list = { q: query.q, stage: query.stage, industry: query.industry, sap: query.sap, sort: query.sort, dir: query.dir, page: query.page }
  const summary = [
    { label: 'Companies', value: current.length, changes: { stage: undefined, sap: undefined } },
    { label: 'Customers', value: current.filter((row) => row.stage === 'customer').length, changes: { stage: 'customer', sap: undefined } },
    { label: 'Prospects', value: current.filter((row) => row.stage === 'prospect').length, changes: { stage: 'prospect', sap: undefined } },
    { label: 'Without SAP number', value: current.filter((row) => !row.customer.sap_customer_number).length, changes: { stage: undefined, sap: 'missing' } },
    { label: 'Archived', value: rows.length - current.length, changes: { stage: 'archived', sap: undefined } },
  ]
  const filtered = Boolean(search || stage || industry || missingSap)
  const sortProps = { path: PATH, query: list, state }
  const creating = mayWrite && query.new === '1'
  const lookalikes = creating && search.length >= 2 ? findLookalikes({ name: search }, workspace.customers).slice(0, 8) : []

  return (
    <AppShell profile={profile} active="customers">
      <div className="page-heading"><div><p className="eyebrow">Customers</p><h1>Customer directory</h1><p>Search by company, SAP number, email domain or contact person.</p></div>
        {mayWrite && !creating ? <div className="heading-actions"><Link className="button" href={listHref(PATH, list, { new: '1', page: undefined })}>New customer</Link></div> : null}
      </div>
      <Notice message={query.message} error={query.error} />

      {creating ? <section className="workspace-section" aria-labelledby="new-customer-title">
        <div className="section-heading"><div><h2 id="new-customer-title">New customer</h2><p>One company holds one name, one email domain and one SAP number.</p></div><Link className="button button-quiet" href={listHref(PATH, list)}>Cancel</Link></div>
        {lookalikes.length ? <div className="next-action" role="status"><div><strong>{lookalikes.length === 1 ? 'One company looks' : `${lookalikes.length} companies look`} like “{search}”.</strong><p>Open the existing record before you create another: {lookalikes.map((item, index) => <span key={item.id}>{index ? ', ' : ''}<Link className="table-link" href={`/customers/${item.id}`}>{item.name}</Link></span>)}</p></div></div> : null}
        <ActionForm name="customers-1" action={createCustomerAction} className="workflow-form"><div className="field-grid field-grid-three"><label className="field"><span>Company name</span><input name="name" minLength={2} maxLength={160} defaultValue={search} required /></label><label className="field"><span>Email domain <small>without @</small></span><input name="email_domain" placeholder="example.com" /></label><label className="field"><span>SAP customer number <small>optional</small></span><input name="sap_customer_number" inputMode="numeric" pattern="[0-9]{5,10}" title="5 to 10 digits" /></label><label className="field"><span>Industry</span><input name="industry" maxLength={100} list="industry-values" /><datalist id="industry-values">{industries.map((item) => <option key={item} value={item} />)}</datalist></label><label className="field field-wide"><span>Address</span><textarea name="address" rows={2} maxLength={500} /></label></div>
          {query.check === '1' ? <label className="check-field"><input type="checkbox" name="confirm_different" value="yes" /> <span>This is a different company</span></label> : null}
          <SubmitButton>Create customer</SubmitButton></ActionForm>
      </section> : null}

      <section className="workspace-section" aria-labelledby="directory-title">
        <h2 id="directory-title" className="sr-only">Companies</h2>
        <nav className="summary-line" aria-label="Customer counts">
          {summary.map((item) => {
            const active = stage === (item.changes.stage ?? '') && missingSap === (item.changes.sap === 'missing')
            return <Link key={item.label} href={listHref(PATH, list, { ...item.changes, page: undefined })} className={`summary-item${active ? ' summary-item-active' : ''}${item.value === 0 ? ' summary-item-empty' : ''}`} aria-current={active ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>
          })}
        </nav>
        <AutoFilters path={PATH} keep={{ sort: query.sort, dir: query.dir, sap: query.sap, new: creating ? '1' : undefined }} label="Find customers">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Company, SAP number, domain, contact" /></label>
          <label className="field"><span>Status</span><select name="stage" defaultValue={stage}><option value="">Customers and prospects</option><option value="customer">Customers</option><option value="prospect">Prospects</option><option value="archived">Archived</option><option value="all">All, with archived</option></select></label>
          <label className="field"><span>Industry</span><select name="industry" defaultValue={industry}><option value="">All industries</option>{industries.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          {filtered ? <Link className="button button-secondary" href={listHref(PATH, { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>{workspace.customers.length === 0 ? 'No customers yet.' : 'No customer matches this view.'}{mayWrite && search && !creating ? <> <Link className="table-link" href={listHref(PATH, list, { new: '1', page: undefined })}>Create “{search}”</Link></> : null}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table"><thead><tr>
            <SortHeader {...sortProps} column="customer">Customer</SortHeader>
            <SortHeader {...sortProps} column="sap">SAP number</SortHeader>
            <SortHeader {...sortProps} column="industry">Industry</SortHeader>
            <SortHeader {...sortProps} column="contacts">Contacts</SortHeader>
            <SortHeader {...sortProps} column="leads">Open leads</SortHeader>
            <SortHeader {...sortProps} column="orders">Orders</SortHeader>
            <SortHeader {...sortProps} column="status">Status</SortHeader>
            <th scope="col">Next step</th>
          </tr></thead><tbody>{page.rows.map(({ customer, contacts, activeContacts, leads, orders, stage: rowStage }) => {
            const first = contacts.find((item) => item.is_active)
            const href = `/customers/${customer.id}`
            const onlyLead = firstOpenLead.get(customer.id)
            // One step per company: the gap that blocks work first, then the open work.
            const step = !customer.sap_customer_number && orders > 0 && mayWrite ? <Link className="table-link" href={`${href}?edit=sap#sap-title`}>Add SAP number</Link>
              : activeContacts === 0 && mayWrite && rowStage !== 'archived' ? <Link className="table-link" href={`${href}?tab=contacts&add=contact#tab-title`}>Add a contact</Link>
              : leads === 1 && onlyLead ? <Link className="table-link" href={`/leads/${onlyLead}`}>Open lead</Link>
              : leads > 0 ? <Link className="table-link" href={`${href}?tab=leads#tab-title`}>{`${leads} open leads`}</Link>
              : null
            return <tr key={customer.id}>
              <td data-label="Customer"><Link className="cell-title table-link" href={href}>{customer.name}</Link><span className="cell-subtitle">{customer.email_domain ?? 'No domain recorded'}{first ? ` · ${first.full_name}` : ''}</span></td>
              <td data-label="SAP number">{customer.sap_customer_number ? <span className="code">{customer.sap_customer_number}</span> : <span className="muted">Not recorded</span>}</td>
              <td data-label="Industry">{customer.industry ?? <span className="muted">—</span>}</td>
              <td data-label="Contacts">{activeContacts}</td>
              <td data-label="Open leads">{leads}</td>
              <td data-label="Orders">{orders}</td>
              <td data-label="Status"><span className={`workflow-status status-${rowStage === 'archived' ? 'archived' : rowStage === 'customer' ? 'active' : 'new'}`}>{STAGE_LABELS[rowStage]}</span></td>
              <td data-label="Next step">{step ?? <span className="muted">—</span>}</td>
            </tr>
          })}</tbody></table></div>
        )}
        <Pager path={PATH} query={list} page={page} noun="companies" />
      </section>
    </AppShell>
  )
}
