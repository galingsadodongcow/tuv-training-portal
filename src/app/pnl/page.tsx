import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { getSessionPnls } from '@/features/pnl/queries'
import { marginOf, pnlStatusLabel, totalCost } from '@/features/pnl/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canSignPnl, canViewPnl } from '@/lib/permissions'

export const metadata = { title: 'PnL' }

const money = (amount: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(amount)

export default async function PnlPage() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewPnl(profile)) redirect('/?refused=1')
  const [delivery, pnls] = await Promise.all([getDeliveryWorkspace(), getSessionPnls()])
  const pnlBySession = new Map(pnls.map((item) => [item.session_id, item]))
  const courseName = new Map(delivery.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const rows = delivery.sessions
    .filter((session) => session.status !== 'cancelled' || pnlBySession.has(session.id))
    .map((session) => ({ session, pnl: pnlBySession.get(session.id) }))
  const waiting = rows.filter(({ pnl }) => pnl?.status === 'pending_approval')
  const signed = pnls.filter((item) => item.status === 'signed')
  const signedRevenue = signed.reduce((sum, item) => sum + Number(item.revenue), 0)
  const signedMargin = signed.reduce((sum, item) => sum + (marginOf(item)?.amount ?? 0), 0)

  const table = (items: typeof rows) => <div className="table-wrap"><table><thead><tr><th>Session</th><th>Course</th><th>Date</th><th>Delivery</th><th>Revenue</th><th>Cost</th><th>Margin</th><th>Status</th></tr></thead><tbody>{items.map(({ session, pnl }) => {
    const cost = totalCost(pnl)
    const margin = marginOf(pnl)
    return <tr key={session.id}>
      <td><Link className="code table-link" href={`/pnl/${session.id}`}>{displaySessionNumber(session.session_number)}</Link></td>
      <td>{courseName.get(session.course_id)}</td>
      <td>{formatSessionDate(session.starts_at)}</td>
      <td>{session.status === 'completed' ? 'Completed' : session.status === 'cancelled' ? 'Cancelled' : 'Not completed'}</td>
      <td>{pnl?.revenue != null ? money(Number(pnl.revenue)) : '—'}</td>
      <td>{cost !== null ? money(cost) : '—'}</td>
      <td>{margin ? <>{money(margin.amount)}{margin.percent !== null ? <span className="cell-subtitle">{margin.percent.toFixed(0)}%</span> : null}</> : '—'}</td>
      <td><span className={`workflow-status status-${pnl?.status ?? 'draft'}`}>{pnlStatusLabel(pnl, session.status)}</span></td>
    </tr>
  })}</tbody></table></div>

  return (
    <AppShell profile={profile} active="pnl">
      <div className="page-heading"><div><p className="eyebrow">PnL</p><h1>Session PnL and sign-off</h1><p>Before delivery the figures are an estimate or a forecast. After delivery the Sales Supervisor confirms revenue, Operations confirms costs and one Manager signs the final PnL. SAP remains the financial record.</p></div><div className="summary-chip">{waiting.length} for sign-off</div></div>
      <section className="metric-grid" aria-label="PnL summary">
        <MetricCard label="For sign-off" value={waiting.length} detail="Delivered, both teams confirmed" />
        <MetricCard label="Approved final" value={signed.length} detail="Signed by a Manager" />
        <MetricCard label="Signed revenue" value={money(signedRevenue)} detail="Signed sessions only" />
        <MetricCard label="Signed margin" value={money(signedMargin)} detail="Revenue less costs" />
      </section>
      <section className="workspace-section" aria-labelledby="pnl-waiting"><div className="section-heading"><div><h2 id="pnl-waiting">Waiting for sign-off</h2><p>{canSignPnl(profile) ? 'Open a session to sign or return its figures.' : 'The business owner or operations manager decides these.'}</p></div></div>{waiting.length ? table(waiting) : <EmptyState>No PnL waits for sign-off.</EmptyState>}</section>
      <section className="workspace-section" aria-labelledby="pnl-all"><div className="section-heading"><div><h2 id="pnl-all">All sessions</h2><p>Open a session to confirm or review its figures.</p></div></div>{rows.length ? table(rows) : <EmptyState>No sessions are visible.</EmptyState>}</section>
    </AppShell>
  )
}
