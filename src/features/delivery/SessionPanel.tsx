import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { Notice } from '@/components/ui/Notice'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { assignTrainerAction, moveSessionAction, setVenueSeatsAction } from './actions'
import { formatCalendarDay } from './calendar'
import { formatSessionTime } from './rules'
import { kindLabel, seminarNumber, trainerClashes, webshopLink, type SessionView } from './sessionView'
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
}

/** Quick review and the two most frequent changes, beside the calendar. The session page keeps the rest. */
export function SessionPanel({ view, all, workspace, canManage, closeHref, returnTo, message, error }: SessionPanelProps) {
  const { session } = view
  const editable = canManage && (session.status === 'scheduled' || session.status === 'open')
  const first = view.days[0]
  const last = view.days[view.days.length - 1]
  const firstBlock = view.blocks[0]
  const today = new Date()
  const qualified = new Set(workspace.trainerCourses.filter((item) => item.course_id === session.course_id && (!item.qualified_until || new Date(item.qualified_until) >= today)).map((item) => item.trainer_id))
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

  return (
    <aside className="td-panel" aria-labelledby="td-panel-title">
      <Notice message={message} error={error} inline />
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
        <span className={`td-chip td-chip-${session.status}`}>{session.status.replaceAll('_', ' ')}</span>
      </div>

      {view.issues.length ? (
        <div className="td-issues" role="note" aria-label="Open points">
          <strong>Open points</strong>
          <ul>{view.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
        </div>
      ) : null}

      <dl className="td-facts">
        <div><dt>Seats</dt><dd>{view.seats.occupied} of {session.capacity} taken · minimum {session.minimum_participants}{view.seats.waitlisted ? ` · ${view.seats.waitlisted} waiting` : ''}</dd></div>
        <div><dt>Times</dt><dd>{formatSessionTime(firstBlock.starts_at)} to {formatSessionTime(firstBlock.ends_at)} Manila time{view.blocks.length > 1 ? ` · ${view.blocks.length} schedule blocks` : ''}</dd></div>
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
            <p className="td-help">Every day moves by the same number of days. Times, venue and trainer stay. Go/No-Go resets to pending.{session.offering_type === 'public' && session.publication_status === 'published' ? ' Marketing gets a work item to update the webshop.' : ''}</p>
            <SubmitButton className="button-secondary">Move session</SubmitButton>
          </ActionForm>

          <ActionForm name="panel-trainer" action={assignTrainerAction} className="td-panel-form">
            <input type="hidden" name="session_id" value={session.id} />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="expected_version" value={session.updated_at} />
            <h3>{session.trainer_id ? 'Change trainer' : 'Assign trainer'}</h3>
            <label className="field"><span>Trainer <em>required</em></span>
              <select name="trainer_id" required defaultValue={session.trainer_id ?? ''}>
                <option value="" disabled>Select trainer</option>
                {trainers.map((item) => {
                  const clash = clashes.get(item.id)
                  const note = clash ? ` · booked ${formatCalendarDay(clash.day, { day: 'numeric', month: 'short' })} on ${clash.sessionNumber}` : qualified.has(item.id) ? ' · qualified' : ' · not qualified for this course'
                  return <option value={item.id} key={item.id}>{item.name}{note}</option>
                })}
              </select>
            </label>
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
              <select name="place" required defaultValue={currentPlace}>
                {places.map((place) => <option value={place.value} key={place.value}>{place.label}</option>)}
              </select>
            </label>
            <div className="td-field-pair">
              <label className="field"><span>Seats <em>required</em></span><input name="capacity" type="number" inputMode="numeric" min={Math.max(1, view.seats.occupied)} step={1} required defaultValue={session.capacity} /></label>
              <label className="field"><span>Minimum <em>required</em></span><input name="minimum_participants" type="number" inputMode="numeric" min={1} step={1} required defaultValue={session.minimum_participants} /></label>
            </div>
            {severalPlaces ? <p className="td-clash" role="note">The days of this session use different venues today. A save here sets one venue for every day.</p> : null}
            <p className="td-help">Applies to every day of this session. Dates, times, trainer and Go/No-Go stay.{view.seats.occupied ? ` ${view.seats.occupied} seats are taken, so seats cannot go below ${view.seats.occupied}.` : ''} The database checks venue size and clashes when you save.{session.offering_type === 'public' && session.publication_status === 'published' ? ' Marketing gets a work item to update the webshop.' : ''}</p>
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
