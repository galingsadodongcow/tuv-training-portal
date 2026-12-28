import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { FocusBox } from '@/components/ui/FocusBox'
import { Notice } from '@/components/ui/Notice'
import { SortTable, type SortColumn } from '@/components/ui/SortTable'
import { CoverNote } from '@/features/absence/CoverNote'
import { APPROVAL_KINDS, approvalCounts, type ApprovalKind } from '@/features/approvals/inbox'
import { getApprovalInbox } from '@/features/approvals/queries'
import { currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { openFromHref } from '@/features/records/open'
import { OpenButton } from '@/features/records/OpenButton'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewApprovals } from '@/lib/permissions'

export const metadata = { title: 'Approvals' }

const COLUMNS: SortColumn[] = [
  { label: <span className="sr-only">Show</span> }, { label: 'Record', sort: 'record' }, { label: 'Kind', sort: 'kind' }, { label: 'For', sort: 'for' }, { label: 'What you decide on' },
  { label: 'Asked by', sort: 'asked', className: 'col-extra' }, { label: 'Date', sort: 'since', kind: 'date' }, { label: 'Action', className: 'col-extra' },
]
/** The most urgent decision is the one with the earliest date it is needed by. */
const ORDERS = [['since.asc', 'Oldest first'], ['since.desc', 'Newest first'], ['needed.asc', 'Most urgent first']] as const

const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })

/** Every decision that waits for management, oldest first. A price is decided in the panel beside the list. Every other decision is made on the page of the record. */
export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ kind?: string; message?: string; error?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewApprovals(profile)) redirect('/?refused=1')
  const [query, { items, personNames }] = await Promise.all([searchParams, getApprovalInbox()])
  const today = currentManilaDate()
  const counts = approvalCounts(items)
  const kind = query.kind && query.kind in APPROVAL_KINDS ? query.kind as ApprovalKind : null
  const shown = kind ? items.filter((item) => item.kind === kind) : items

  const first = shown[0]

  return (
    <AppShell profile={profile} active="approvals">
      <div className="page-heading"><div>
        <h1>Approvals</h1>
        <p>{items.length === 0 ? 'Nothing waits for a decision.' : `${items.length} ${items.length === 1 ? 'decision waits' : 'decisions wait'}. One manager signature clears an item.`}</p>
      </div></div>
      <Notice message={query.message} error={query.error} />
      <CoverNote profile={profile} names={personNames} scopes={['approvals']} />
      <FocusBox
        label="Approval kinds"
        figures={[{ key: 'all', label: 'All', value: items.length, href: '/approvals', current: !kind }, ...(Object.keys(APPROVAL_KINDS) as ApprovalKind[]).map((key) => ({ key, label: APPROVAL_KINDS[key], value: counts[key], href: `/approvals?kind=${key}`, current: key === kind }))]}
        first={first ? { title: 'Decide first', what: `${APPROVAL_KINDS[first.kind]}, ${first.number}`, context: first.title, why: first.detail, action: 'Review', href: first.href, open: openFromHref(first.href) ?? undefined } : undefined}
      />
      <section className="workspace-section" aria-labelledby="approvals-title">
        <h2 id="approvals-title" className="sr-only">{kind ? APPROVAL_KINDS[kind] : 'Everything that waits'}</h2>
        {shown.length === 0 ? <EmptyState>{kind ? `Nothing waits under ${APPROVAL_KINDS[kind]}.` : 'Nothing waits for your decision.'}</EmptyState> : (
          <SortTable name="approvals" label="Approvals" className="stack-table record-table" columns={COLUMNS} usual="since.asc" choices={ORDERS} extra={{ needed: 'due' }} rows={shown.map((item) => { const record = openFromHref(item.href) ?? undefined; return {
            id: item.key, sort: { record: item.number, kind: APPROVAL_KINDS[item.kind], for: item.title, asked: item.askedBy, since: item.since, needed: item.neededBy }, row: (
              <tr key={item.key} data-open={record}>
                <td className="cell-open">{record ? <OpenButton open={record} label={item.number} /> : null}</td>
                <td data-label="Record" className="cell-nowrap"><Link className="code table-link" href={item.href}>{item.number}</Link></td>
                <td data-label="Kind">{APPROVAL_KINDS[item.kind]}</td>
                <td data-label="For">{item.title}</td>
                <td data-label="What you decide on">{item.detail}</td>
                <td data-label="Asked by" className="col-extra">{item.askedBy ?? '—'}</td>
                <td data-label="Date">
                  {item.since ? `${item.kind === 'discount' ? 'Quoted' : item.kind === 'missed_time' ? 'Trained' : 'Asked'} ${day(manilaDateKey(item.since))}` : null}
                  {item.neededBy ? <span className={item.since ? 'cell-subtitle' : undefined}>{item.neededBy < today ? <span className="workflow-status status-rejected">{item.kind === 'discount' ? 'Offer ended' : 'Was due'} {day(item.neededBy)}</span> : `${item.kind === 'discount' ? 'Offer valid until' : 'Due'} ${day(item.neededBy)}`}</span> : null}
                </td>
                <td data-label="Action" className="cell-action col-extra"><Link className="button button-secondary button-small" href={item.href} data-open={record} aria-label={`Review ${item.number}, ${APPROVAL_KINDS[item.kind]}`}>Review</Link></td>
              </tr>
            ) } })} />
        )}
      </section>
    </AppShell>
  )
}
