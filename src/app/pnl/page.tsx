import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { MetricCard } from '@/components/ui/MetricCard'
import { SortTable, type SortColumn } from '@/components/ui/SortTable'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { getSessionPnls } from '@/features/pnl/queries'
import { marginOf, pnlStatusLabel, totalCost } from '@/features/pnl/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canSignPnl, canViewPnl } from '@/lib/permissions'

export const metadata = { title: 'PnL' }

const money = (amount: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(amount)

const PATH = '/pnl'
const COLUMNS = ['session', 'course', 'date', 'delivery', 'revenue', 'cost', 'margin', 'status'] as const
const HEADINGS: SortColumn[] = [
  { label: 'Session', sort: 'session', kind: 'number' }, { label: 'Course', sort: 'course' }, { label: 'Date', sort: 'date', kind: 'date' }, { label: 'Delivery', sort: 'delivery' },
  { label: 'Revenue', sort: 'revenue', kind: 'number' }, { label: 'Cost', sort: 'cost', kind: 'number' }, { label: 'Margin', sort: 'margin', kind: 'number' }, { label: 'Status', sort: 'status' },
]
const ORDERS = [['date.asc', 'Earliest session first'], ['date.desc', 'Latest session first'], ['revenue.desc', 'Highest revenue first'], ['margin.desc', 'Highest margin first'], ['margin.asc', 'Lowest margin first']] as const
type Query = Partial<Record<'q' | 'status' | 'sort' | 'dir' | 'page', string>>

export default async function PnlPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewPnl(profile)) redirect('/?refused=1')
  const [delivery, pnls, query] = await Promise.all([getDeliveryWorkspace({ participants: false }), getSessionPnls(), searchParams])
  const pnlBySession = new Map(pnls.map((item) => [item.session_id, item]))
  const courseName = new Map(delivery.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const rows = delivery.sessions
    .filter((session) => session.status !== 'cancelled' || pnlBySession.has(session.id))
    .map((session) => ({ session, pnl: pnlBySession.get(session.id), label: pnlStatusLabel(pnlBySession.get(session.id), session.status) }))
  const waiting = rows.filter(({ pnl }) => pnl?.status === 'pending_approval')
  const signed = pnls.filter((item) => item.status === 'signed')
  const signedRevenue = signed.reduce((sum, item) => sum + Number(item.revenue), 0)
  const signedMargin = signed.reduce((sum, item) => sum + (marginOf(item)?.amount ?? 0), 0)

  const state = readListState(query, COLUMNS, { sort: 'date', dir: 'asc' })
  const sortProps = { path: PATH, query, state }
  const labels = Array.from(new Set(rows.map((row) => row.label))).sort()
  const status = labels.includes(query.status ?? '') ? query.status ?? '' : ''
  const search = query.q?.trim().toLowerCase() ?? ''
  const matching = rows.filter((row) => (!status || row.label === status)
    && (!search || `${displaySessionNumber(row.session.session_number)} ${courseName.get(row.session.course_id) ?? ''}`.toLowerCase().includes(search)))
  const deliveryOf = (session: (typeof rows)[number]['session']) => session.status === 'completed' ? 'Completed' : session.status === 'cancelled' ? 'Cancelled' : 'Not completed'
  const valuesOf = ({ session, pnl, label }: (typeof rows)[number]) => ({
    session: session.session_number, course: courseName.get(session.course_id), date: session.starts_at, delivery: deliveryOf(session),
    revenue: pnl?.revenue != null ? Number(pnl.revenue) : null, cost: totalCost(pnl), margin: marginOf(pnl)?.amount ?? null, status: label,
  })
  const page = pageRows(sortRows(matching, (row) => valuesOf(row)[state.sort], state.dir), state.page)

  const line = ({ session, pnl, label }: (typeof rows)[number]) => {
    const cost = totalCost(pnl)
    const margin = marginOf(pnl)
    return <tr key={session.id}>
      <td data-label="Session"><Link className="code table-link" href={`/pnl/${session.id}`}>{displaySessionNumber(session.session_number)}</Link></td>
      <td data-label="Course">{courseName.get(session.course_id)}</td>
      <td data-label="Date">{formatSessionDate(session.starts_at)}</td>
      <td data-label="Delivery">{deliveryOf(session)}</td>
      <td data-label="Revenue">{pnl?.revenue != null ? money(Number(pnl.revenue)) : '—'}</td>
      <td data-label="Cost">{cost !== null ? money(cost) : '—'}</td>
      <td data-label="Margin">{margin ? <>{money(margin.amount)}{margin.percent !== null ? <span className="cell-subtitle">{margin.percent.toFixed(0)}%</span> : null}</> : '—'}</td>
      <td data-label="Status"><span className={`workflow-status status-${pnl?.status ?? 'draft'}`}>{label}</span></td>
    </tr>
  }

  return (
    <AppShell profile={profile} active="pnl">
      <div className="page-heading"><div><h1>Session PnL and sign-off</h1><p>Before delivery the figures are an estimate or a forecast. After delivery the Sales Supervisor confirms revenue, Operations confirms costs and one Manager signs the final PnL. SAP remains the financial record.</p></div><div className="summary-chip">{waiting.length} for sign-off</div></div>
      <section className="metric-grid" aria-label="PnL summary">
        <MetricCard label="For sign-off" value={waiting.length} detail="Delivered, both teams confirmed" />
        <MetricCard label="Approved final" value={signed.length} detail="Signed by a Manager" />
        <MetricCard label="Signed revenue" value={money(signedRevenue)} detail="Signed sessions only" />
        <MetricCard label="Signed margin" value={money(signedMargin)} detail="Revenue less costs" />
      </section>
      <section className="workspace-section" aria-labelledby="pnl-waiting"><div className="section-heading"><div><h2 id="pnl-waiting">Waiting for sign-off</h2><p>{canSignPnl(profile) ? 'Open a session to sign or return its figures.' : 'A Manager decides these.'}</p></div></div>{waiting.length ? <SortTable name="pnl-waiting" label="PnLs that wait for sign-off" className="stack-table" columns={HEADINGS} rows={waiting.map((row) => ({ id: row.session.id, sort: valuesOf(row), row: line(row) }))} /> : <EmptyState>No PnL waits for sign-off.</EmptyState>}</section>
      <section className="workspace-section" aria-labelledby="pnl-all"><div className="section-heading"><div><h2 id="pnl-all">All sessions</h2><p>Open a session to confirm or review its figures.</p></div></div>
        <AutoFilters path={PATH} label="Find sessions">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Session number or course" /></label>
          <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">All statuses</option>{labels.map((label) => <option key={label} value={label}>{label}</option>)}</select></label>
          <SortSelect state={state} usual="date.asc" choices={ORDERS} />
          {search || status ? <Link className="button button-secondary" href={listHref(PATH, { sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        </AutoFilters>
        {page.total ? <div className="table-wrap"><table className="stack-table" aria-label="All sessions"><thead><tr>
          {COLUMNS.map((key, index) => <SortHeader key={key} {...sortProps} column={key} kind={HEADINGS[index].kind}>{HEADINGS[index].label}</SortHeader>)}
        </tr></thead><tbody>{page.rows.map(line)}</tbody></table></div> : <EmptyState>{rows.length ? 'No session matches this view.' : 'No sessions are visible.'}</EmptyState>}
        <Pager path={PATH} query={query} page={page} noun="sessions" />
      </section>
    </AppShell>
  )
}
