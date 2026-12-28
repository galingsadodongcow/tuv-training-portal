import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { ExportLink } from '@/components/ui/ExportLink'
import { EmptyState } from '@/components/ui/EmptyState'
import { OpenButton } from '@/features/records/OpenButton'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { Notice } from '@/components/ui/Notice'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { CUSTOMER_ORDERS, STAGE_LABELS, findLookalikes } from '@/features/customers/customerList'
import { createCustomerAction } from '@/features/sales/actions'
import { getCustomerDirectory } from '@/features/sales/listQueries'
import { getCustomerNames } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref } from '@/lib/listState'
import { canViewCustomers, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Customers' }

const PATH = '/customers'

type Query = { q?: string; stage?: string; industry?: string; sap?: string; sort?: string; dir?: string; page?: string; new?: string; check?: string; message?: string; error?: string }

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewCustomers(profile.role)) redirect('/?refused=1')
  const query = await searchParams
  const mayWrite = canWriteSales(profile)
  const search = query.q?.trim() ?? ''
  const stage = query.stage ?? ''
  const industry = query.industry ?? ''
  const missingSap = query.sap === 'missing'
  const creating = mayWrite && query.new === '1'
  // The database searches, filters, sorts and counts. This page holds the rows of one page only.
  const [directory, known] = await Promise.all([getCustomerDirectory(query), creating && search.length >= 2 ? getCustomerNames() : Promise.resolve([])])
  const { page, counts, state, industries } = directory

  const list = { q: query.q, stage: query.stage, industry: query.industry, sap: query.sap, sort: query.sort, dir: query.dir, page: query.page }
  const summary = [
    { label: 'Companies', value: counts.companies, changes: { stage: undefined, sap: undefined } },
    { label: 'Customers', value: counts.customers, changes: { stage: 'customer', sap: undefined } },
    { label: 'Prospects', value: counts.prospects, changes: { stage: 'prospect', sap: undefined } },
    { label: 'Without SAP number', value: counts.without_sap, changes: { stage: undefined, sap: 'missing' } },
    { label: 'Archived', value: counts.archived, changes: { stage: 'archived', sap: undefined } },
  ]
  const filtered = Boolean(search || stage || industry || missingSap)
  const sortProps = { path: PATH, query: list, state }
  const lookalikes = creating && search.length >= 2 ? findLookalikes({ name: search }, known).slice(0, 8) : []

  return (
    <AppShell profile={profile} active="customers">
      <div className="page-heading"><div><h1>Customer directory</h1><p>Search by company, SAP number, email domain or contact person.</p></div>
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
        <AutoFilters path={PATH} keep={{ sap: query.sap, new: creating ? '1' : undefined }} label="Find customers">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Company, SAP number, domain, contact" /></label>
          <label className="field"><span>Status</span><select name="stage" defaultValue={stage}><option value="">Customers and prospects</option><option value="customer">Customers</option><option value="prospect">Prospects</option><option value="archived">Archived</option><option value="all">All, with archived</option></select></label>
          <label className="field"><span>Industry</span><select name="industry" defaultValue={industry}><option value="">All industries</option>{industries.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <SortSelect state={state} usual="customer.asc" choices={CUSTOMER_ORDERS} />
          {filtered ? <Link className="button button-secondary" href={listHref(PATH, { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
          <ExportLink kind="customers" query={query} total={page.total} />
        </AutoFilters>
        {page.total === 0 ? <EmptyState>{counts.all === 0 ? 'No customers yet.' : 'No customer matches this view.'}{mayWrite && search && !creating ? <> <Link className="table-link" href={listHref(PATH, list, { new: '1', page: undefined })}>Create “{search}”</Link></> : null}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table record-table" aria-label="Customers"><thead><tr>
            <th scope="col"><span className="sr-only">Show</span></th>
            <SortHeader {...sortProps} column="customer">Customer</SortHeader>
            <SortHeader {...sortProps} column="sap" className="col-extra">SAP number</SortHeader>
            <SortHeader {...sortProps} column="industry" className="col-extra">Industry</SortHeader>
            <SortHeader {...sortProps} column="contacts" kind="number" className="col-extra">Contacts</SortHeader>
            <SortHeader {...sortProps} column="leads" kind="number">Open leads</SortHeader>
            <SortHeader {...sortProps} column="orders" kind="number" className="col-extra">Orders</SortHeader>
            <SortHeader {...sortProps} column="status">Status</SortHeader>
            <th scope="col">Next step</th>
          </tr></thead><tbody>{page.rows.map((customer) => {
            const { active_contacts: activeContacts, open_leads: leads, orders, stage: rowStage, first_open_lead: onlyLead } = customer
            const href = `/customers/${customer.id}`
            // One step per company: the gap that blocks work first, then the open work.
            const step = !customer.sap_customer_number && orders > 0 && mayWrite ? <Link className="table-link" href={`${href}?edit=sap#sap-title`}>Add SAP number</Link>
              : activeContacts === 0 && !customer.is_own_company && mayWrite && rowStage !== 'archived' ? <Link className="table-link" href={`${href}?tab=contacts&add=contact#tab-title`}>Add a contact</Link>
              : leads === 1 && onlyLead ? <Link className="table-link" href={`/leads/${onlyLead}`} data-open={`lead:${onlyLead}`}>Open lead</Link>
              : leads > 0 ? <Link className="table-link" href={`${href}?tab=leads#tab-title`}>{`${leads} open leads`}</Link>
              : null
            return <tr key={customer.id} data-open={`customer:${customer.id}`}>
              <td className="cell-open"><OpenButton open={`customer:${customer.id}`} label={customer.name} /></td>
              <td data-label="Customer"><Link className="cell-title table-link" href={href}>{customer.name}</Link><span className="cell-subtitle">{customer.email_domain ?? 'No domain recorded'}{customer.first_contact ? ` · ${customer.first_contact}` : ''}</span></td>
              <td data-label="SAP number" className="col-extra">{customer.sap_customer_number ? <span className="code">{customer.sap_customer_number}</span> : <span className="muted">{customer.is_own_company ? 'Not needed' : 'Not recorded'}</span>}</td>
              <td data-label="Industry" className="col-extra">{customer.industry ?? <span className="muted">—</span>}</td>
              <td data-label="Contacts" className="col-extra">{activeContacts}</td>
              <td data-label="Open leads">{leads}</td>
              <td data-label="Orders" className="col-extra">{orders}</td>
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
