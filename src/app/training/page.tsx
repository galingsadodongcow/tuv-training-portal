import { cookies, headers } from 'next/headers'
import { RoomFit } from '@/features/delivery/RoomFit'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { Notice } from '@/components/ui/Notice'
import { createCatalogueSessionAction, createSessionAction } from '@/features/delivery/actions'
import { CALENDAR_VIEW_COOKIE, UNASSIGNED_TRAINER, currentManilaDate, isDateKey, openingView } from '@/features/delivery/calendar'
import { DeliveryCalendar, LIST_SORTS, type CalendarState, type ListSort } from '@/features/delivery/DeliveryCalendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { awaitsScheduling, hasIncompleteOutcome, scheduledLines } from '@/features/delivery/rules'
import type { SessionStatus } from '@/features/delivery/types'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery, canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Training calendar' }

type Query = Partial<Record<'message' | 'error' | 'view' | 'date' | 'q' | 'trainer' | 'venue' | 'status' | 'category' | 'course' | 'offering' | 'mode' | 'seats' | 'kind' | 'session' | 'sort' | 'dir' | 'page' | 'form' | 'tried' | 'clash', string>>

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | '' {
  return allowed.includes(value as T) ? value as T : ''
}

export default async function TrainingDeliveryPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewDelivery(profile.role)) redirect('/?refused=1')

  const [workspace, query, remembered, visitor] = await Promise.all([getDeliveryWorkspace(), searchParams, cookies(), headers()])
  const canManage = canManageDelivery(profile.role)
  const today = currentManilaDate()
  const has = (list: { id: string }[], id: string | undefined) => (id && list.some((item) => item.id === id) ? id : '')
  // Only known values reach the page. Anything else in the address is dropped.
  const state: CalendarState = {
    view: openingView(query.view, remembered.get(CALENDAR_VIEW_COOKIE)?.value, visitor.get('user-agent')),
    date: isDateKey(query.date) ? query.date : today,
    q: (query.q ?? '').trim().slice(0, 80),
    trainer: query.trainer === UNASSIGNED_TRAINER ? UNASSIGNED_TRAINER : has(workspace.trainers, query.trainer),
    venue: has(workspace.venues, query.venue),
    status: oneOf<SessionStatus>(query.status, ['scheduled', 'open', 'in_progress', 'completed', 'cancelled']),
    category: has(workspace.categories, query.category),
    course: has(workspace.courses, query.course),
    offering: oneOf(query.offering, ['public', 'private', 'internal'] as const),
    mode: oneOf(query.mode, ['classroom', 'virtual', 'onsite'] as const),
    seats: oneOf(query.seats, ['open'] as const),
    kind: oneOf(query.kind, ['perscert', 'professional'] as const),
    session: has(workspace.sessions, query.session),
    sort: oneOf<ListSort>(query.sort, LIST_SORTS) || 'date',
    dir: query.dir === 'desc' ? 'desc' : 'asc',
    page: Math.max(1, Math.floor(Number(query.page)) || 1),
  }
  const failedForm = oneOf(query.form, ['move', 'trainer', 'place'] as const)
  const upcoming = workspace.sessions.filter((item) => ['scheduled', 'open'].includes(item.status))
  const inProgress = workspace.sessions.filter((item) => item.status === 'in_progress')
  const waitlisted = workspace.participants.filter((item) => item.status === 'waitlisted').length
  const incomplete = workspace.participants.filter(hasIncompleteOutcome).length
  const sessionLineIds = scheduledLines(workspace.sessions)
  const orderById = new Map(workspace.orders.map((item) => [item.id, item]))
  const schedulableLines = workspace.orderLines.filter((line) => awaitsScheduling(line, orderById.get(line.order_id), sessionLineIds))
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const courseById = new Map(workspace.courses.map((item) => [item.id, item]))
  const ownerName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))

  return (
    <AppShell profile={profile} active="training">
      <div className="td">
        <div className="td-heading">
          <h1>Training delivery</h1>
          <p className="td-summary" aria-label="Delivery summary">
            <span><b>{upcoming.length}</b> upcoming</span>
            <span><b>{inProgress.length}</b> in progress</span>
            <span><b>{waitlisted}</b> waitlisted</span>
            <span><b>{incomplete}</b> awaiting outcomes</span>
          </p>
          <div className="td-heading-actions">
            {canManage ? <Link className="button" href="#catalogue-session-title">New session</Link> : null}
            {canManage ? <Link className="button button-quiet" href="/training/assign">Assign trainers</Link> : null}
            <Link className="button button-quiet" href="/training/readiness">Readiness</Link>
            <Link prefetch={false} className="button button-quiet" href="/api/exports/sessions">Export sessions</Link>
          </div>
        </div>
        {/* With a session open the result shows inside its panel, which covers a phone screen. */}
        {state.session ? null : <Notice message={query.message} error={query.error} />}
        <DeliveryCalendar workspace={workspace} state={state} today={today} canManage={canManage} message={query.message} error={query.error} failed={failedForm ? { form: failedForm, tried: (query.tried ?? '').slice(0, 80), clash: query.clash === '1' } : undefined} />
        <p className="td-note">Dates and times are shown in Manila time. {canManage ? 'The database blocks trainer and venue clashes on every save.' : 'Your role has read-only access.'}</p>
      </div>

      {canManage ? (
        <section className="workspace-section" aria-labelledby="catalogue-session-title">
          <div className="section-heading"><div><h2 id="catalogue-session-title">Create public or internal session inventory</h2><p>Start from the calendar, use configurable minimum participants, then publish public inventory for Sales selection.</p></div></div>
          <ActionForm name="training-1" action={createCatalogueSessionAction} className="workflow-form">
            <div className="field-grid field-grid-three">
              <label className="field"><span>Offering</span><select name="offering_type"><option value="public">Public / sellable</option><option value="internal">Internal academy use</option></select></label>
              <label className="field"><span>Course</span><select name="course_id" required defaultValue=""><option value="" disabled>Select course</option>{workspace.courses.map((item) => <option value={item.id} key={item.id}>{item.code} · {item.title}</option>)}</select></label>
              <label className="field"><span>Delivery type</span><select name="learning_type"><option value="classroom">Classroom</option><option value="virtual">Virtual</option><option value="onsite">Onsite</option></select></label>
              <label className="field"><span>Trainer <small>qualified for the course</small></span><select name="trainer_id" defaultValue=""><option value="">To be assigned</option>{workspace.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
              <label className="field"><span>Venue</span><select name="venue_id" required defaultValue=""><option value="" disabled>Select venue</option>{workspace.venues.map((item) => <option value={item.id} key={item.id}>{item.name} · {item.venue_type}</option>)}</select></label>
              <label className="field"><span>Room <small>optional; physical only</small></span><select name="room_id" defaultValue=""><option value="">Venue-wide booking</option>{workspace.rooms.map((item) => <option value={item.id} key={item.id}>{workspace.venues.find((venue) => venue.id === item.venue_id)?.name} · {item.name} · max {item.capacity}</option>)}</select></label>
              <label className="field"><span>Capacity</span><input name="capacity" type="number" min="1" required /></label>
              <label className="field"><span>Minimum participants</span><input name="minimum_participants" type="number" min="1" defaultValue="8" required /></label>
              <RoomFit venues={workspace.venues} rooms={workspace.rooms} />
              <label className="field"><span>Starts (Manila time)</span><input name="starts_at" type="datetime-local" required /></label>
              <label className="field"><span>Ends (Manila time)</span><input name="ends_at" type="datetime-local" required /></label>
              <label className="field field-wide"><span>Delivery notes</span><textarea name="notes" rows={3} maxLength={2000} placeholder="Session purpose, joining instructions, or internal brief" /></label>
            </div>
            <p className="form-help">The database checks qualification, trainer availability and overlapping schedule blocks before saving. Seats above the room save as a draft with a warning. An end on a later date makes one training day per date, each from the start time to the end time. Remove a date without class on the session page.</p>
            <SubmitButton>Create draft session</SubmitButton>
          </ActionForm>
        </section>
      ) : null}

      {canManage ? (
        <section className="workspace-section" aria-labelledby="schedule-title">
          <div className="section-heading"><div><h2 id="schedule-title">Schedule an accepted order line</h2><p>Scheduling starts fulfillment automatically. Course and delivery type remain locked to the commercial agreement.</p></div></div>
          {schedulableLines.length === 0 ? (
            <EmptyState>No accepted order lines are waiting for scheduling. Review the <Link className="table-link" href="/my-work">Operations handoff queue</Link>.</EmptyState>
          ) : (
            <ActionForm name="training-2" action={createSessionAction} className="workflow-form">
              <div className="field-grid field-grid-three">
                <label className="field field-wide"><span>Accepted order line</span><select name="order_line_id" required defaultValue=""><option value="" disabled>Select an order line</option>{schedulableLines.map((line) => { const order = orderById.get(line.order_id); const course = courseById.get(line.course_id); return <option value={line.id} key={line.id}>{displayNumber('ORD', order?.order_number ?? 0)} · {customerName.get(order?.customer_id ?? '')} · {course?.code} · {line.learning_type} · {line.participant_count} participants</option> })}</select></label>
                <label className="field"><span>Trainer <small>qualified for the course</small></span><select name="trainer_id" required defaultValue=""><option value="" disabled>Select trainer</option>{workspace.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
                <label className="field"><span>Venue</span><select name="venue_id" required defaultValue=""><option value="" disabled>Select venue</option>{workspace.venues.map((item) => <option value={item.id} key={item.id}>{item.name} · {item.venue_type}{item.capacity ? ` · max ${item.capacity}` : ''}</option>)}</select></label>
                <label className="field"><span>Capacity</span><input name="capacity" type="number" min="1" required /></label>
                <RoomFit venues={workspace.venues} rooms={workspace.rooms} />
                <label className="field"><span>Starts (Manila time)</span><input name="starts_at" type="datetime-local" required /></label>
                <label className="field"><span>Ends (Manila time)</span><input name="ends_at" type="datetime-local" required /></label>
                <label className="field field-wide"><span>Delivery notes</span><textarea name="notes" rows={3} maxLength={2000} placeholder="Trainer brief, room instructions, or joining details" /></label>
              </div>
              <p className="form-help">The database verifies trainer qualification, venue type, ordered headcount, and overlapping bookings before saving. Seats above the room save as a draft with a warning. An end on a later date makes one training day per date, each from the start time to the end time. The booking takes the whole venue. Choose a room on the session page.</p>
              <SubmitButton>Schedule session</SubmitButton>
            </ActionForm>
          )}
        </section>
      ) : null}

      {canManage && workspace.sessions.length ? <p className="muted">Delivery ownership: {ownerName.get(workspace.sessions[0].operations_owner_id) ?? 'Operations'} is shown on each session record.</p> : null}
    </AppShell>
  )
}
