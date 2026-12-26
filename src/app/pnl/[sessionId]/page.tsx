import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate, sessionSeatSummary } from '@/features/delivery/rules'
import { confirmCostsAction, confirmRevenueAction, decidePnlAction } from '@/features/pnl/actions'
import { getSessionPnls } from '@/features/pnl/queries'
import { marginOf, pnlStatusLabel, suggestedRevenue, totalCost } from '@/features/pnl/rules'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canConfirmCosts, canConfirmRevenue, canSignPnl, canViewPnl } from '@/lib/permissions'

const money = (amount: number | null | undefined) => amount == null ? 'Not recorded' : new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(Number(amount))
const COSTS = [['trainer_cost', 'Trainer'], ['venue_cost', 'Venue'], ['materials_cost', 'Materials'], ['other_cost', 'Other']] as const

export default async function SessionPnlPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>
  searchParams: Promise<{ message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewPnl(profile)) redirect('/')
  const [{ sessionId }, notice, delivery, pnls] = await Promise.all([params, searchParams, getDeliveryWorkspace(), getSessionPnls()])
  const session = delivery.sessions.find((item) => item.id === sessionId)
  if (!session) notFound()
  const pnl = pnls.find((item) => item.session_id === sessionId)
  const course = delivery.courses.find((item) => item.id === session.course_id)
  const seats = sessionSeatSummary(session, delivery.participants, delivery.reservations)
  const names = new Map(delivery.profiles.map((item) => [item.id, item.full_name]))
  const editable = pnl?.status !== 'signed' && session.status !== 'cancelled'
  const mayRevenue = editable && canConfirmRevenue(profile)
  const mayCosts = editable && canConfirmCosts(profile)
  const maySign = canSignPnl(profile) && pnl?.status === 'pending_approval'
  const mayReturn = canSignPnl(profile) && (pnl?.status === 'pending_approval' || pnl?.status === 'signed')
  let suggestion: number | null = null
  if (mayRevenue) {
    const commercial = await getCommercialWorkspace()
    suggestion = suggestedRevenue(session, commercial.orderLines, commercial.reservations)
  }
  const margin = marginOf(pnl)
  const confirmed = (by: string | null | undefined, at: string | null | undefined) => by && at ? `${names.get(by) ?? 'Inactive user'}, ${formatSessionDate(at)}` : 'Not confirmed'

  return (
    <AppShell profile={profile} active="pnl">
      <div className="breadcrumb"><Link href="/pnl">PnL</Link><span>/</span><span>{displaySessionNumber(session.session_number)}</span></div>
      <div className="page-heading"><div><p className="eyebrow">Session PnL</p><h1>{course?.title}</h1><p>{displaySessionNumber(session.session_number)} · {formatSessionDate(session.starts_at)} · {seats.occupied} of {session.capacity} seats filled</p></div><span className={`workflow-status status-${pnl?.status ?? 'draft'}`}>{pnlStatusLabel(pnl)}</span></div>
      {notice.message ? <div className="alert alert-success" role="status">{notice.message}</div> : null}
      {notice.error ? <div className="alert alert-error" role="alert">{notice.error}</div> : null}
      {pnl?.status === 'returned' ? <div className="alert alert-error"><strong>Returned:</strong> {pnl.return_reason}</div> : null}

      <div className="detail-layout">
        <section className="workspace-section" aria-labelledby="pnl-figures">
          <div className="section-heading"><div><h2 id="pnl-figures">Figures</h2><p>Amounts in Philippine pesos.</p></div><Link className="table-link" href={`/training/sessions/${session.id}`}>Open session</Link></div>
          <div className="table-wrap"><table><thead><tr><th>Item</th><th>Amount</th></tr></thead><tbody>
            <tr><td className="cell-strong">Revenue</td><td>{money(pnl?.revenue)}</td></tr>
            {COSTS.map(([key, label]) => <tr key={key}><td>{label} cost</td><td>{money(pnl?.[key])}</td></tr>)}
            <tr><td className="cell-strong">Total cost</td><td>{money(totalCost(pnl))}</td></tr>
            <tr><td className="cell-strong">Margin</td><td className="cell-strong">{margin ? `${money(margin.amount)}${margin.percent !== null ? ` (${margin.percent.toFixed(0)}%)` : ''}` : 'Not recorded'}</td></tr>
          </tbody></table></div>
          <div className="form-spaced"><dl className="detail-grid">
            <div><dt>Revenue confirmed by</dt><dd>{confirmed(pnl?.revenue_confirmed_by, pnl?.revenue_confirmed_at)}</dd></div>
            <div><dt>Costs confirmed by</dt><dd>{confirmed(pnl?.costs_confirmed_by, pnl?.costs_confirmed_at)}</dd></div>
            <div><dt>Signed by</dt><dd>{pnl?.signed_by && pnl.signed_at ? `${names.get(pnl.signed_by) ?? 'Inactive user'}, ${formatSessionDate(pnl.signed_at)}` : 'Not signed'}</dd></div>
          </dl></div>
        </section>

        <aside className="action-panel" aria-label="PnL actions">
          <h2>PnL actions</h2>
          {mayRevenue ? <ActionForm name="pnl-sessionid-1" action={confirmRevenueAction} className="action-form"><input type="hidden" name="session_id" value={session.id} /><label className="field"><span>Revenue</span><input name="revenue" inputMode="decimal" pattern="\d{1,12}(\.\d{1,2})?" title="Numbers only, up to two decimals" required defaultValue={String(pnl?.revenue ?? suggestion ?? 0)} /><small>Confirmed order seats total {money(suggestion)}.</small></label><SubmitButton>Confirm revenue</SubmitButton></ActionForm> : null}
          {mayCosts ? <ActionForm name="pnl-sessionid-2" action={confirmCostsAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{COSTS.map(([key, label]) => <label className="field" key={key}><span>{label} cost</span><input name={key} inputMode="decimal" pattern="\d{1,12}(\.\d{1,2})?" title="Numbers only, up to two decimals" required defaultValue={pnl?.[key] != null ? String(pnl[key]) : ''} /></label>)}<SubmitButton>Confirm costs</SubmitButton></ActionForm> : null}
          {maySign && pnl ? <ActionForm name="pnl-sessionid-3" action={decidePnlAction}><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="version" value={pnl.version} /><input type="hidden" name="decision" value="sign" /><SubmitButton>Sign PnL</SubmitButton></ActionForm> : null}
          {mayReturn && pnl ? <ActionForm name="pnl-sessionid-4" action={decidePnlAction} className="action-form"><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="version" value={pnl.version} /><input type="hidden" name="decision" value="return" /><label className="field"><span>What needs to change</span><textarea name="reason" rows={3} minLength={5} maxLength={1000} required /></label><SubmitButton className="button-secondary">Return PnL</SubmitButton></ActionForm> : null}
          {!mayRevenue && !mayCosts && !maySign && !mayReturn ? <p className="action-note">{pnl?.status === 'signed' ? 'This PnL is signed. A manager returns it before anyone changes figures.' : canSignPnl(profile) ? 'Sales and Operations confirm the figures before you sign.' : 'You have read access to this PnL.'}</p> : null}
        </aside>
      </div>
    </AppShell>
  )
}
