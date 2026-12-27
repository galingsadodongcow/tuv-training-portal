import { BackToList } from '@/components/ui/BackToList'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate, sessionSeatSummary } from '@/features/delivery/rules'
import { confirmCostsAction, confirmRevenueAction, decidePnlAction } from '@/features/pnl/actions'
import { getSessionOrderValue, getSessionPnls } from '@/features/pnl/queries'
import { figuresBasis, marginOf, pnlStage, pnlStatusLabel, signOffGaps, suggestedRevenue, totalCost } from '@/features/pnl/rules'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canConfirmCosts, canConfirmRevenue, canSignPnl, canViewPnl } from '@/lib/permissions'

export const metadata = { title: 'Session PnL' }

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
  if (!profile?.is_active || !canViewPnl(profile)) redirect('/?refused=1')
  const [{ sessionId }, notice, delivery, pnls] = await Promise.all([params, searchParams, getDeliveryWorkspace(), getSessionPnls()])
  const currentOrderValue = await getSessionOrderValue(sessionId)
  const session = delivery.sessions.find((item) => item.id === sessionId)
  if (!session) notFound()
  const pnl = pnls.find((item) => item.session_id === sessionId)
  const course = delivery.courses.find((item) => item.id === session.course_id)
  const seats = sessionSeatSummary(session, delivery.participants, delivery.reservations)
  const roster = delivery.participants.filter((item) => item.session_id === sessionId)
  const attended = roster.filter((item) => ['present', 'partial'].includes(item.attendance_status)).length
  // Once the session ran, the people who came count, not the reserved seats.
  const people = session.status === 'completed' ? `${attended} attended, ${session.capacity} seats` : `${seats.occupied} of ${session.capacity} seats filled`
  const names = new Map(delivery.profiles.map((item) => [item.id, item.full_name]))
  const editable = pnl?.status !== 'signed' && session.status !== 'cancelled'
  const mayRevenue = editable && canConfirmRevenue(profile)
  const mayCosts = editable && canConfirmCosts(profile)
  const maySign = canSignPnl(profile) && pnl?.status === 'pending_approval'
  const mayReturn = canSignPnl(profile) && (pnl?.status === 'pending_approval' || pnl?.status === 'signed')
  let suggestion: number | null = currentOrderValue
  if (mayRevenue && suggestion === null) {
    const commercial = await getCommercialWorkspace('orderLines', 'reservations')
    suggestion = suggestedRevenue(session, commercial.orderLines, commercial.reservations)
  }
  const margin = marginOf(pnl)
  const delivered = session.status === 'completed'
  const stage = pnlStage(pnl, session.status)
  const gaps = signOffGaps(pnl, session.status)
  const orderValue = pnl?.order_value ?? currentOrderValue
  const difference = pnl?.revenue != null && orderValue != null ? Number(pnl.revenue) - Number(orderValue) : null
  const basisNote = (basis: string | null | undefined) => basis === 'actual' ? ' (actual)' : basis === 'forecast' ? ' (forecast, before delivery)' : ''
  const confirmed = (by: string | null | undefined, at: string | null | undefined) => by && at ? `${names.get(by) ?? 'Inactive user'}, ${formatSessionDate(at)}` : 'Not confirmed'

  return (
    <AppShell profile={profile} active="pnl">
      <div className="breadcrumb"><BackToList href="/pnl">PnL</BackToList><span>/</span><span>{displaySessionNumber(session.session_number)}</span></div>
      <div className="page-heading"><div><p className="eyebrow">Session PnL</p><h1>{course?.title}</h1><p>{displaySessionNumber(session.session_number)} · {formatSessionDate(session.starts_at)} · {people}</p></div><span className={`workflow-status status-${pnl?.status ?? 'draft'}`} data-testid="pnl-stage" data-stage={stage}>{pnlStatusLabel(pnl, session.status)}</span></div>
      <Notice message={notice.message} error={notice.error} />
      {pnl?.status === 'returned' ? <div className="alert alert-error"><strong>Returned:</strong> {pnl.return_reason}</div> : null}

      <div className="detail-layout">
        <section className="workspace-section" aria-labelledby="pnl-figures">
          <div className="section-heading"><div><h2 id="pnl-figures">Figures: <span data-testid="pnl-basis">{figuresBasis(pnl)}</span></h2><p>Amounts in Philippine pesos. {session.status === 'cancelled' ? 'The session is cancelled. Its figures do not go to sign-off.' : delivered ? figuresBasis(pnl) === 'Actual PnL' ? 'Both teams confirmed the actual figures.' : 'The session is completed. The figures count as actual once both teams confirm them.' : 'The session is not completed yet. Figures entered now are a forecast and do not go to sign-off.'}</p></div><Link className="table-link" href={`/training/sessions/${session.id}`}>Open session</Link></div>
          <div className="table-wrap"><table><thead><tr><th>Item</th><th>Amount</th></tr></thead><tbody>
            <tr><td className="cell-strong">Revenue</td><td>{money(pnl?.revenue)}</td></tr>
            <tr><td>Order value of this session<span className="cell-subtitle">Confirmed seats and private order lines at their net price</span></td><td data-testid="pnl-order-value">{orderValue == null ? 'Not available' : money(orderValue)}</td></tr>
            {difference ? <tr><td>Revenue less order value<span className="cell-subtitle">{pnl?.revenue_difference_reason ? `Reason: ${pnl.revenue_difference_reason}` : 'No reason stated yet'}</span></td><td data-testid="pnl-difference">{money(difference)}</td></tr> : null}
            {COSTS.map(([key, label]) => <tr key={key}><td>{label} cost</td><td>{money(pnl?.[key])}</td></tr>)}
            <tr><td className="cell-strong">Total cost</td><td>{money(totalCost(pnl))}</td></tr>
            <tr><td className="cell-strong">Margin</td><td className="cell-strong">{margin ? `${money(margin.amount)}${margin.percent !== null ? ` (${margin.percent.toFixed(0)}%)` : ''}` : 'Not recorded'}</td></tr>
          </tbody></table></div>
          <div className="form-spaced"><dl className="detail-grid">
            <div><dt>Revenue confirmed by</dt><dd>{confirmed(pnl?.revenue_confirmed_by, pnl?.revenue_confirmed_at)}{pnl?.revenue_confirmed_at ? basisNote(pnl.revenue_basis) : ''}</dd></div>
            <div><dt>Costs confirmed by</dt><dd>{confirmed(pnl?.costs_confirmed_by, pnl?.costs_confirmed_at)}{pnl?.costs_confirmed_at ? basisNote(pnl.costs_basis) : ''}</dd></div>
            <div><dt>Signed by</dt><dd>{pnl?.signed_by && pnl.signed_at ? `${names.get(pnl.signed_by) ?? 'Inactive user'}, ${formatSessionDate(pnl.signed_at)}` : 'Not signed'}</dd></div>
          </dl></div>
        </section>

        <aside className="action-panel" aria-label="PnL actions">
          <h2>PnL actions</h2>
          {gaps.length ? <div className="action-note" data-testid="pnl-gaps"><strong>Before a Manager signs:</strong><ul>{gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></div> : null}
          {mayRevenue ? <ActionForm name="pnl-sessionid-1" action={confirmRevenueAction} className="action-form"><input type="hidden" name="session_id" value={session.id} /><label className="field"><span>Revenue</span><input name="revenue" inputMode="decimal" pattern="(\d{1,12}|\d{1,3}(,\d{3}){1,3})(\.\d{1,2})?" title="A number with up to two decimals, for example 125000 or 125,000.50" required defaultValue={String(pnl?.revenue ?? suggestion ?? 0)} /><small>The order value of this session is {money(suggestion)}.</small></label><label className="field"><span>Reason for a difference from the order value</span><textarea name="difference_reason" rows={2} maxLength={1000} defaultValue={pnl?.revenue_difference_reason ?? ''} /><small>{delivered ? 'Needed when the revenue differs from the order value.' : 'Needed after delivery when the revenue differs from the order value.'}</small></label><SubmitButton>{delivered ? 'Confirm revenue' : 'Save revenue forecast'}</SubmitButton></ActionForm> : null}
          {mayCosts ? <ActionForm name="pnl-sessionid-2" action={confirmCostsAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{COSTS.map(([key, label]) => <label className="field" key={key}><span>{label} cost</span><input name={key} inputMode="decimal" pattern="(\d{1,12}|\d{1,3}(,\d{3}){1,3})(\.\d{1,2})?" title="A number with up to two decimals, for example 125000 or 125,000.50" required defaultValue={pnl?.[key] != null ? String(pnl[key]) : ''} /></label>)}<SubmitButton>{delivered ? 'Confirm costs' : 'Save cost forecast'}</SubmitButton></ActionForm> : null}
          {maySign && pnl ? <ActionForm name="pnl-sessionid-3" action={decidePnlAction}><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="version" value={pnl.version} /><input type="hidden" name="decision" value="sign" /><SubmitButton>Sign PnL</SubmitButton></ActionForm> : null}
          {mayReturn && pnl ? <ActionForm name="pnl-sessionid-4" action={decidePnlAction} className="action-form"><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="version" value={pnl.version} /><input type="hidden" name="decision" value="return" /><label className="field"><span>What needs to change</span><textarea name="reason" rows={3} minLength={5} maxLength={1000} required /></label><SubmitButton className="button-secondary">Return PnL</SubmitButton></ActionForm> : null}
          {!mayRevenue && !mayCosts && !maySign && !mayReturn ? <p className="action-note">{pnl?.status === 'signed' ? 'This PnL is signed. A manager returns it before anyone changes figures.' : canSignPnl(profile) ? 'Sign-off opens when the session is completed and both teams confirmed the actual figures.' : 'You have read access to this PnL.'}</p> : null}
        </aside>
      </div>
    </AppShell>
  )
}
