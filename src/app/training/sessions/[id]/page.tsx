import { RecordSelect } from '@/components/ui/RecordSelect'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { BackToCalendar } from '@/features/delivery/BackToCalendar'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { Notice } from '@/components/ui/Notice'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import {
  addScheduleBlockAction,
  assignTrainerAction,
  decideGoNoGoAction,
  issueCertificateAction,
  grantPartialCertificateAction,
  issueEligibleCertificatesAction,
  withdrawPartialCertificateAction,
  requestCertificateSignoffAction,
  signCertificatesAction,
  recordOutcomeSheetAction,
  publishSessionAction,
  registerParticipantAction,
  removeScheduleBlockAction,
  moveSessionAction,
  rescheduleSessionAction,
  revokeCertificateAction,
  correctParticipantAction,
  transitionParticipantAction,
  transitionSessionAction,
  transferParticipantAction,
  promoteParticipantAction,
} from '@/features/delivery/actions'
import { manilaDateKey, sessionDateKey } from '@/features/delivery/calendar'
import { OutcomeSheetTools, RowProblem } from '@/features/delivery/OutcomeSheetTools'
import { decodeProblems, outcomeMark, sessionTab } from '@/features/delivery/outcomeSheet'
import { CancellationFollowups } from '@/features/delivery/CancellationFollowups'
import { getCancellationFollowups } from '@/features/delivery/followups'
import { ATTENDANCE_DETAIL_LABEL, ATTENDANCE_DETAILS, attendanceLabel, attendanceRuleText, CERTIFICATION_LABEL, certificationState, DEFAULT_ATTENDANCE_RULE } from '@/features/delivery/certification'
import { getReleasedReservations, getAttendanceDetails, getDeliveryWorkspace, getWaitlistOrder } from '@/features/delivery/queries'
import { OWN_STAFF, displayParticipantNumber, displaySessionNumber, formatMoment, formatSessionDate, formatSessionTime, isConfirmedSession, manilaStamp, sessionRoomLimit, sessionSeatSummary, tooEarly, transferTargetsFor } from '@/features/delivery/rules'
import { RoomFit } from '@/features/delivery/RoomFit'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery, canSignCertificates, canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Session' }

const ROSTER_ORDERS = [['participant.asc', 'Name, A to Z'], ['registered.desc', 'Newest first'], ['registered.asc', 'Oldest first']] as const

function dateTimeLocal(value: string): string {
  return (manilaStamp(value) ?? '').replace(' ', 'T')
}

