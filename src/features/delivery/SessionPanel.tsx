import { RecordSelect } from '@/components/ui/RecordSelect'
import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { Notice } from '@/components/ui/Notice'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { assignTrainerAction, moveSessionAction, setVenueSeatsAction } from './actions'
import { formatCalendarDay, manilaDateKey } from './calendar'
import { RoomFit } from './RoomFit'
import { SeatFields } from './SeatFields'
import { formatSessionTime, isConfirmedSession } from './rules'
import { blocksMovedTo, bookedAtSameTime, kindLabel, seminarNumber, statusLabel, trainerClashes, webshopLink, type SameTimeBooking, type SessionView } from './sessionView'
import type { DeliveryWorkspace } from './types'

interface SessionPanelProps {
  view: SessionView
  all: SessionView[]
  workspace: DeliveryWorkspace
  canManage: boolean
  closeHref: string
  /** Where a save comes back to: the calendar as it is now, with this panel open. */
  returnTo: string
  message?: string
  error?: string
  /** The panel form whose save was refused, with the value that was tried. */
  failed?: PanelFailure
}

export interface PanelFailure {
  form: 'move' | 'trainer' | 'place'
  tried: string
  /** True when the database refused because the time is already booked. */
  clash: boolean
}

function sameTimeText(found: SameTimeBooking[]): string {
  if (!found.length) return ''
  return ` Booked at the same time: ${found.map((item) => `${item.sessionNumber} (${item.title}) on ${formatCalendarDay(item.day, { day: 'numeric', month: 'short' })}`).join(', ')}.`
}

