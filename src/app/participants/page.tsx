import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { displayParticipantNumber, displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, readListState } from '@/lib/listState'
import { readListPage } from '@/lib/supabase/listPage'
import { canManageDelivery, canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Participants and certificates' }

const PATH = '/participants'
const COLUMNS = ['name', 'customer', 'session', 'status', 'outcome', 'certificate', 'registered'] as const
const ORDERS = [['name.asc', 'Name, A to Z'], ['registered.desc', 'Newest registration first'], ['registered.asc', 'Oldest registration first'], ['session.desc', 'Latest session first'], ['session.asc', 'Earliest session first']] as const

interface ParticipantRow {
  id: string; participant_number: number; session_id: string; customer_id: string; full_name: string; email: string | null; employee_reference: string | null
  status: string; attendance_status: string; assessment_status: string; certificate_status: string; certificate_number: string | null
  customer_name: string | null; session_number: number | null; session_starts_at: string | null; course_title: string | null; course_code: string | null
}

export default async function ParticipantsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; sort?: string; dir?: string; page?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewDelivery(profile.role)) redirect('/?refused=1')
  const query = await searchParams
  const search = query.q?.trim() ?? ''
  const status = query.status ?? ''
  const state = readListState(query, COLUMNS, { sort: 'name', dir: 'asc' })
  // The database searches, filters, sorts and counts through the same participant read as every other page,
  // so contact details stay hidden from the same people. This page holds the rows of one page only.
  const { page, counts } = await readListPage<ParticipantRow, Record<'all' | 'active' | 'waitlisted' | 'completed' | 'issued', number>>('participant_list', { p_search: search, p_status: status, p_sort: state.sort, p_dir: state.dir }, state.page)
  const summary = [
    { key: '', label: 'All', value: counts.all },
    { key: 'active', label: 'Active seats', value: counts.active },
    { key: 'waitlisted', label: 'Waitlisted', value: counts.waitlisted },
    { key: 'completed', label: 'Completed', value: counts.completed },
    { key: 'issued', label: 'Certificates issued', value: counts.issued },
  ]
  const words = (text: string) => text.replaceAll('_', ' ')
  const sortProps = { path: PATH, query, state }

  return (
    <AppShell profile={profile} active="participants">
      <div className="page-heading"><div><h1>Participants</h1><p>{canManageDelivery(profile.role) ? 'Find a registration, then open its session to change it.' : 'Read-only. You see the participants your role is allowed to see.'}</p></div><div className="heading-actions"><Link className="button button-secondary" href="/certificates">Certificate register</Link><Link prefetch={false} className="button button-secondary" href="/api/exports/participants">Export CSV</Link></div></div>
      <nav className="summary-line" aria-label="Participant counts">
        {summary.map((item) => <Link key={item.key} href={listHref(PATH, query, { status: item.key, page: '1' })} className={`summary-item${status === item.key ? ' summary-item-active' : ''}`} aria-current={status === item.key ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>)}
      </nav>
      <section className="workspace-section" aria-labelledby="registry-title">
        <h2 id="registry-title" className="sr-only">Registrations</h2>
        <AutoFilters path={PATH} label="Find participants">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Name, customer, course, session number, certificate" /></label>
          <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">All statuses</option><option value="active">Active seats</option><option value="registered">Registered</option><option value="confirmed">Confirmed</option><option value="waitlisted">Waitlisted</option><option value="completed">Completed</option><option value="no_show">No show</option><option value="cancelled">Cancelled</option><option value="eligible">Certificate eligible</option><option value="issued">Certificate issued</option></select></label>
          <SortSelect state={state} usual="name.asc" choices={ORDERS} />
          {search || status ? <Link className="button button-secondary" href={listHref(PATH, { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>No participants match this view.</EmptyState> : (
          <div className="table-wrap"><table className="stack-table" aria-label="Participants"><thead><tr>
            <SortHeader {...sortProps} column="name">Participant</SortHeader>
            <SortHeader {...sortProps} column="customer">Customer</SortHeader>
            <SortHeader {...sortProps} column="session" kind="date">Session</SortHeader>
            <SortHeader {...sortProps} column="status">Registration</SortHeader>
            <SortHeader {...sortProps} column="outcome">Outcome</SortHeader>
            <SortHeader {...sortProps} column="certificate">Certificate</SortHeader>
          </tr></thead><tbody>{page.rows.map((item) => {
            const session = item.session_number === null ? null : { id: item.session_id, session_number: item.session_number, starts_at: item.session_starts_at ?? '' }
            const course = item.course_title ? { title: item.course_title, code: item.course_code } : null
            return <tr key={item.id}>
              <td data-label="Participant"><span className="cell-title">{item.full_name}</span><span className="cell-subtitle">{displayParticipantNumber(item.participant_number)} · {item.email ?? item.employee_reference ?? 'No contact detail'}</span></td>
              <td data-label="Customer">{item.customer_name ?? '—'}</td>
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
