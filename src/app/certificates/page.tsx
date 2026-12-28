import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Certificates' }

const PATH = '/certificates'
const COLUMNS = ['certificate', 'name', 'course', 'session', 'issued', 'status', 'ready'] as const
const ORDERS = [['issued.desc', 'Newest first'], ['issued.asc', 'Oldest first'], ['ready.asc', 'Ready to issue first'], ['name.asc', 'Participant, A to Z']] as const

export default async function CertificatesPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; sort?: string; dir?: string; page?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewDelivery(profile.role)) redirect('/?refused=1')
  const [workspace, query] = await Promise.all([getDeliveryWorkspace(), searchParams])
  const sessions = new Map(workspace.sessions.map((item) => [item.id, item]))
  const courses = new Map(workspace.courses.map((item) => [item.id, item]))
  const customers = new Map(workspace.customers.map((item) => [item.id, item]))
  const search = query.q?.trim().toLowerCase() ?? ''
  const status = query.status ?? ''
  const state = readListState(query, COLUMNS, { sort: 'issued', dir: 'desc' })
  const courseOf = (sessionId: string) => courses.get(sessions.get(sessionId)?.course_id ?? '')
  const all = workspace.participants.filter((item) => ['eligible', 'issued', 'revoked'].includes(item.certificate_status)
    // Nobody signs or issues certificates of a cancelled session.
    && !(item.certificate_status === 'eligible' && sessions.get(item.session_id)?.status === 'cancelled'))
  const matching = all.filter((item) => {
    const course = courseOf(item.session_id)
    const haystack = [item.full_name, item.certificate_number, course?.code, course?.title, customers.get(item.customer_id)?.name].filter(Boolean).join(' ').toLowerCase()
    return (!search || haystack.includes(search)) && (!status || item.certificate_status === status)
  })
  const sorted = sortRows(matching, (item) => {
    if (state.sort === 'certificate') return item.certificate_number
    if (state.sort === 'name') return item.full_name
    if (state.sort === 'course') return courseOf(item.session_id)?.title
    if (state.sort === 'session') return sessions.get(item.session_id)?.starts_at
    if (state.sort === 'status') return item.certificate_status
    // The certificate that waits longest since its training leads. The others are done.
    if (state.sort === 'ready') return item.certificate_status === 'eligible' ? sessions.get(item.session_id)?.starts_at : null
    return item.certificate_issued_at
  }, state.dir)
  const page = pageRows(sorted, state.page)
  const summary = [
    { key: '', label: 'All', value: all.length },
    { key: 'eligible', label: 'Ready to issue', value: all.filter((item) => item.certificate_status === 'eligible').length },
    { key: 'issued', label: 'Issued', value: all.filter((item) => item.certificate_status === 'issued').length },
    { key: 'revoked', label: 'Revoked', value: all.filter((item) => item.certificate_status === 'revoked').length },
  ]
  const issuedOn = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
  const sortProps = { path: PATH, query, state }

  return <AppShell profile={profile} active="participants">
    <div className="breadcrumb"><Link href="/participants">Participants</Link><span>/</span><span>Certificates</span></div>
    <div className="page-heading"><div><h1>Certificate register</h1><p>Certificates are issued from the session page. Open a certificate number for its document.</p></div><Link prefetch={false} className="button button-secondary" href="/api/exports/certificates">Export register</Link></div>
    <nav className="summary-line" aria-label="Certificate counts">
      {summary.map((item) => <Link key={item.key} href={listHref(PATH, query, { status: item.key, page: '1' })} className={`summary-item${status === item.key ? ' summary-item-active' : ''}`} aria-current={status === item.key ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>)}
    </nav>
    <section className="workspace-section" aria-labelledby="register-title">
      <h2 id="register-title" className="sr-only">Certificate records</h2>
      <AutoFilters path={PATH} label="Find certificates">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Participant, certificate, course, customer" /></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">All statuses</option><option value="eligible">Ready to issue</option><option value="issued">Issued</option><option value="revoked">Revoked</option></select></label>
        <SortSelect state={state} usual="issued.desc" choices={ORDERS} />
        {search || status ? <Link className="button button-secondary" href={listHref(PATH, { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{all.length === 0 ? 'No certificate is ready or issued yet. A participant becomes ready after attendance is recorded.' : 'No certificates match this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table"><thead><tr>
          <SortHeader {...sortProps} column="certificate">Certificate</SortHeader>
          <SortHeader {...sortProps} column="name">Participant</SortHeader>
          <SortHeader {...sortProps} column="course">Course</SortHeader>
          <SortHeader {...sortProps} column="session" kind="date">Session</SortHeader>
          <SortHeader {...sortProps} column="issued" kind="date">Issued</SortHeader>
          <SortHeader {...sortProps} column="status">Status</SortHeader>
        </tr></thead><tbody>{page.rows.map((item) => {
          const session = sessions.get(item.session_id)
          const course = courseOf(item.session_id)
          return <tr key={item.id}>
            <td data-label="Certificate">{item.certificate_number ? <Link className="table-link code" href={`/certificates/${item.id}`}>{item.certificate_number}</Link> : <span className="muted">Not issued yet</span>}</td>
            <td data-label="Participant"><span className="cell-title">{item.full_name}</span><span className="cell-subtitle">{customers.get(item.customer_id)?.name}</span></td>
            <td data-label="Course">{course?.title ?? '—'}<span className="cell-subtitle">{course?.code}</span></td>
            <td data-label="Session">{session ? <Link className="table-link" href={`/training/sessions/${session.id}?tab=attendance`}>{formatSessionDate(session.starts_at)}<span className="cell-subtitle">{displaySessionNumber(session.session_number)}</span></Link> : '—'}</td>
            <td data-label="Issued">{item.certificate_issued_at ? issuedOn.format(new Date(item.certificate_issued_at)) : '—'}</td>
            <td data-label="Status"><span className={`workflow-status status-${item.certificate_status}`}>{item.certificate_status === 'eligible' ? 'ready to issue' : item.certificate_status}</span></td>
          </tr>
        })}</tbody></table></div>
      )}
      <Pager path={PATH} query={query} page={page} noun="certificates" />
    </section>
  </AppShell>
}
