import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { getMailboxImportKinds } from '@/features/mailbox/queries'
import { LeadOwner } from '@/features/sales/LeadOwner'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber, isUnassignedLead, LEAD_CHANNELS } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canWriteSales } from '@/lib/permissions'

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [workspace, imports, notice] = await Promise.all([getCommercialWorkspace(), getMailboxImportKinds(), searchParams])
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const salesProfiles = workspace.profiles.filter((item) => item.role === 'sales')
  // Leads without an owner come first. The workspace already sorts by newest.
  const leads = [...workspace.inquiries.filter(isUnassignedLead), ...workspace.inquiries.filter((item) => !isUnassignedLead(item))]
  const kind = (id: string) => imports.get(id) === 'order' ? 'Webshop order' : imports.get(id) === 'enquiry' ? 'Online enquiry' : 'Lead'

  return <AppShell profile={profile} active="leads">
    <div className="page-heading"><div><p className="eyebrow">Leads</p><h1>Leads and webshop orders</h1><p>Everyone sees every lead and who owns it. Any sales member takes a lead that has no owner.</p></div>{canWriteSales(profile) ? <Link className="button" href="/leads/import">Import Outlook email</Link> : null}</div>
    {notice.message ? <div className="alert alert-success" role="status">{notice.message}</div> : null}
    {notice.error ? <div className="alert alert-error" role="alert">{notice.error}</div> : null}
    <section className="workspace-section" aria-labelledby="leads-title">
      <div className="section-heading"><div><h2 id="leads-title">All leads</h2><p>Unassigned leads come first.</p></div></div>
      {leads.length === 0 ? <EmptyState>No leads yet.</EmptyState> : <div className="table-wrap"><table><thead><tr><th>Lead</th><th>Type</th><th>Channel</th><th>Customer / requirement</th><th>Sales owner</th><th>Status</th></tr></thead><tbody>{leads.map((inquiry) => <tr key={inquiry.id}>
        <td><Link className="code table-link" href={`/leads/${inquiry.id}`}>{displayNumber('INQ', inquiry.inquiry_number)}</Link></td>
        <td>{kind(inquiry.id)}</td>
        <td>{inquiry.channel ? LEAD_CHANNELS[inquiry.channel] : 'Not recorded'}</td>
        <td><span className="cell-title">{customerName.get(inquiry.customer_id)}</span><span className="cell-subtitle">{inquiry.requirement_summary.length > 160 ? `${inquiry.requirement_summary.slice(0, 160)}…` : inquiry.requirement_summary}</span></td>
        <td><LeadOwner inquiry={inquiry} profile={profile} salesProfiles={salesProfiles} returnTo="/leads" /></td>
        <td><span className={`workflow-status status-${inquiry.status}`}>{inquiry.status}</span></td>
      </tr>)}</tbody></table></div>}
    </section>
  </AppShell>
}
