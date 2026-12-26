import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displayParticipantNumber, displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canManageDelivery, canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Participants and certificates' }

const PATH = '/participants'
const COLUMNS = ['name', 'customer', 'session', 'status', 'outcome', 'certificate'] as const

export default async function ParticipantsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; sort?: string; dir?: string; page?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewDelivery(profile.role)) redirect('/')
  const [workspace, query] = await Promise.all([getDeliveryWorkspace(), searchParams])
  const search = query.q?.trim().toLowerCase() ?? ''
  const status = query.status ?? ''
  const state = readListState(query, COLUMNS, { sort: 'name', dir: 'asc' })
  const sessions = new Map(workspace.sessions.map((item) => [item.id, item]))
  const courses = new Map(workspace.courses.map((item) => [item.id, item]))
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const isActive = (value: string) => ['registered', 'confirmed'].includes(value)
  const matching = workspace.participants.filter((item) => {
    const session = sessions.get(item.session_id)
    const course = courses.get(session?.course_id ?? '')
    const matchesSearch = !search || [item.full_name, item.email, item.employee_reference, item.certificate_number, customerName.get(item.customer_id), course?.title, course?.code, session ? displaySessionNumber(session.session_number) : null]
      .some((value) => value?.toLowerCase().includes(search))
    const matchesStatus = !status || (status === 'active' ? isActive(item.status) : item.status === status || item.certificate_status === status)
    return matchesSearch && matchesStatus
  })
  const sorted = sortRows(matching, (item) => {
    if (state.sort === 'customer') return customerName.get(item.customer_id)
    if (state.sort === 'session') return sessions.get(item.session_id)?.starts_at
    if (state.sort === 'status') return item.status
    if (state.sort === 'outcome') return item.attendance_status
    if (state.sort === 'certificate') return item.certificate_number ?? item.certificate_status
    return item.full_name
  }, state.dir)
  const page = pageRows(sorted, state.page)
  const count = (test: (item: typeof workspace.participants[number]) => boolean) => workspace.participants.filter(test).length
  const summary = [
    { key: '', label: 'All', value: workspace.participants.length },
    { key: 'active', label: 'Active seats', value: count((item) => isActive(item.status)) },
    { key: 'waitlisted', label: 'Waitlisted', value: count((item) => item.status === 'waitlisted') },
    { key: 'completed', label: 'Completed', value: count((item) => item.status === 'completed') },
    { key: 'issued', label: 'Certificates issued', value: count((item) => item.certificate_status === 'issued') },
  ]
  const words = (text: string) => text.replaceAll('_', ' ')
  const sortProps = { path: PATH, query, state }

  return (
    <AppShell profile={profile} active="participants">
      <div className="page-heading page-heading-compact"><div><h1>Participants</h1><p>{canManageDelivery(profile.role) ? 'Find a registration, then open its session to change it.' : 'Read-only. You see the participants your role is allowed to see.'}</p></div><div className="heading-actions"><Link className="button button-secondary" href="/certificates">Certificate register</Link><Link prefetch={false} className="button button-secondary" href="/api/exports/participants">Export CSV</Link></div></div>
      <nav className="summary-line" aria-label="Participant counts">
        {summary.map((item) => <Link key={item.key} href={listHref(PATH, query, { status: item.key, page: '1' })} className={`summary-item${status === item.key ? ' summary-item-active' : ''}`} aria-current={status === item.key ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>)}
      </nav>
      <section className="workspace-section" aria-labelledby="registry-title">
        <h2 id="registry-title" className="sr-only">Registrations</h2>
        <AutoFilters path={PATH} keep={{ sort: query.sort, dir: query.dir }} label="Find participants">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Name, customer, course, session number, certificate" /></label>
          <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">All statuses</option><option value="active">Active seats</option><option value="registered">Registered</option><option value="confirmed">Confirmed</option><option value="waitlisted">Waitlisted</option><option value="completed">Completed</option><option value="no_show">No show</option><option value="cancelled">Cancelled</option><option value="eligible">Certificate eligible</option><option value="issued">Certificate issued</option></select></label>
          {search || status ? <Link className="button button-secondary" href={listHref(PATH, { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>No participants match this view.</EmptyState> : (
          <div className="table-wrap"><table className="stack-table"><thead><tr>
            <SortHeader {...sortProps} column="name">Participant</SortHeader>
            <SortHeader {...sortProps} column="customer">Customer</SortHeader>
            <SortHeader {...sortProps} column="session">Session</SortHeader>
            <SortHeader {...sortProps} column="status">Registration</SortHeader>
            <SortHeader {...sortProps} column="outcome">Outcome</SortHeader>
            <SortHeader {...sortProps} column="certificate">Certificate</SortHeader>
          </tr></thead><tbody>{page.rows.map((item) => {
            const session = sessions.get(item.session_id)
            const course = courses.get(session?.course_id ?? '')
            return <tr key={item.id}>
              <td data-label="Participant"><span className="cell-title">{item.full_name}</span><span className="cell-subtitle">{displayParticipantNumber(item.participant_number)} · {item.email ?? item.employee_reference ?? 'No contact detail'}</span></td>
              <td data-label="Customer">{customerName.get(item.customer_id) ?? '—'}</td>
              <td data-label="Session">{session ? <Link className="table-link" href={`/training/sessions/${session.id}?tab=participants`}>{course?.title ?? displaySessionNumber(session.session_number)}<span className="cell-subtitle">{formatSessionDate(session.starts_at)} · {course?.code ?? displaySessionNumber(session.session_number)}</span></Link> : '—'}</td>
              <td data-label="Registration"><span className={`workflow-status status-${item.status}`}>{words(item.status)}</span></td>
              <td data-label="Outcome"><span className={`workflow-status status-${item.attendance_status}`}>{item.attendance_status}</span><span className="cell-subtitle">Assessment: {words(item.assessment_status)}</span></td>
              <td data-label="Certificate">{item.certificate_number ? <Link className="table-link code" href={`/certificates/${item.id}`}>{item.certificate_number}</Link> : <span className={`workflow-status status-${item.certificate_status}`}>{words(item.certificate_status)}</span>}</td>
            </tr>
          })}</tbody></table></div>
        )}
        <Pager path={PATH} query={query} page={page} noun="participants" />
      </section>
    </AppShell>
  )
}
