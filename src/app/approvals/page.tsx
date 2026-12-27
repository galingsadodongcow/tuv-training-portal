import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverNote } from '@/features/absence/CoverNote'
import { APPROVAL_KINDS, approvalCounts, approvalInbox, type ApprovalKind } from '@/features/approvals/inbox'
import { getBidRequests } from '@/features/bids/queries'
import { currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { getSessionPnls } from '@/features/pnl/queries'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewApprovals } from '@/lib/permissions'

export const metadata = { title: 'Approvals' }

const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })

/** Every decision that waits for management, oldest first. The decision itself is made on the page of the record. */
export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewApprovals(profile)) redirect('/?refused=1')
  const [query, commercial, bids, pnls, delivery] = await Promise.all([
    searchParams, getCommercialWorkspace('customers', 'inquiries', 'quotations', 'profiles'), getBidRequests(), getSessionPnls(), getDeliveryWorkspace(),
  ])
  const today = currentManilaDate()
  const personNames = new Map(commercial.profiles.map((item) => [item.id, item.full_name]))
  const items = approvalInbox({
    quotations: commercial.quotations, inquiries: commercial.inquiries, bids, pnls, delivery,
    customerNames: new Map(commercial.customers.map((item) => [item.id, item.name])),
    personNames,
  }, new Date())
  const counts = approvalCounts(items)
  const kind = query.kind && query.kind in APPROVAL_KINDS ? query.kind as ApprovalKind : null
  const shown = kind ? items.filter((item) => item.kind === kind) : items

  return (
    <AppShell profile={profile} active="approvals">
      <div className="page-heading"><div>
        <p className="eyebrow">Management</p>
        <h1>Approvals</h1>
        <p>{items.length === 0 ? 'Nothing waits for a decision.' : `${items.length} ${items.length === 1 ? 'decision waits' : 'decisions wait'}. One manager signature clears an item. Open the record to decide.`}</p>
      </div></div>
      <CoverNote profile={profile} names={personNames} scopes={['approvals']} />
      <nav className="tabs" aria-label="Approval kinds">
        <Link href="/approvals" className={kind ? 'tab' : 'tab tab-active'} aria-current={kind ? undefined : 'page'}>All ({items.length})</Link>
        {(Object.keys(APPROVAL_KINDS) as ApprovalKind[]).map((key) => (
          <Link key={key} href={`/approvals?kind=${key}`} className={key === kind ? 'tab tab-active' : 'tab'} aria-current={key === kind ? 'page' : undefined}>{APPROVAL_KINDS[key]} ({counts[key]})</Link>
        ))}
      </nav>
      <section className="workspace-section" aria-labelledby="approvals-title">
        <div className="section-heading"><div><h2 id="approvals-title">{kind ? APPROVAL_KINDS[kind] : 'Everything that waits'}</h2><p>The oldest wait comes first.</p></div></div>
        {shown.length === 0 ? <EmptyState>{kind ? `Nothing waits under ${APPROVAL_KINDS[kind]}.` : 'Nothing waits for your decision.'}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table" aria-label="Approvals">
            <thead><tr><th scope="col">Record</th><th scope="col">Kind</th><th scope="col">For</th><th scope="col">What you decide on</th><th scope="col">Asked by</th><th scope="col">Date</th><th scope="col">Action</th></tr></thead>
            <tbody>{shown.map((item) => (
              <tr key={item.key}>
                <td data-label="Record" className="cell-nowrap"><Link className="code table-link" href={item.href}>{item.number}</Link></td>
                <td data-label="Kind">{APPROVAL_KINDS[item.kind]}</td>
                <td data-label="For">{item.title}</td>
                <td data-label="What you decide on">{item.detail}</td>
                <td data-label="Asked by">{item.askedBy ?? '—'}</td>
                <td data-label="Date">
                  {item.since ? `${item.kind === 'discount' ? 'Quoted' : item.kind === 'missed_time' ? 'Trained' : 'Asked'} ${day(manilaDateKey(item.since))}` : null}
                  {item.neededBy ? <span className={item.since ? 'cell-subtitle' : undefined}>{item.neededBy < today ? <span className="workflow-status status-rejected">{item.kind === 'discount' ? 'Offer ended' : 'Was due'} {day(item.neededBy)}</span> : `${item.kind === 'discount' ? 'Offer valid until' : 'Due'} ${day(item.neededBy)}`}</span> : null}
                </td>
                <td data-label="Action" className="cell-action"><Link className="button button-secondary button-small" href={item.href} aria-label={`Review ${item.number}, ${APPROVAL_KINDS[item.kind]}`}>Review</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </AppShell>
  )
}
