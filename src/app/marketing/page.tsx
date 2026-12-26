import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { currentManilaDate, formatCalendarDay, sessionDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate, sessionSeatSummary } from '@/features/delivery/rules'
import { createRequestAction, saveListingAction, saveProductAction, transitionRequestAction } from '@/features/marketing/actions'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { displayRequestNumber, isOpenRequest, MARKETING_KINDS, MARKETING_STATUS_LABELS, WEBSHOP_GAP_LABELS, webshopRows } from '@/features/marketing/rules'
import type { MarketingRequest } from '@/features/marketing/types'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketing, canRequestMarketing } from '@/lib/permissions'

export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ message?: string; error?: string; month?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [delivery, marketing, notice] = await Promise.all([getDeliveryWorkspace(), getMarketingWorkspace(), searchParams])
  const mayManage = canManageMarketing(profile.role)
  const mayRequest = canRequestMarketing(profile.role)
  const today = currentManilaDate()
  const rows = webshopRows(delivery.sessions, marketing, new Date())
  // A full year is hundreds of rows, so the table shows one month at a time.
  const months = Map.groupBy(rows, (row) => sessionDateKey(row.session).slice(0, 7))
  const month = notice.month && months.has(notice.month) ? notice.month : months.keys().next().value ?? ''
  const courseName = new Map(delivery.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const names = new Map(delivery.profiles.map((item) => [item.id, item.full_name]))
  const products = new Map(marketing.courses.map((item) => [item.course_id, item]))
  const coursesOnSale = delivery.courses.filter((course) => rows.some((row) => row.sellable && row.session.course_id === course.id))
  const open = marketing.requests.filter(isOpenRequest)
  const closed = marketing.requests.filter((item) => !isOpenRequest(item)).reverse()

  const step = (request: MarketingRequest, status: string, label: string, note?: 'required' | 'optional') => <ActionForm name="marketing-1" action={transitionRequestAction} className="action-form">
    <input type="hidden" name="request_id" value={request.id} /><input type="hidden" name="version" value={request.version} /><input type="hidden" name="status" value={status} />
    {note ? <label className="field"><span>Note {note === 'optional' ? <small>optional</small> : null}</span><input name="note" maxLength={1000} required={note === 'required'} /></label> : null}
    <SubmitButton className="button-secondary button-small">{label}</SubmitButton>
  </ActionForm>

  const requestTable = (items: MarketingRequest[]) => <div className="table-wrap"><table><thead><tr><th>Request</th><th>What</th><th>From</th><th>Needed by</th><th>Status</th></tr></thead><tbody>{items.map((request) => <tr key={request.id}>
    <td className="code">{displayRequestNumber(request.request_number)}</td>
    <td><span className="cell-title">{request.title}</span><span className="cell-subtitle">{MARKETING_KINDS[request.kind]}{request.details ? ` · ${request.details}` : ''}</span>{request.session_id ? <span className="cell-subtitle"><Link className="table-link" href={`/training/sessions/${request.session_id}`}>Open the session</Link></span> : null}{request.response_note ? <span className="cell-subtitle"><strong>Marketing:</strong> {request.response_note}</span> : null}</td>
    <td>{names.get(request.requested_by) ?? '—'}</td>
    <td>{request.needed_by}{isOpenRequest(request) && request.needed_by < today ? <span className="cell-subtitle"><strong>Overdue</strong></span> : null}</td>
    <td><span className={`workflow-status status-${request.status}`}>{MARKETING_STATUS_LABELS[request.status]}</span>
      {mayManage && request.status === 'new' ? step(request, 'in_progress', 'Start') : null}
      {mayManage && isOpenRequest(request) ? <details><summary>Finish or decline</summary>{step(request, 'done', 'Mark as done', 'optional')}{step(request, 'declined', 'Decline', 'required')}</details> : null}
      {request.status === 'new' && request.requested_by === profile.id && !request.session_id ? step(request, 'cancelled', 'Cancel request') : null}
    </td>
  </tr>)}</tbody></table></div>

  return (
    <AppShell profile={profile} active="marketing">
      <div className="page-heading"><div><p className="eyebrow">Marketing</p><h1>Webshop readiness and requests</h1><p>See which public sessions sell online, and ask Marketing for support.</p></div><div className="summary-chip">{open.length} open {open.length === 1 ? 'request' : 'requests'}</div></div>
      {notice.message ? <div className="alert alert-success" role="status">{notice.message}</div> : null}
      {notice.error ? <div className="alert alert-error" role="alert">{notice.error}</div> : null}
      <section className="metric-grid" aria-label="Marketing summary">
        <MetricCard label="On the webshop" value={rows.filter((row) => row.sellable && !row.gaps.length).length} detail="Public sessions ready to sell" />
        <MetricCard label="Needs work" value={rows.filter((row) => row.gaps.length).length} detail="Webshop differs from the calendar" />
        <MetricCard label="New requests" value={open.filter((item) => item.status === 'new').length} detail="Not started" />
        <MetricCard label="Overdue requests" value={open.filter((item) => item.needed_by < today).length} detail="Past the needed date" />
      </section>

      <section className="workspace-section" aria-labelledby="webshop-title"><div className="section-heading"><div><h2 id="webshop-title">Public sessions on the webshop</h2><p>Marketing records these by hand. The portal does not read Docebo or PIMCore.</p></div></div>
        {months.size > 1 ? <nav className="month-tabs" aria-label="Month">{[...months].map(([key, items]) => <Link className={key === month ? 'active' : ''} aria-current={key === month ? 'page' : undefined} href={`/marketing?month=${key}`} prefetch={false} key={key}>{formatCalendarDay(`${key}-01`, { month: 'short', year: 'numeric' })} ({items.length})</Link>)}</nav> : null}
        {rows.length ? <div className="table-wrap"><table><thead><tr><th>Session</th><th>Course</th><th>Date</th><th>Seats filled</th><th>Webshop</th>{mayManage ? <th>Docebo session</th> : null}</tr></thead><tbody>{(months.get(month) ?? []).map(({ session, listing, gaps }) => <tr key={session.id}>
          <td className="code">{displaySessionNumber(session.session_number)}</td>
          <td>{courseName.get(session.course_id)}</td>
          <td>{formatSessionDate(session.starts_at)}</td>
          <td>{sessionSeatSummary(session, delivery.participants, delivery.reservations).occupied} of {session.capacity}</td>
          <td>{gaps.length ? <><span className="workflow-status status-pending">Needs work</span>{gaps.map((gap) => <span className="cell-subtitle" key={gap}>{WEBSHOP_GAP_LABELS[gap]}</span>)}</> : <span className="workflow-status status-active">Live</span>}</td>
          {mayManage ? <td><ActionForm name="marketing-2" action={saveListingAction} className="row-actions"><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="month" value={month} /><input name="docebo_id" maxLength={80} placeholder="Docebo ID" aria-label={`Docebo ID for ${displaySessionNumber(session.session_number)}`} defaultValue={listing?.docebo_id ?? ''} /><SubmitButton className="button-small" name="is_live" value={gaps.includes('remove') ? 'false' : 'true'}>{gaps.includes('remove') ? 'Mark removed' : gaps.includes('dates') ? 'Dates updated' : listing?.is_live ? 'Save ID' : 'Mark live'}</SubmitButton>{listing?.is_live && !gaps.includes('remove') ? <SubmitButton className="button-quiet button-small" name="is_live" value="false">Mark not live</SubmitButton> : null}</ActionForm></td> : null}
        </tr>)}</tbody></table></div> : <EmptyState>No upcoming public session is published.</EmptyState>}
      </section>

      {mayManage && coursesOnSale.length ? <section className="workspace-section" aria-labelledby="products-title"><div className="section-heading"><div><h2 id="products-title">PIMCore products</h2><p>One product per course. All its sessions share the product.</p></div></div><div className="table-wrap"><table><thead><tr><th>Course</th><th>Status</th><th>PIMCore product</th></tr></thead><tbody>{coursesOnSale.map((course) => { const product = products.get(course.id); return <tr key={course.id}>
        <td>{course.code} · {course.title}</td>
        <td><span className={`workflow-status status-${product?.is_live ? 'active' : 'pending'}`}>{product?.is_live ? 'Live' : 'Not live'}</span></td>
        <td><ActionForm name="marketing-3" action={saveProductAction} className="row-actions"><input type="hidden" name="course_id" value={course.id} /><input name="pimcore_id" maxLength={80} placeholder="PIMCore ID" aria-label={`PIMCore ID for ${course.code}`} defaultValue={product?.pimcore_id ?? ''} /><SubmitButton className="button-small" name="is_live" value="true">{product?.is_live ? 'Save ID' : 'Mark live'}</SubmitButton>{product?.is_live ? <SubmitButton className="button-quiet button-small" name="is_live" value="false">Mark not live</SubmitButton> : null}</ActionForm></td>
      </tr> })}</tbody></table></div></section> : null}

      <section className="workspace-section" aria-labelledby="requests-title"><div className="section-heading"><div><h2 id="requests-title">Open requests</h2><p>{mayManage || !mayRequest ? 'Requests from Sales and Operations, and session changes to copy to Docebo or PIMCore.' : 'Requests you sent to Marketing.'}</p></div></div>{open.length ? requestTable(open) : <EmptyState>No open requests.</EmptyState>}</section>

      {mayRequest ? <section className="workspace-section" aria-labelledby="new-request"><div className="section-heading"><div><h2 id="new-request">Ask Marketing for support</h2><p>Describe the result you need and the date.</p></div></div>
        <ActionForm name="marketing-4" action={createRequestAction} className="workflow-form"><div className="field-grid field-grid-three">
          <label className="field"><span>What do you need?</span><input name="title" minLength={5} maxLength={160} required /></label>
          <label className="field"><span>Type</span><select name="kind" required defaultValue=""><option value="" disabled>Choose type</option>{Object.entries(MARKETING_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Needed by</span><input name="needed_by" type="date" min={today} required /></label>
          <label className="field field-wide"><span>Details <small>optional</small></span><textarea name="details" rows={3} maxLength={2000} /></label>
        </div><SubmitButton>Send request</SubmitButton></ActionForm>
      </section> : null}

      {closed.length ? <section className="workspace-section" aria-labelledby="closed-requests"><div className="section-heading"><div><h2 id="closed-requests">Closed requests</h2><p>Done, declined, and cancelled.</p></div></div>{requestTable(closed)}</section> : null}
    </AppShell>
  )
}