export default async function SessionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ message?: string; error?: string; tab?: string; rows?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewDelivery(profile.role)) redirect('/?refused=1')
  const [{ id }, notice, workspace] = await Promise.all([params, searchParams, getDeliveryWorkspace()])
  const session = workspace.sessions.find((item) => item.id === id)
  if (!session) notFound()
  const released = ['cancelled', 'completed'].includes(session.status) ? ((await getCancellationFollowups()) ?? []).filter((item) => item.session_id === session.id) : []

  const canManage = canManageDelivery(profile.role)
  // A fixed order, so that rows stay in place after a save.
  const roster = workspace.participants.filter((item) => item.session_id === session.id).sort((left, right) => left.full_name.localeCompare(right.full_name) || left.participant_number - right.participant_number)
  const seats = sessionSeatSummary(session, workspace.participants, workspace.reservations)
  const order = workspace.orders.find((item) => item.id === session.order_id)
  const course = workspace.courses.find((item) => item.id === session.course_id)
  const trainer = workspace.trainers.find((item) => item.id === session.trainer_id)
  const qualifiedTrainers = workspace.trainers.filter((item) => workspace.trainerCourses.some((link) => link.trainer_id === item.id && link.course_id === session.course_id && (!link.qualified_until || link.qualified_until >= manilaDateKey(session.ends_at))))
  const venue = workspace.venues.find((item) => item.id === session.venue_id)
  const room = workspace.rooms.find((item) => item.id === session.room_id)
  const customer = workspace.customers.find((item) => item.id === order?.customer_id)
  const owner = workspace.profiles.find((item) => item.id === session.operations_owner_id)
  const transferTargets = workspace.sessions.filter((item) => item.id !== session.id && item.course_id === session.course_id && ['scheduled', 'open'].includes(item.status))
  const customerOf = (target: (typeof transferTargets)[number]) => workspace.customers.find((item) => item.id === workspace.orders.find((entry) => entry.id === target.order_id)?.customer_id)?.name
  const cancelled = session.status === 'cancelled'
  // Seats that an order held in a cancelled session, also when no person was named yet. A line with new seats is settled.
  const releasedSeats = cancelled ? (await getReleasedReservations(session.id)).filter((item) => !workspace.reservations.some((held) => held.order_line_id === item.order_line_id)) : []
  const releasedOrders = cancelled ? releasedSeats.flatMap((item) => {
    const line = workspace.orderLines.find((entry) => entry.id === item.order_line_id)
    const held = workspace.orders.find((entry) => entry.id === line?.order_id)
    return held && !['completed', 'cancelled'].includes(held.status) ? [{ id: item.id, order: held, seats: item.requested_seats, customer: workspace.customers.find((entry) => entry.id === held.customer_id)?.name }] : []
  }) : []
  const activeRoster = roster.filter((item) => !['waitlisted', 'cancelled', 'transferred'].includes(item.status))
  const outcomesComplete = activeRoster.filter((item) => item.attendance_status !== 'pending' && item.assessment_status !== 'pending').length
  const issued = roster.filter((item) => item.certificate_status === 'issued').length
  const eligible = roster.filter((item) => item.certificate_status === 'eligible').length
  const scheduleBlocks = workspace.scheduleBlocks.filter((item) => item.session_id === session.id)
  const placeLimit = sessionRoomLimit(scheduleBlocks.length ? scheduleBlocks : [session], workspace.venues, workspace.rooms)
  const overRoom = placeLimit !== null && session.capacity > placeLimit && ['scheduled', 'open'].includes(session.status)
  const reservations = workspace.reservations.filter((item) => item.session_id === session.id)
  const durationMinutes = scheduleBlocks.length
    ? scheduleBlocks.reduce((total, block) => total + Math.round((new Date(block.ends_at).getTime() - new Date(block.starts_at).getTime()) / 60000), 0)
    : Math.round((new Date(session.ends_at).getTime() - new Date(session.starts_at).getTime()) / 60000)

  const tab = sessionTab(notice.tab, session.status)
  const rowProblems = decodeProblems(notice.rows)
  const waitlist = tab === 'participants' && ['scheduled', 'open'].includes(session.status) ? await getWaitlistOrder(session.id) : null
  const details = tab === 'attendance' ? await getAttendanceDetails(session.id) : null
  const canRecord = canManage && ['in_progress', 'completed'].includes(session.status)
  const sheetRows = roster.filter((item) => ['registered', 'confirmed', 'completed', 'no_show'].includes(item.status))
  const decisionOf = new Map(workspace.certificateDecisions.map((item) => [item.participant_id, item]))
  // A participant who missed time waits for a management decision. Shown once the rule is in the database.
  const attendanceRule = course?.attendance_rule ?? DEFAULT_ATTENDANCE_RULE
  const minutesDecide = course?.attendance_rule !== undefined
  const awaitsDecision = (item: (typeof roster)[number]) => workspace.decisionRule && attendanceRule.overrideAllowed && item.status === 'completed' && item.attendance_status === 'partial'
    && item.certificate_status === 'not_eligible' && (item.assessment_status === 'passed' || item.assessment_status === 'not_required')
  // Everyone with a recorded outcome shows here with the state and the reason, not only the people who are ready.
  const certificateRows = roster.filter((item) => item.certificate_status !== 'not_eligible' || awaitsDecision(item) || (minutesDecide && item.attendance_status !== 'pending'))
  const assessed = course?.assessment_required ?? false
  // Once the session runs, seats are no longer the question. Count the people.
  const onRoster = roster.filter((item) => ['registered', 'confirmed', 'completed', 'no_show'].includes(item.status)).length
  const recorded = roster.filter((item) => item.attendance_status !== 'pending').length
  const attended = roster.filter((item) => item.attendance_status === 'present' || item.attendance_status === 'partial').length
  const undecided = roster.filter(awaitsDecision).length
  const signoff = workspace.certificateSignoffs.find((item) => item.session_id === session.id)
  const signed = !workspace.signoffRule || Boolean(signoff?.signed_at)
  const canSign = canSignCertificates(profile)
  const nameOf = (id: string | null | undefined) => workspace.profiles.find((item) => item.id === id)?.full_name ?? 'a colleague'
  const certificateWord = `${eligible} certificate${eligible === 1 ? '' : 's'}`
  const tabField = <input type="hidden" name="tab" value={tab} />
  const tabs = [
    { key: 'plan', label: 'Plan' },
    { key: 'participants', label: `Participants (${roster.length})` },
    { key: 'attendance', label: 'Attendance and certificates' },
  ]
  const words = (text: string) => text.replaceAll('_', ' ')

  return (
    <AppShell profile={profile} active="training">
      <div className="breadcrumb"><BackToCalendar>Training delivery</BackToCalendar><span>/</span><span>{displaySessionNumber(session.session_number)}</span></div>
      <div className="page-heading"><div><p className="eyebrow">{displaySessionNumber(session.session_number)} · {session.offering_type} · {session.learning_type}</p><h1>{course?.title ?? 'Training session'}</h1><p>{customer?.name ?? (session.offering_type === 'public' ? 'Public session inventory' : 'Internal academy delivery')} · {formatSessionDate(session.starts_at)} · {scheduleBlocks.length || 1} schedule block{(scheduleBlocks.length || 1) === 1 ? '' : 's'} · Manila time</p></div><div className="status-cluster">{session.offering_type === 'public' ? <span className={`workflow-status status-${session.publication_status}`}>{session.publication_status}</span> : null}<span className={`workflow-status status-${session.go_status}`}>{session.go_status.replaceAll('_', ' ')}</span><span className={`workflow-status status-${session.status}`}>{session.status.replaceAll('_', ' ')}</span></div></div>
      <Notice message={notice.message} error={notice.error} />

      <dl className="fact-strip" aria-label="Session summary">
        {['in_progress', 'completed'].includes(session.status)
          ? <div><dt>Participants</dt><dd>{onRoster} on the roster{recorded ? `, ${attended} attended` : ''}</dd></div>
          : <div><dt>Seats</dt><dd>{seats.occupied} of {session.capacity} taken, {seats.available} free</dd></div>}
        <div><dt>Minimum</dt><dd>{session.minimum_participants}</dd></div>
        <div><dt>Waitlist</dt><dd>{seats.waitlisted}</dd></div>
        <div><dt>Outcomes</dt><dd>{outcomesComplete} of {activeRoster.length} recorded</dd></div>
        <div><dt>Certificates</dt><dd>{issued} issued{eligible ? `, ${eligible} ready` : ''}</dd></div>
      </dl>

      {canManage && ['scheduled', 'open'].includes(session.status) && session.go_status === 'go' ? <div className="next-action"><p><strong>Next step.</strong> Go is recorded. {tooEarly(session.starts_at) ? `The first training day is ${tooEarly(session.starts_at)}. Start the session on that day. A started session does not go back.` : 'Start the session on the first training day.'}</p><ActionForm name="transitionSessionAction-6" action={transitionSessionAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="transition" value="start" /><SubmitButton>Start session</SubmitButton></ActionForm></div> : null}
      {canManage && session.status === 'in_progress' ? <div className="next-action"><p><strong>Next step.</strong> {outcomesComplete < activeRoster.length ? `Record attendance for ${activeRoster.length - outcomesComplete} more participant${activeRoster.length - outcomesComplete === 1 ? '' : 's'}, then complete the session.` : 'Every outcome is recorded. Complete the session.'}{tooEarly(session.ends_at) ? ` The last training day is ${tooEarly(session.ends_at)}. The certificates carry that date.` : ''}</p><ActionForm name="transitionSessionAction-7" action={transitionSessionAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="transition" value="complete" /><SubmitButton>Complete session</SubmitButton></ActionForm></div> : null}
      {canManage && session.status === 'completed' && eligible > 0 && signed ? <div className="next-action"><p><strong>Next step.</strong> {workspace.signoffRule ? `${nameOf(signoff?.signed_by)} signed off. ` : ''}{certificateWord} {eligible === 1 ? 'is' : 'are'} ready to issue.</p><ActionForm name="issueEligibleCertificatesAction-8" action={issueEligibleCertificatesAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<SubmitButton>Issue all eligible certificates</SubmitButton></ActionForm></div> : null}
      {canManage && session.status === 'completed' && eligible > 0 && !signed && !signoff ? <div className="next-action"><p><strong>Next step.</strong> {certificateWord} {eligible === 1 ? 'is' : 'are'} prepared. Ask a manager for sign-off before you issue.</p><ActionForm name="request-signoff" action={requestCertificateSignoffAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<SubmitButton>Ask for sign-off</SubmitButton></ActionForm></div> : null}
      {session.status === 'completed' && eligible > 0 && !signed && signoff && !canSign ? <div className="next-action"><p><strong>Waiting for sign-off.</strong> {nameOf(signoff.requested_by)} asked on {formatSessionDate(signoff.requested_at)}. A manager signs off {certificateWord}.</p></div> : null}
      {session.status === 'completed' && eligible > 0 && !signed && signoff && canSign ? <div className="next-action"><p><strong>Your sign-off.</strong> {nameOf(signoff.requested_by)} prepared {certificateWord}. Check the results on the Attendance and certificates tab, then sign.{undecided ? ` ${undecided} participant${undecided === 1 ? '' : 's'} missed time and ${undecided === 1 ? 'waits' : 'wait'} for your decision.` : ''}</p><ActionForm name="sign-certificates" action={signCertificatesAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<SubmitButton>Sign off {certificateWord}</SubmitButton></ActionForm></div> : null}

      <nav className="tabs" aria-label="Session sections">
        {tabs.map((item) => <Link key={item.key} href={`/training/sessions/${session.id}?tab=${item.key}`} className={`tab${item.key === tab ? ' tab-active' : ''}`} aria-current={item.key === tab ? 'page' : undefined}>{item.label}</Link>)}
      </nav>

      {tab === 'plan' ? (
      <div className="detail-layout">
        <div>
          <section className="workspace-section" aria-labelledby="plan-title">
            <div className="section-heading"><div><h2 id="plan-title">Delivery plan</h2><p>{order ? `Commercial scope inherited from ${displayNumber('ORD', order.order_number)}.` : 'Calendar-first inventory; commercial reservations can be added without creating duplicate sessions.'}</p></div></div>
            <dl className="detail-grid">
              <div><dt>Course</dt><dd>{course?.code}<br />{course?.title}</dd></div>
              <div><dt>Customer</dt><dd>{customer?.name ?? '—'}</dd></div>
              <div><dt>Schedule envelope</dt><dd>{formatSessionDate(session.starts_at)}–{formatSessionDate(session.ends_at)}<br />{scheduleBlocks.length || 1} controlled block{(scheduleBlocks.length || 1) === 1 ? '' : 's'}</dd></div>
              <div><dt>Teaching time</dt><dd>{durationMinutes.toLocaleString()} minutes</dd></div>
              <div><dt>Trainer</dt><dd>{trainer?.name ?? 'To be assigned'}</dd></div>
              <div><dt>Venue / room</dt><dd>{venue?.name ?? '—'}{room ? ` · ${room.name}` : ''}<br /><span className="muted">{venue?.address}</span></dd></div>
              <div><dt>Operations owner</dt><dd>{owner?.full_name ?? '—'}</dd></div>
              <div><dt>Delivery type</dt><dd className="capitalize">{session.learning_type}</dd></div>
              <div><dt>Go/No-Go threshold</dt><dd>{session.minimum_participants} minimum · {seats.occupied} confirmed<br /><span className="muted">Decision: {session.go_status.replaceAll('_', ' ')}</span></dd></div>
              <div className="detail-wide"><dt>Notes</dt><dd>{session.notes ?? 'No additional delivery notes.'}</dd></div>
              {session.cancellation_reason ? <div className="detail-wide"><dt>Cancellation reason</dt><dd>{session.cancellation_reason}</dd></div> : null}
            </dl>
            <div className="schedule-block-list">
              {scheduleBlocks.map((block) => {
                const blockTrainer = workspace.trainers.find((item) => item.id === block.trainer_id)
                const blockVenue = workspace.venues.find((item) => item.id === block.venue_id)
                const blockRoom = workspace.rooms.find((item) => item.id === block.room_id)
                return <article className="schedule-block" key={block.id}><div><span className="code">Block {block.block_number}</span><strong>{formatSessionDate(block.starts_at)} · {formatSessionTime(block.starts_at)}–{formatSessionTime(block.ends_at)}</strong><span>{blockTrainer?.name ?? 'Trainer to be assigned'} · {blockVenue?.name}{blockRoom ? ` / ${blockRoom.name}` : ''}</span></div>{canManage && scheduleBlocks.length > 1 && ['scheduled', 'open'].includes(session.status) ? <details><summary>Remove</summary><ActionForm name="training-sessions-id-1" action={removeScheduleBlockAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="block_id" value={block.id} /><label className="field"><span>Reason</span><input name="reason" minLength={5} required /></label><SubmitButton className="button-small">Remove block</SubmitButton></ActionForm></details> : null}</article>
              })}
            </div>
          </section>

          {reservations.length ? <section className="workspace-section" aria-labelledby="reservation-title"><div className="section-heading"><div><h2 id="reservation-title">Commercial seat reservations</h2><p>Reserved seats count once; named participants consume the matching allocation.</p></div></div><SortTable name="session-reservations" className="stack-table" columns={[{ label: 'Order', sort: 'order', kind: 'date' }, { label: 'Requested', sort: 'requested', kind: 'number' }, { label: 'Confirmed', sort: 'confirmed', kind: 'number' }, { label: 'Waitlisted', sort: 'waitlisted', kind: 'number' }, { label: 'Status', sort: 'status' }]} rows={reservations.map((reservation) => { const line = workspace.orderLines.find((item) => item.id === reservation.order_line_id); const reservationOrder = workspace.orders.find((item) => item.id === line?.order_id); return { id: reservation.id, sort: { order: reservationOrder?.order_number, requested: reservation.requested_seats, confirmed: reservation.confirmed_seats, waitlisted: reservation.waitlisted_seats, status: reservation.status }, row: <tr><td data-label="Order">{reservationOrder ? displayNumber('ORD', reservationOrder.order_number) : '—'}</td><td data-label="Requested">{reservation.requested_seats}</td><td data-label="Confirmed">{reservation.confirmed_seats}</td><td data-label="Waitlisted">{reservation.waitlisted_seats}</td><td data-label="Status"><span className={`workflow-status status-${reservation.status}`}>{reservation.status}</span></td></tr> } })} /></section> : null}
        </div>

        {canManage && !['scheduled', 'open', 'in_progress'].includes(session.status) ? (
          <aside className="action-panel" aria-labelledby="control-title"><h2 id="control-title">Session controls</h2><p className="action-note">{cancelled ? 'This session is cancelled. Its plan stays on record and does not change.' : 'This session is completed. Its plan does not change. Attendance and certificates sit on their own tab.'}</p></aside>
        ) : canManage ? (
          <aside className="action-panel" aria-labelledby="control-title">
            <h2 id="control-title">Session controls</h2>
            <p className="action-note">Lifecycle changes are validated and written to the audit trail.</p>
            {overRoom ? <p className="td-warn" role="note">{session.capacity} seats are planned and the place holds {placeLimit}. {isConfirmedSession(session) ? 'This session is already published or confirmed. Correct it now.' : 'Publication and Go are refused until the seats fit.'} Choose a larger room or lower the seats under Replace schedule, split the group over a second session, or deliver it online.</p> : null}
            {session.offering_type === 'public' && ['scheduled', 'open'].includes(session.status) ? <ActionForm name="publishSessionAction-1" action={publishSessionAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="publish" value={String(session.publication_status !== 'published')} /><SubmitButton className="button-secondary">{session.publication_status === 'published' ? 'Withdraw from Sales' : 'Publish for Sales'}</SubmitButton></ActionForm> : null}
            {['scheduled', 'open'].includes(session.status) ? <details open={!session.trainer_id}><summary>{session.trainer_id ? 'Change trainer' : 'Assign trainer'}</summary>{qualifiedTrainers.length ? <ActionForm name="assignTrainerAction-2" action={assignTrainerAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<label className="field"><span>Qualified trainer</span><RecordSelect name="trainer_id" required defaultValue={session.trainer_id ?? ''}><option value="" disabled>Select trainer</option>{qualifiedTrainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</RecordSelect></label><SubmitButton>Save trainer</SubmitButton><p className="action-note">Applies to every day of this session. The dates stay the same.</p></ActionForm> : <p className="action-note">No trainer is qualified for this course through the last training day. An administrator adds qualifications under Administration.</p>}</details> : null}
            {session.go_status === 'pending' && ['scheduled', 'open'].includes(session.status) ? <div className="action-stack"><ActionForm name="decideGoNoGoAction-3" action={decideGoNoGoAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="decision" value="go" /><SubmitButton>Record Go</SubmitButton><p className="action-note">Requires a trainer and {session.minimum_participants} confirmed seat{session.minimum_participants === 1 ? '' : 's'}. Now {seats.occupied}.</p></ActionForm><details><summary>Record No-Go</summary><ActionForm name="decideGoNoGoAction-4" action={decideGoNoGoAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="decision" value="no_go" /><label className="field"><span>Reason</span><textarea name="reason" minLength={5} rows={3} required /></label><SubmitButton>Close as No-Go</SubmitButton></ActionForm></details></div> : null}
            {session.status === 'scheduled' && session.go_status === 'go' ? <ActionForm name="transitionSessionAction-5" action={transitionSessionAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="transition" value="open" /><SubmitButton>Open named registration</SubmitButton></ActionForm> : null}
            {['scheduled', 'open'].includes(session.status) ? <details><summary>Move to new dates</summary><ActionForm name="moveSessionAction-9" action={moveSessionAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<label className="field"><span>New first day</span><input name="start_date" type="date" required defaultValue={sessionDateKey(session)} /></label><SubmitButton>Move session</SubmitButton><p className="action-note">Every day moves by the same number of days. Times, venue and trainer stay. Go/No-Go resets to pending.{session.offering_type === 'public' && session.publication_status === 'published' ? ' Marketing gets a work item to update the webshop.' : ''}</p></ActionForm></details> : null}
            {['scheduled', 'open'].includes(session.status) ? <details><summary>Replace schedule</summary><ActionForm name="rescheduleSessionAction-10" action={rescheduleSessionAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<label className="field"><span>Trainer</span><RecordSelect name="trainer_id" defaultValue={session.trainer_id ?? ''}><option value="">To be assigned</option>{workspace.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</RecordSelect></label><label className="field"><span>Venue</span><RecordSelect name="venue_id" required defaultValue={session.venue_id}>{workspace.venues.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</RecordSelect></label><label className="field"><span>Room</span><RecordSelect name="room_id" defaultValue={session.room_id ?? ''}><option value="">Venue-wide booking</option>{workspace.rooms.map((item) => <option value={item.id} key={item.id}>{workspace.venues.find((candidate) => candidate.id === item.venue_id)?.name} · {item.name}</option>)}</RecordSelect></label><label className="field"><span>Starts</span><input name="starts_at" type="datetime-local" required defaultValue={dateTimeLocal(session.starts_at)} /></label><label className="field"><span>Ends</span><input name="ends_at" type="datetime-local" required defaultValue={dateTimeLocal(session.ends_at)} /></label><label className="field"><span>Capacity</span><input name="capacity" type="number" min="1" required defaultValue={session.capacity} /></label><label className="field"><span>Minimum participants</span><input name="minimum_participants" type="number" min="1" required defaultValue={session.minimum_participants} /></label><RoomFit venues={workspace.venues} rooms={workspace.rooms} /><label className="field"><span>Notes</span><textarea name="notes" rows={3} maxLength={2000} defaultValue={session.notes ?? ''} /></label><SubmitButton>Validate and replace</SubmitButton><p className="action-note">With the same start and end the training days stay as they are. A new start or end replaces them. An end on a later date makes one training day per date, each from the start time to the end time. Go/No-Go resets to pending.</p></ActionForm></details> : null}
            {['scheduled', 'open'].includes(session.status) ? <details><summary>Add schedule block</summary><ActionForm name="addScheduleBlockAction-11" action={addScheduleBlockAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<label className="field"><span>Trainer</span><RecordSelect name="trainer_id" defaultValue={session.trainer_id ?? ''}><option value="">To be assigned</option>{workspace.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</RecordSelect></label><label className="field"><span>Venue</span><RecordSelect name="venue_id" required defaultValue={session.venue_id}>{workspace.venues.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</RecordSelect></label><label className="field"><span>Room</span><RecordSelect name="room_id" defaultValue={session.room_id ?? ''}><option value="">Venue-wide booking</option>{workspace.rooms.map((item) => <option value={item.id} key={item.id}>{workspace.venues.find((candidate) => candidate.id === item.venue_id)?.name} · {item.name}</option>)}</RecordSelect></label><label className="field"><span>Starts</span><input name="starts_at" type="datetime-local" required /></label><label className="field"><span>Ends</span><input name="ends_at" type="datetime-local" required /></label><SubmitButton>Validate and add</SubmitButton><p className="action-note">An end on a later date makes one training day per date, each from the start time to the end time.</p></ActionForm></details> : null}
            {['scheduled', 'open', 'in_progress'].includes(session.status) ? <details><summary>Cancel session</summary><ActionForm name="transitionSessionAction-12" action={transitionSessionAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="transition" value="cancel" /><label className="field"><span>Reason</span><textarea name="reason" minLength={5} required rows={3} /></label><SubmitButton>Cancel session</SubmitButton></ActionForm></details> : null}
          </aside>
        ) : <aside className="action-panel"><h2>Read-only view</h2><p className="action-note">Your role can inspect delivery and participant evidence but cannot change it.</p></aside>}
      </div>
      ) : null}

      {released.length ? <CancellationFollowups rows={released} sessionId={session.id} tab={tab} canManage={canManage} completed={session.status === 'completed'} salesNames={new Map(workspace.profiles.map((item) => [item.id, item.full_name]))} /> : null}

      {releasedOrders.length ? (
        <section className="workspace-section" aria-labelledby="released-orders-title" data-testid="released-orders">
          <div className="section-heading"><div><h2 id="released-orders-title">Orders that lost their seats</h2><p>Tell the customer and agree on new dates. {session.offering_type === 'private' ? 'The order line is back under Schedule an accepted order line.' : 'Open the order to book the line on another session.'} The orders stay open. No refund was made.</p></div></div>
          <ul className="plain-list">{releasedOrders.map((item) => <li key={item.id}><Link className="table-link" href={`/sales/orders/${item.order.id}`}>{displayNumber('ORD', item.order.order_number)}</Link> · {item.customer} · {item.seats} seat{item.seats === 1 ? '' : 's'}</li>)}</ul>
        </section>
      ) : null}

      {tab === 'participants' ? (
        <>
          <section className="workspace-section" aria-labelledby="roster-title">
            <div className="section-heading"><div><h2 id="roster-title">Participant roster</h2><p>Seats and registrations. Attendance and certificates sit on the next tab.</p></div><Link prefetch={false} className="button button-secondary button-small" href={`/api/exports/participants?session=${session.id}`}>Export roster</Link></div>
            {roster.length === 0 ? <EmptyState>No participants are registered.</EmptyState> : (
              <SortTable name="session-roster" className="roster-table stack-table" columns={[{ label: 'Participant', sort: 'participant' }, { label: 'Employee ref', sort: 'reference' }, { label: 'Seat', sort: 'seat' }, ...(canManage ? [{ label: 'Actions' }] : [])]} usual="participant.asc" choices={ROSTER_ORDERS} extra={{ registered: 'date' }} rows={roster.map((participant) => ({ id: participant.id, sort: { participant: participant.full_name, registered: participant.participant_number, reference: participant.employee_reference, seat: words(participant.status) }, row: (<tr>
                    <td data-label="Participant"><span className="code">{displayParticipantNumber(participant.participant_number)}</span><span className="cell-title">{participant.full_name}</span><span className="cell-subtitle">{participant.email ?? participant.phone ?? 'No contact detail'}</span></td>
                    <td data-label="Employee ref">{participant.employee_reference ?? '—'}</td>
                    <td data-label="Seat"><span className={`workflow-status status-${participant.status}`}>{words(participant.status)}</span>{waitlist?.has(participant.id) ? <span className="cell-subtitle">Place {waitlist.get(participant.id)?.position} in line{participant.order_line_id ? ' for its order' : ''}{waitlist.get(participant.id)?.movedForward ? ', moved forward' : ''}</span> : null}</td>
                    {canManage ? <td data-label="Actions"><div className="participant-actions">
                      {waitlist?.has(participant.id) ? <details><summary>Move forward</summary><ActionForm name={`promote-${participant.id}`} action={promoteParticipantAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><label className="field"><span>Reason</span><input name="reason" minLength={5} maxLength={300} required /></label><SubmitButton className="button-small">Move forward</SubmitButton><p className="action-note">A free seat is given at once. In a full session the person becomes first in line.</p></ActionForm></details> : null}
                      {participant.status === 'registered' ? <ActionForm name={`confirm-${participant.id}`} action={transitionParticipantAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><input type="hidden" name="transition" value="confirm" /><SubmitButton className="button-small">Confirm seat</SubmitButton></ActionForm> : null}
                      {['registered', 'waitlisted', 'confirmed'].includes(participant.status) ? <details><summary>Cancel registration</summary><ActionForm name={`cancel-${participant.id}`} action={transitionParticipantAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><input type="hidden" name="transition" value="cancel" /><label className="field"><span>Reason</span><input name="reason" minLength={3} required /></label><SubmitButton className="button-small">Cancel</SubmitButton></ActionForm></details> : null}
                      {['registered', 'waitlisted', 'confirmed'].includes(participant.status) && transferTargetsFor(participant, transferTargets, workspace.orders).length ? <details><summary>Transfer</summary><ActionForm name={`transfer-${participant.id}`} action={transferParticipantAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><label className="field"><span>Target session</span><select name="target_session_id" required defaultValue=""><option value="" disabled>Select session</option>{transferTargetsFor(participant, transferTargets, workspace.orders).map((target) => { const free = sessionSeatSummary(target, workspace.participants, workspace.reservations).available; return <option value={target.id} key={target.id}>{displaySessionNumber(target.session_number)} · {formatSessionDate(target.starts_at)} · {target.offering_type === 'private' ? customerOf(target) ?? 'private' : target.offering_type} · {free ? `${free} free` : 'full, waitlist'}</option> })}</select></label><SubmitButton className="button-small">Transfer</SubmitButton></ActionForm></details> : null}
                      {!['cancelled', 'transferred'].includes(participant.status) ? <details><summary>Correct details</summary><ActionForm name={`correct-${participant.id}`} action={correctParticipantAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} />
                        <input type="hidden" name="seen_full_name" value={participant.full_name} /><input type="hidden" name="seen_email" value={participant.email ?? ''} /><input type="hidden" name="seen_phone" value={participant.phone ?? ''} />
                        <label className="field"><span>Full name</span><input name="full_name" defaultValue={participant.full_name} minLength={2} maxLength={160} required /></label>
                        <label className="field"><span>Email</span><input name="email" type="email" defaultValue={participant.email ?? ''} maxLength={254} /></label>
                        <label className="field"><span>Phone</span><input name="phone" defaultValue={participant.phone ?? ''} minLength={5} maxLength={40} /></label>
                        <label className="field"><span>Reason</span><input name="reason" minLength={5} maxLength={500} required /></label>
                        {participant.certificate_status === 'issued' ? <p className="action-note">A new name replaces certificate {participant.certificate_number}. The old number is revoked and a new certificate is issued.</p> : null}
                        <SubmitButton className="button-small">Save correction</SubmitButton></ActionForm></details> : null}
                    </div></td> : null}
                  </tr>) }))} />
            )}
          </section>

          {canManage && ['scheduled', 'open'].includes(session.status) ? (
            <section className="workspace-section" aria-labelledby="register-title">
              <div className="section-heading"><div><h2 id="register-title">Add participant</h2><p>When all seats are occupied, the database creates a waitlisted registration.</p></div><Link className="button button-secondary button-small" href={`/training/sessions/${session.id}/import`}>Import CSV</Link></div>
              <ActionForm name="training-sessions-id-8" action={registerParticipantAction} className="workflow-form"><input type="hidden" name="session_id" value={session.id} />{tabField}{session.order_line_id ? <input type="hidden" name="order_line_id" value={session.order_line_id} /> : null}<div className="field-grid">{!session.order_line_id ? <><label className="field"><span>Seat allocation <small>optional</small></span><select name="order_line_id" defaultValue=""><option value="">Unreserved registration</option>{reservations.map((reservation) => { const line = workspace.orderLines.find((item) => item.id === reservation.order_line_id); const allocationOrder = workspace.orders.find((item) => item.id === line?.order_id); return <option value={reservation.order_line_id} key={reservation.id}>{allocationOrder ? displayNumber('ORD', allocationOrder.order_number) : 'Order'} · {reservation.confirmed_seats} confirmed</option> })}</select></label><label className="field"><span>Customer <small>for unreserved registration</small></span><select name="customer_id" defaultValue=""><option value="">{session.offering_type === 'internal' ? OWN_STAFF : 'Choose customer'}</option>{workspace.customers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label></> : null}<label className="field"><span>Full name</span><input name="full_name" required minLength={2} maxLength={160} /></label><label className="field"><span>Employee reference</span><input name="employee_reference" maxLength={80} /></label><label className="field"><span>Email</span><input name="email" type="email" maxLength={254} /></label><label className="field"><span>Phone</span><input name="phone" maxLength={40} /></label></div><SubmitButton>Add to roster</SubmitButton></ActionForm>
            </section>
          ) : null}
        </>
      ) : null}

      {tab === 'attendance' ? (
        <>
          <section className="workspace-section" aria-labelledby="sheet-title">
            <div className="section-heading"><div><h2 id="sheet-title">Attendance sheet</h2><p>{canRecord ? `One row per participant. Full attendance is ${durationMinutes.toLocaleString()} minutes. ${minutesDecide ? `The minutes decide between full and partial attendance.${assessed ? ' This course also needs a passed assessment.' : ''}` : `A certificate needs attendance on all days${assessed ? ' and a passed assessment' : ''}.`} Save once for all rows.` : ['in_progress', 'completed'].includes(session.status) ? 'Recorded attendance and assessment results.' : cancelled ? 'This session is cancelled. What was recorded stays on file.' : 'Attendance opens when the session starts.'}</p></div></div>
            {sheetRows.length === 0 ? <EmptyState>No participant holds a seat on this session.</EmptyState> : canRecord ? (
              <ActionForm name="outcome-sheet" action={recordOutcomeSheetAction} className="sheet-form">
                <input type="hidden" name="session_id" value={session.id} />{tabField}
                <input type="hidden" name="full_minutes" value={durationMinutes} />
                <input type="hidden" name="participant_ids" value={sheetRows.map((item) => item.id).join(',')} />
                <OutcomeSheetTools fullMinutes={durationMinutes} assessed={assessed} />
                <div className="table-wrap"><table className="sheet-table stack-table"><thead><tr><th scope="col">Participant</th><th scope="col">Attendance</th><th scope="col">Minutes</th>{details ? <th scope="col">Note <small>optional</small></th> : null}<th scope="col">Assessment</th><th scope="col">Score <small>optional</small></th></tr></thead><tbody>
                  {sheetRows.map((participant) => {
                    const problem = rowProblems.get(participant.id)
                    return (
                      <tr key={`${participant.id}|${outcomeMark(participant, details?.get(participant.id) ?? null)}`} data-participant={participant.id} className={problem ? 'row-refused' : undefined}>
                        <th scope="row"><input type="hidden" name={`seen_${participant.id}`} value={outcomeMark(participant, details?.get(participant.id) ?? null)} /><span className="cell-title">{participant.full_name}</span><span className="cell-subtitle">{displayParticipantNumber(participant.participant_number)}</span>{problem ? <RowProblem id={`problem-${participant.id}`} text={problem} /> : null}</th>
                        <td data-label="Attendance"><RecordSelect name={`attendance_${participant.id}`} data-field="attendance" aria-label={`Attendance for ${participant.full_name}`} aria-describedby={problem ? `problem-${participant.id}` : undefined} defaultValue={participant.attendance_status === 'pending' ? '' : participant.attendance_status}><option value="">Not recorded</option><option value="present">Present, all days</option><option value="partial">Partial, missed time</option><option value="absent">Absent</option></RecordSelect></td>
                        <td data-label="Minutes"><input name={`minutes_${participant.id}`} data-field="minutes" aria-label={`Minutes attended by ${participant.full_name}`} type="number" inputMode="numeric" min="0" max={durationMinutes} defaultValue={participant.attended_minutes ?? ''} /></td>
                        {details ? <td data-label="Note"><RecordSelect name={`detail_${participant.id}`} data-field="detail" aria-label={`Attendance note for ${participant.full_name}`} defaultValue={details.get(participant.id) ?? ''}><option value="">None</option>{ATTENDANCE_DETAILS.map((item) => <option key={item} value={item}>{ATTENDANCE_DETAIL_LABEL[item]}</option>)}</RecordSelect></td> : null}
                        <td data-label="Assessment"><RecordSelect name={`assessment_${participant.id}`} data-field="assessment" aria-label={`Assessment for ${participant.full_name}`} defaultValue={participant.assessment_status === 'pending' ? '' : participant.assessment_status}><option value="">Not recorded</option><option value="not_required">Not required</option><option value="passed">Passed</option><option value="failed">Failed</option></RecordSelect></td>
                        <td data-label="Score"><input name={`score_${participant.id}`} data-field="score" aria-label={`Score of ${participant.full_name}`} type="number" inputMode="decimal" min="0" max="100" step="0.01" defaultValue={participant.assessment_score ?? ''} /></td>
                      </tr>
                    )
                  })}
                </tbody></table></div>
                <div className="sheet-actions"><SubmitButton pendingLabel="Saving attendance…">Save attendance</SubmitButton><p className="action-note">Only changed rows are saved. A refused row shows its reason and does not hold back the other rows.</p></div>
              </ActionForm>
            ) : (
              <SortTable name="session-attendance" columns={[{ label: 'Participant', sort: 'participant' }, { label: 'Attendance', sort: 'attendance' }, { label: 'Minutes', sort: 'minutes', kind: 'number' }, { label: 'Assessment', sort: 'assessment' }, { label: 'Score', sort: 'score', kind: 'number' }]} usual="participant.asc" rows={sheetRows.map((participant) => ({ id: participant.id, sort: { participant: participant.full_name, attendance: attendanceLabel(participant.attendance_status, details?.get(participant.id)), minutes: participant.attended_minutes, assessment: words(participant.assessment_status), score: participant.assessment_score }, row: <tr><td><span className="cell-title">{participant.full_name}</span><span className="cell-subtitle">{displayParticipantNumber(participant.participant_number)}</span></td><td><span className={`workflow-status status-${participant.attendance_status}`}>{attendanceLabel(participant.attendance_status, details?.get(participant.id))}</span></td><td>{participant.attended_minutes ?? '—'}</td><td>{words(participant.assessment_status)}</td><td>{participant.assessment_score !== null ? `${participant.assessment_score}%` : '—'}</td></tr> }))} />
            )}
          </section>

          <section className="workspace-section" aria-labelledby="certificate-title">
            <div className="section-heading"><div><h2 id="certificate-title">Certificates</h2><p data-testid="attendance-rule">{minutesDecide ? `${attendanceRuleText(attendanceRule, durationMinutes)}${assessed ? ' A passed assessment is also needed.' : ' This course has no assessment.'}` : <>{assessed ? 'A participant is ready after attendance on all days and a passed assessment.' : 'A participant is ready after attendance on all days. This course has no assessment.'}{workspace.decisionRule ? ' After missed time a manager decides.' : ''}</>}{workspace.signoffRule ? ' A manager signs off before certificates are issued.' : ''}{signoff?.signed_at ? ` Signed off by ${nameOf(signoff.signed_by)} on ${formatMoment(signoff.signed_at)}.` : ''}</p></div></div>
            {certificateRows.length === 0 ? <EmptyState>{cancelled ? 'A cancelled session gives no certificates.' : 'No certificate is ready yet.'}</EmptyState> : (
              <SortTable name="session-certificates" columns={[{ label: 'Participant', sort: 'participant' }, { label: 'Status', sort: 'status', kind: 'rank' as const }, { label: 'Certificate', sort: 'issued', kind: 'date' as const }, ...(canManage || canSign ? [{ label: 'Actions' }] : [])]} usual="participant.asc" rows={certificateRows.map((participant) => ({ id: participant.id, sort: { participant: participant.full_name, status: awaitsDecision(participant) ? 0 : participant.certificate_status === 'eligible' ? 1 : 2, issued: participant.certificate_issued_at }, row: (<tr>
                    <td><span className="cell-title">{participant.full_name}</span><span className="cell-subtitle">{displayParticipantNumber(participant.participant_number)}</span></td>
                    <td>{awaitsDecision(participant) ? <><span className="workflow-status status-pending">Pending Manager review</span><span className="cell-subtitle">{(participant.attended_minutes ?? 0).toLocaleString()} of {durationMinutes.toLocaleString()} minutes. A manager decides.</span></> : minutesDecide ? <><span className={`workflow-status status-${participant.certificate_status}`}>{CERTIFICATION_LABEL[certificationState(participant, attendanceRule)]}</span><span className="cell-subtitle">{attendanceLabel(participant.attendance_status, details?.get(participant.id))}, {(participant.attended_minutes ?? 0).toLocaleString()} of {durationMinutes.toLocaleString()} minutes</span></> : <span className={`workflow-status status-${participant.certificate_status}`}>{words(participant.certificate_status)}</span>}{decisionOf.has(participant.id) ? <span className="cell-subtitle">Granted after missed time by {nameOf(decisionOf.get(participant.id)?.decided_by)}: {decisionOf.get(participant.id)?.reason}</span> : null}</td>
                    <td>{participant.certificate_number ? <Link className="table-link code" href={`/certificates/${participant.id}`}>{participant.certificate_number}</Link> : '—'}</td>
                    {canManage ? <td><div className="participant-actions">
                      {session.status === 'completed' && signed && participant.certificate_status === 'eligible' ? <ActionForm name={`issue-${participant.id}`} action={issueCertificateAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><SubmitButton className="button-small">Issue certificate</SubmitButton></ActionForm> : null}
                      {profile.role === 'administrator' && participant.certificate_status === 'issued' ? <details><summary>Revoke certificate</summary><ActionForm name={`revoke-${participant.id}`} action={revokeCertificateAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><label className="field"><span>Reason</span><input name="reason" minLength={5} required /></label><SubmitButton className="button-small">Revoke</SubmitButton></ActionForm></details> : null}
                    </div></td> : null}
                    {!canManage && canSign ? <td><div className="participant-actions">
                      {awaitsDecision(participant) ? <details><summary>Grant certificate</summary><ActionForm name={`grant-${participant.id}`} action={grantPartialCertificateAction} className="action-form"><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><label className="field"><span>Reason <em>required</em></span><input name="reason" minLength={5} maxLength={500} required /></label><SubmitButton className="button-small">Grant certificate</SubmitButton></ActionForm></details> : null}
                      {decisionOf.has(participant.id) && participant.certificate_status === 'eligible' ? <ActionForm name={`withdraw-${participant.id}`} action={withdrawPartialCertificateAction}><input type="hidden" name="session_id" value={session.id} />{tabField}<input type="hidden" name="participant_id" value={participant.id} /><SubmitButton className="button-quiet button-small" aria-label={`Withdraw decision for ${participant.full_name}`}>Withdraw decision</SubmitButton></ActionForm> : null}
                    </div></td> : null}
                  </tr>) }))} />
            )}
          </section>
        </>
      ) : null}
    </AppShell>
  )
}