/** Quick review and the two most frequent changes, beside the calendar. The session page keeps the rest. */
export function SessionPanel({ view, all, workspace, canManage, closeHref, returnTo, message, error, failed }: SessionPanelProps) {
  const { session } = view
  const editable = canManage && (session.status === 'scheduled' || session.status === 'open')
  const first = view.days[0]
  const last = view.days[view.days.length - 1]
  const firstBlock = view.blocks[0]
  // A qualification counts when it still holds on the last training day.
  const lastDay = manilaDateKey(session.ends_at)
  const qualified = new Set(workspace.trainerCourses.filter((item) => item.course_id === session.course_id && (!item.qualified_until || item.qualified_until >= lastDay)).map((item) => item.trainer_id))
  const clashes = editable ? trainerClashes(view, all) : new Map()
  const trainers = [...workspace.trainers].sort((a, b) => Number(qualified.has(b.id)) - Number(qualified.has(a.id)) || a.name.localeCompare(b.name))
  const currentClash = session.trainer_id ? clashes.get(session.trainer_id) : undefined
  // Venues of the right kind for this delivery mode, each followed by its rooms.
  const venueKind = session.learning_type === 'virtual' ? 'virtual' : 'physical'
  const places = workspace.venues.filter((venue) => venue.venue_type === venueKind).flatMap((venue) => [
    { value: venue.id, label: `${venue.name}${venue.capacity ? ` · up to ${venue.capacity} seats` : ''}` },
    ...workspace.rooms.filter((room) => room.venue_id === venue.id).map((room) => ({ value: `${venue.id}|${room.id}`, label: `${venue.name} · ${room.name} · up to ${room.capacity} seats` })),
  ])
  const currentPlace = session.room_id ? `${session.venue_id}|${session.room_id}` : session.venue_id
  if (!places.some((place) => place.value === currentPlace)) places.unshift({ value: currentPlace, label: `${view.venueName}${view.roomName ? ` · ${view.roomName}` : ''}` })
  const severalPlaces = new Set(view.blocks.map((block) => `${block.venue_id}|${block.room_id ?? ''}`)).size > 1
  const seminar = seminarNumber(view.course)
  const shopUrl = webshopLink(view.course)
  const published = session.publication_status === 'published'

  // A refused save shows under its own field. After a clash it names the sessions in the way.
  let clashWith: SameTimeBooking[] = []
  if (error && failed?.clash) {
    if (failed.form === 'trainer') clashWith = bookedAtSameTime(view.blocks.map((block) => ({ ...block, trainer_id: failed.tried })), all, session.id, 'trainer')
    if (failed.form === 'place') {
      const [venueId, roomId] = failed.tried.split('|')
      clashWith = bookedAtSameTime(view.blocks.map((block) => ({ ...block, venue_id: venueId, room_id: roomId || null })), all, session.id, 'place')
    }
    if (failed.form === 'move') {
      const moved = blocksMovedTo(view.blocks, first, failed.tried)
      const byTrainer = bookedAtSameTime(moved, all, session.id, 'trainer')
      clashWith = byTrainer.length ? byTrainer : bookedAtSameTime(moved, all, session.id, 'place')
    }
  }
  const refusal = (form: PanelFailure['form']) => (error && failed?.form === form ? <Notice field error={`${error}${error.endsWith('.') ? '' : '.'}${sameTimeText(clashWith)}`} /> : null)
  const timeParts = view.blocks.length === view.days.length ? `${view.days.length} days` : `${view.blocks.length} time slots`

  return (
    <aside className="td-panel" aria-labelledby="td-panel-title">
      <Notice message={message} error={error && failed ? undefined : error} inline />
      <header>
        <div>
          <p className="td-panel-kicker">{view.number} · {formatCalendarDay(first, { day: 'numeric', month: 'short' })}{first !== last ? ` to ${formatCalendarDay(last, { day: 'numeric', month: 'short', year: 'numeric' })} · ${view.days.length} days` : ` ${first.slice(0, 4)}`}</p>
          <h2 id="td-panel-title" tabIndex={-1}>{view.title}</h2>
          <p className="td-panel-seminar">Seminar number: {seminar ? <span>{seminar}</span> : 'to be confirmed'}</p>
        </div>
        <Link className="td-panel-close" href={closeHref} scroll={false} aria-label="Close session panel" title="Close (Esc)">×</Link>
      </header>

      <div className="td-chips">
        <span className={`td-chip td-chip-${view.kind}`}>{kindLabel(view.kind)}</span>
        <span className="td-chip">{view.mode}</span>
        <span className="td-chip">{view.offering}</span>
        <span className={`td-chip td-chip-${session.go_status}`}>{view.goLabel}</span>
        <span className={`td-chip td-chip-${session.status}`}>{statusLabel(session.status)}</span>
      </div>

      {view.issues.length ? (
        <div className="td-issues" role="note" aria-label="Open points">
          <strong>Open points</strong>
          <ul>{view.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
        </div>
      ) : null}

      <dl className="td-facts">
        <div><dt>Seats</dt><dd>{view.seats.occupied} of {session.capacity} taken · minimum {session.minimum_participants}{view.seats.waitlisted ? ` · ${view.seats.waitlisted} waiting` : ''}</dd></div>
        <div><dt>Times</dt><dd>{formatSessionTime(firstBlock.starts_at)} to {formatSessionTime(firstBlock.ends_at)} Manila time{view.blocks.length > 1 ? ` · ${timeParts}` : ''}</dd></div>
        <div><dt>Trainer</dt><dd>{view.trainerName ?? 'No trainer yet'}</dd></div>
        <div><dt>Venue</dt><dd>{view.venueName}{view.roomName ? ` · ${view.roomName}` : ''}</dd></div>
        {view.customerName ? <div><dt>Customer</dt><dd>{view.customerName}</dd></div> : null}
        {session.offering_type === 'public' ? (
          <div>
            <dt>Webshop</dt>
            <dd>
              {published ? 'Published' : session.publication_status.replaceAll('_', ' ')}
              {published ? (shopUrl
                ? <> · <a className="td-external" href={shopUrl} target="_blank" rel="noopener noreferrer">Open webshop page<span className="sr-only"> (opens in a new tab)</span> ↗</a></>
                : ' · no webshop page on record') : null}
            </dd>
          </div>
        ) : null}
      </dl>

      {editable ? (
        <>
          <ActionForm name="panel-move" action={moveSessionAction} className="td-panel-form">
            <input type="hidden" name="session_id" value={session.id} />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="expected_version" value={session.updated_at} />
            <h3>Move to new dates</h3>
            <label className="field"><span>New first day <em>required</em></span><input name="start_date" type="date" required defaultValue={first} /></label>
            {refusal('move')}
            <p className="td-help">Every day moves by the same number of days. Times, venue and trainer stay. Go/No-Go resets to pending.{session.offering_type === 'public' && session.publication_status === 'published' ? ' Marketing gets a work item to update the webshop.' : ''}</p>
            <SubmitButton className="button-secondary">Move session</SubmitButton>
          </ActionForm>

          <ActionForm name="panel-trainer" action={assignTrainerAction} className="td-panel-form">
            <input type="hidden" name="session_id" value={session.id} />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="expected_version" value={session.updated_at} />
            <h3>{session.trainer_id ? 'Change trainer' : 'Assign trainer'}</h3>
            <label className="field"><span>Trainer <em>required</em></span>
              <RecordSelect name="trainer_id" required defaultValue={session.trainer_id ?? ''}>
                <option value="" disabled>Select trainer</option>
                {trainers.map((item) => {
                  const clash = clashes.get(item.id)
                  const note = clash ? ` · booked ${formatCalendarDay(clash.day, { day: 'numeric', month: 'short' })} on ${clash.sessionNumber}` : qualified.has(item.id) ? ' · qualified' : ' · not qualified for this course'
                  return <option value={item.id} key={item.id}>{item.name}{note}</option>
                })}
              </RecordSelect>
            </label>
            {refusal('trainer')}
            {currentClash ? <p className="td-clash" role="alert">The current trainer is also booked on {formatCalendarDay(currentClash.day, { day: 'numeric', month: 'short' })} for {currentClash.sessionNumber}.</p> : null}
            <p className="td-help">The trainer is set for every day of this session. The database checks qualification and clashes when you save.</p>
            <SubmitButton className="button-secondary">Save trainer</SubmitButton>
          </ActionForm>

          <ActionForm name="panel-place" action={setVenueSeatsAction} className="td-panel-form">
            <input type="hidden" name="session_id" value={session.id} />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="expected_version" value={session.updated_at} />
            <h3>Venue and seats</h3>
            <label className="field"><span>Venue and room <em>required</em></span>
              <RecordSelect name="place" required defaultValue={currentPlace}>
                {places.map((place) => <option value={place.value} key={place.value}>{place.label}</option>)}
              </RecordSelect>
            </label>
            {refusal('place')}
            <SeatFields key={session.updated_at} capacity={session.capacity} minimum={session.minimum_participants} occupied={view.seats.occupied} limit={view.seatLimit} />
            <RoomFit venues={workspace.venues} rooms={workspace.rooms} confirmed={isConfirmedSession(session)} />
            {severalPlaces ? <p className="td-clash" role="note">The days of this session use different venues today. A save here sets one venue for every day.</p> : null}
            <p className="td-help">Applies to every day of this session. Dates, times, trainer and Go/No-Go stay.{view.seats.occupied ? ` ${view.seats.occupied} seats are taken, so seats cannot go below ${view.seats.occupied}.` : ''} The database checks clashes when you save.{session.offering_type === 'public' && session.publication_status === 'published' ? ' Marketing gets a work item to update the webshop.' : ''}</p>
            <SubmitButton className="button-secondary">Save venue and seats</SubmitButton>
          </ActionForm>
        </>
      ) : (
        <p className="td-help">{canManage ? 'This session is no longer open for schedule changes.' : 'Your role has read-only access to this session.'}</p>
      )}

      <footer>
        <Link className="button" href={`/training/sessions/${session.id}`}>Open full session page</Link>
        <p className="td-help">Go/No-Go, participants, single-day changes and cancel are on the full page.</p>
      </footer>
    </aside>
  )
}
