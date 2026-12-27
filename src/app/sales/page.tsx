import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { CustomerContactFields } from '@/features/sales/CustomerContactFields'
import { AppShell } from '@/components/AppShell'
import { LeadList } from '@/features/sales/LeadList'
import { OrderList, QuotationList } from '@/features/sales/SalesLists'
import { createInquiryAction } from '@/features/sales/actions'
import { getInquiryFormOptions, getLeadList, getOrderList, getQuotationList, getSalesCounts, getSimilarLeads } from '@/features/sales/listQueries'
import { displayNumber, LEAD_CHANNELS } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canAssignLeads, canViewSales, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Quotes and orders' }

const TABS = [
  { key: 'pipeline', label: 'Pipeline', note: 'Everyone sees every lead. Only its owner or a supervisor works on it.' },
  { key: 'quotations', label: 'Quotations', note: "A net price more than 10% below the list price requires the Business Owner's approval." },
  { key: 'orders', label: 'Orders', note: 'The order status shows who holds the order.' },
] as const

type Search = { message?: string; error?: string; tab?: string; new?: string; customer?: string; course?: string; check?: string; q?: string; owner?: string; status?: string; sort?: string; dir?: string; page?: string }

export default async function SalesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewSales(profile.role)) redirect('/?refused=1')

  const { message, error, tab: askedTab, new: askedNew, customer: askedCustomer, course: askedCourse, check, ...query } = await searchParams
  const tab = TABS.find((item) => item.key === askedTab) ?? TABS[0]
  const mayWrite = canWriteSales(profile)
  const showNew = mayWrite && askedNew === '1'
  // Each tab reads its own page from the database. The form data is read only while the form is open.
  const [counts, leads, quotations, orders, form] = await Promise.all([
    getSalesCounts(),
    tab.key === 'pipeline' ? getLeadList(query, profile) : null,
    tab.key === 'quotations' ? getQuotationList(query) : null,
    tab.key === 'orders' ? getOrderList(query) : null,
    showNew ? getInquiryFormOptions() : null,
  ])
  // "New inquiry" on a customer page opens the form with that customer chosen.
  const forCustomer = form?.customers.find((item) => item.id === askedCustomer)
  const similar = forCustomer && check === '1' ? await getSimilarLeads(forCustomer.id, askedCourse ?? null) : []
  const ownerNames = new Map((form?.salesProfiles ?? []).map((item) => [item.id, item.full_name]))
  const keep = { tab: tab.key === 'pipeline' ? undefined : tab.key }

  return (
    <AppShell profile={profile} active="sales">
      <div className="page-heading">
        <div><p className="eyebrow">Sales</p><h1>Pipeline, quotations, and orders</h1><p>Capture the requirement once, then carry the same customer, course, quantity, price, and owner into handoff.</p></div>
        {mayWrite ? <div className="heading-actions">{showNew ? null : <Link className="button" href="/sales?new=1">New inquiry</Link>}<Link className="button button-secondary" href="/leads/import">Import Outlook email</Link></div> : null}
      </div>

      <Notice message={message} error={error} />

      {showNew ? (
        <section className="workspace-section" aria-labelledby="new-inquiry">
          <div className="section-heading"><div><h2 id="new-inquiry">New inquiry</h2><p>Search the customer directory before creating another company.</p></div><div className="heading-actions"><Link className="table-link" href="/customers">Open customers</Link><Link className="button button-secondary button-small" href="/sales">Close</Link></div></div>
          {similar.length ? (
            <div className="next-action" role="group" aria-labelledby="similar-leads-title"><div>
              <strong id="similar-leads-title">{similar.length === 1 ? 'One open lead looks the same' : `${similar.length} open leads look the same`}</strong>
              <ul className="plain-list">{similar.slice(0, 5).map((lead) => <li key={lead.id}><Link className="table-link" href={`/leads/${lead.id}`}>{displayNumber('INQ', lead.inquiry_number)}</Link> · {lead.owner_id ? ownerNames.get(lead.owner_id) ?? 'Another colleague' : 'No owner yet'} · {lead.requirement_summary.slice(0, 120)}</li>)}</ul>
            </div></div>
          ) : null}
          <ActionForm name="sales-1" action={createInquiryAction} className="workflow-form">
            <div className="field-grid field-grid-three">
              <label className="field"><span>Channel</span><select name="channel" required defaultValue=""><option value="" disabled>Choose channel</option>{Object.entries(LEAD_CHANNELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <CustomerContactFields
                customers={(form?.customers ?? []).map((item) => ({ id: item.id, name: item.name, sap: item.sap_customer_number, domain: item.email_domain }))}
                contacts={(form?.contacts ?? []).map((item) => ({ id: item.id, customerId: item.customer_id, name: item.full_name }))}
                initialCustomerId={forCustomer?.id}
              />
              <label className="field"><span>Primary course <small>optional</small></span><select name="course_id" defaultValue=""><option value="">To be confirmed</option>{(form?.courses ?? []).map((item) => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}</select></label>
              <label className="field field-wide"><span>Training requirement</span><textarea name="requirement_summary" rows={3} minLength={5} maxLength={1000} required /></label>
              <label className="field"><span>Participant estimate</span><input name="participant_estimate" type="number" min="1" step="1" /></label>
              <label className="field"><span>Next action</span><input name="next_action" maxLength={300} placeholder="Call to confirm dates" /></label>
              <label className="field"><span>Follow-up date</span><input name="follow_up_on" type="date" /></label>
              {canAssignLeads(profile) ? <label className="field"><span>Sales owner</span><select name="owner_id" defaultValue=""><option value="">Assign later</option>{(form?.salesProfiles ?? []).map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></label> : null}
            </div>
            {similar.length ? <label className="check-field"><input type="checkbox" name="confirm_duplicate" value="yes" /> <span>This is a new requirement, not a repeat</span></label> : null}
            <SubmitButton disabled={!form?.customers.length}>Record inquiry</SubmitButton>
          </ActionForm>
        </section>
      ) : null}

      <nav className="tabs" aria-label="Sales sections">
        {TABS.map((item) => <Link key={item.key} href={item.key === 'pipeline' ? '/sales' : `/sales?tab=${item.key}`} className={`tab${item.key === tab.key ? ' tab-active' : ''}`} aria-current={item.key === tab.key ? 'page' : undefined}>{item.label} <span className="tab-count">{counts[item.key]}</span></Link>)}
      </nav>

      <section className="workspace-section" aria-labelledby="sales-tab-title">
        <div className="section-heading"><div><h2 id="sales-tab-title">{tab.label}</h2><p>{tab.note}</p></div></div>
        {leads ? <LeadList path="/sales" query={query} data={leads} profile={profile} /> : null}
        {quotations ? <QuotationList path="/sales" query={query} keep={keep} data={quotations} /> : null}
        {orders ? <OrderList path="/sales" query={query} keep={keep} data={orders} /> : null}
      </section>
    </AppShell>
  )
}
