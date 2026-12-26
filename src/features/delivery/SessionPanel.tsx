import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { assignTrainerAction, moveSessionAction } from './actions'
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
}

/** Quick review and the two most frequent changes, beside the calendar. The session page keeps the rest. */
export function SessionPanel({ view, all, workspace, canManage, closeHref, returnTo }: SessionPanelProps) {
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
  const seminar = seminarNumber(view.course)
  const shopUrl = webshopLink(view.course)
  const published = session.publication_status === 'published'

  return (
    <aside className="td-panel" aria-labelledby="td-panel-title">
      <header>
        <div>
          <p className="td-panel-kicker">{view.number} · {formatCalendarDay(first, { day: 'numeric', month: 'short' })}{first !== last ? ` to ${formatCalendarDay(last, { day: 'numeric', month: 'short', year: 'numeric' })} · ${view.days.length} days` : ` ${first.slice(0, 4)}`}</p>
          <h2 id="td-panel-title">{view.title}</h2>
          <p className="td-panel-seminar">Seminar number: {seminar ? <span>{seminar}</span> : 'to be confirmed'}</p>
        </div>
        <Link className="td-panel-close" href={closeHref} scroll={false} aria-label="Close session panel">×</Link>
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
            <h3>Move to new dates</h3>
            <label className="field"><span>New first day <em>required</em></span><input name="start_date" type="date" required defaultValue={first} /></label>
            <p className="td-help">Every day moves by the same number of days. Times, venue and trainer stay. Go/No-Go resets to pending.{session.offering_type === 'public' && session.publication_status === 'published' ? ' Marketing gets a work item to update the webshop.' : ''}</p>
            <SubmitButton className="button-secondary">Move session</SubmitButton>
          </ActionForm>

          <ActionForm name="panel-trainer" action={assignTrainerAction} className="td-panel-form">
            <input type="hidden" name="session_id" value={session.id} />
            <input type="hidden" name="return_to" value={returnTo} />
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
        </>
      ) : (
        <p className="td-help">{canManage ? 'This session is no longer open for schedule changes.' : 'Your role has read-only access to this session.'}</p>
      )}

      <footer>
        <Link className="button" href={`/training/sessions/${session.id}`}>Open full session page</Link>
        <p className="td-help">Venue, room, seats, Go/No-Go, participants and cancel are on the full page.</p>
      </footer>
    </aside>
  )
}
