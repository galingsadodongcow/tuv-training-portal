import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { getMailboxImportKinds } from '@/features/mailbox/queries'
import { LeadList } from '@/features/sales/LeadList'
import { OrderList, QuotationList } from '@/features/sales/SalesLists'
import { createInquiryAction } from '@/features/sales/actions'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { LEAD_CHANNELS } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canAssignLeads, canViewSales, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Quotes and orders' }

const TABS = [
  { key: 'pipeline', label: 'Pipeline', note: 'Everyone sees every lead. Only its owner or a supervisor works on it.' },
  { key: 'quotations', label: 'Quotations', note: "Discounts above 10% require the Business Owner's approval." },
  { key: 'orders', label: 'Orders', note: 'The order status shows who holds the order.' },
] as const

type Search = { message?: string; error?: string; tab?: string; new?: string; customer?: string; q?: string; owner?: string; status?: string; sort?: string; dir?: string; page?: string }

export default async function SalesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewSales(profile.role)) redirect('/')

  const [workspace, imports, params] = await Promise.all([getCommercialWorkspace(), getMailboxImportKinds(), searchParams])
  const { message, error, tab: askedTab, new: askedNew, customer: askedCustomer, ...query } = params
  // "New inquiry" on a customer page opens the form with that customer chosen.
  const forCustomer = workspace.customers.find((item) => item.id === askedCustomer && item.status === 'active')
  const tab = TABS.find((item) => item.key === askedTab) ?? TABS[0]
  const mayWrite = canWriteSales(profile)
  const showNew = mayWrite && askedNew === '1'
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const salesProfiles = workspace.profiles.filter((item) => item.role === 'sales')
  const counts = {
    pipeline: workspace.inquiries.filter((item) => !['won', 'lost'].includes(item.status)).length,
    quotations: workspace.quotations.filter((item) => ['draft', 'sent'].includes(item.status)).length,
    orders: workspace.orders.filter((item) => !['completed', 'cancelled'].includes(item.status)).length,
  }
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
          <ActionForm name="sales-1" action={createInquiryAction} className="workflow-form">
            <div className="field-grid field-grid-three">
              <label className="field"><span>Channel</span><select name="channel" required defaultValue=""><option value="" disabled>Choose channel</option>{Object.entries(LEAD_CHANNELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label className="field"><span>Customer</span><select name="customer_id" required defaultValue={forCustomer?.id ?? ''}><option value="" disabled>Choose customer</option>{workspace.customers.filter((item) => item.status === 'active').map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label className="field"><span>Contact <small>optional</small></span><select name="contact_id" defaultValue=""><option value="">Not selected</option>{workspace.contacts.filter((item) => item.is_active && (!forCustomer || item.customer_id === forCustomer.id)).map((item) => <option key={item.id} value={item.id}>{customerName.get(item.customer_id)} · {item.full_name}</option>)}</select></label>
              <label className="field"><span>Primary course <small>optional</small></span><select name="course_id" defaultValue=""><option value="">To be confirmed</option>{workspace.courses.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}</select></label>
              <label className="field field-wide"><span>Training requirement</span><textarea name="requirement_summary" rows={3} minLength={5} maxLength={1000} required /></label>
              <label className="field"><span>Participant estimate</span><input name="participant_estimate" type="number" min="1" step="1" /></label>
              <label className="field"><span>Next action</span><input name="next_action" maxLength={300} placeholder="Call to confirm dates" /></label>
              <label className="field"><span>Follow-up date</span><input name="follow_up_on" type="date" /></label>
              {canAssignLeads(profile) ? <label className="field"><span>Sales owner</span><select name="owner_id" defaultValue=""><option value="">Assign later</option>{salesProfiles.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></label> : null}
            </div>
            <SubmitButton disabled={!workspace.customers.length}>Record inquiry</SubmitButton>
          </ActionForm>
        </section>
      ) : null}

      <nav className="tabs" aria-label="Sales sections">
        {TABS.map((item) => <Link key={item.key} href={item.key === 'pipeline' ? '/sales' : `/sales?tab=${item.key}`} className={`tab${item.key === tab.key ? ' tab-active' : ''}`} aria-current={item.key === tab.key ? 'page' : undefined}>{item.label} <span className="tab-count">{counts[item.key]}</span></Link>)}
      </nav>

      <section className="workspace-section" aria-labelledby="sales-tab-title">
        <div className="section-heading"><div><h2 id="sales-tab-title">{tab.label}</h2><p>{tab.note}</p></div></div>
        {tab.key === 'pipeline' ? <LeadList path="/sales" query={query} workspace={workspace} imports={imports} profile={profile} /> : null}
        {tab.key === 'quotations' ? <QuotationList path="/sales" query={query} keep={keep} workspace={workspace} /> : null}
        {tab.key === 'orders' ? <OrderList path="/sales" query={query} keep={keep} workspace={workspace} /> : null}
      </section>
    </AppShell>
  )
}
