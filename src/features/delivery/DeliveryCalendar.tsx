import { Fragment } from 'react'
import Link from 'next/link'
import { EmptyState } from '@/components/ui/EmptyState'
import {
  CALENDAR_VIEWS,
  SESSION_STATUSES,
  UNASSIGNED_TRAINER,
  WEEKDAY_LABELS,
  calendarPeriodLabel,
  formatCalendarDay,
  isDateInAnchorMonth,
  monthCalendarDays,
  moveCalendarAnchor,
  weekCalendarDays,
  type CalendarView,
} from './calendar'
import { CalendarControls } from './CalendarControls'
import { layoutMonth, type WeekBar, type WeekLayout } from './monthLayout'
import { CalendarAssist } from './CalendarAssist'
import { isBookable } from './rules'
import { SessionPanel, type PanelFailure } from './SessionPanel'
import { buildSessionViews, kindLabel, matchesSearch, modeLabel, offeringLabel, statusLabel, type CourseKind, type SessionView } from './sessionView'
import type { DeliveryWorkspace, SessionStatus } from './types'

export const LIST_SORTS = ['date', 'course', 'mode', 'offering', 'trainer', 'venue', 'seats', 'go', 'status'] as const
export type ListSort = (typeof LIST_SORTS)[number]
export const LIST_PAGE_SIZE = 25
// Rows of sessions a week shows before "+n more". Six keeps a busy week of the 2027 calendar almost whole.
const MONTH_LANES = 6

/** Everything the address holds about the calendar. Empty text means "not set". */
export interface CalendarState {
  view: CalendarView
  date: string
  q: string
  trainer: string
  venue: string
  status: SessionStatus | ''
  category: string
  course: string
  offering: '' | 'public' | 'private' | 'internal'
  mode: '' | 'classroom' | 'virtual' | 'onsite'
  seats: '' | 'open'
  kind: '' | CourseKind
  session: string
  sort: ListSort
  dir: 'asc' | 'desc'
  page: number
}

const FILTER_KEYS = ['q', 'trainer', 'venue', 'status', 'category', 'course', 'offering', 'mode', 'seats', 'kind'] as const

export function calendarHref(state: CalendarState, changes: Partial<CalendarState> = {}): string {
  const next = { ...state, ...changes }
  const params = new URLSearchParams({ view: next.view, date: next.date })
  for (const key of FILTER_KEYS) if (next[key]) params.set(key, next[key])
  if (next.sort !== 'date') params.set('sort', next.sort)
  if (next.dir !== 'asc') params.set('dir', next.dir)
  if (next.page > 1) params.set('page', String(next.page))
  if (next.session) params.set('session', next.session)
  return `/training?${params.toString()}`
}

function dayRange(view: SessionView): string {
  const first = view.days[0]
  const last = view.days[view.days.length - 1]
  if (first === last) return formatCalendarDay(first, { day: 'numeric', month: 'short', year: 'numeric' })
  const year = last.slice(0, 4)
  if (first.slice(0, 7) === last.slice(0, 7)) return `${formatCalendarDay(first, { month: 'short', day: 'numeric' })} to ${Number(last.slice(8))}, ${year}`
  return `${formatCalendarDay(first, { month: 'short', day: 'numeric' })} to ${formatCalendarDay(last, { month: 'short', day: 'numeric' })}, ${year}`
}

function seatText(view: SessionView): string {
  return `${view.seats.occupied} booked, needs ${view.session.minimum_participants}`
}

/** The venue, unless it only repeats the delivery mode ("Online" at "Online"). */
function venueFact(view: SessionView): string[] {
  return view.venueName.trim().toLowerCase() === view.mode.toLowerCase() ? [] : [view.venueName]
}

/** Everything about a session in one line, for the tooltip. */
function fullLabel(view: SessionView): string {
  return [
    view.title,
    dayRange(view),
    kindLabel(view.kind),
    view.mode,
    view.offering,
    `${view.seats.occupied} of ${view.session.capacity} seats, minimum ${view.session.minimum_participants}`,
    view.goLabel,
    ...venueFact(view),
    view.trainerName ?? 'No trainer yet',
    view.session.status === 'cancelled' ? 'Cancelled' : '',
  ].filter(Boolean).join(' · ')
}

/** Short facts on as many lines as they need. The stylesheet puts a dot between two facts on one line. */
function Facts({ items }: { items: string[] }) {
  return <span className="td-facts-line">{items.map((item, index) => <Fragment key={index}>{' '}<span>{item}</span></Fragment>)}</span>
}

function SessionBar({ view, bar, state, wide }: { view: SessionView; bar: Pick<WeekBar, 'column' | 'span' | 'lane' | 'firstDayNumber' | 'totalDays' | 'continuesBefore' | 'continuesAfter'>; state: CalendarState; wide: boolean }) {
  const selected = state.session === view.session.id
  const all = [view.mode, view.offering, seatText(view), view.goLabel, ...venueFact(view), view.trainerName ?? 'No trainer yet']
  // The week and a bar of three or more days have room for every fact. In the month a shorter bar keeps
  // the mode and the seats, and a one-day bar names Go/No-Go only once it is decided.
  const undecided = view.session.go_status === 'pending'
  const facts = wide || bar.span >= 3 ? all : [view.mode, seatText(view), ...(bar.span === 1 && undecided ? [] : [view.goLabel])]
  // What a screen reader hears after the visible text: the dates, the type that only the color shows,
  // and whatever the bar had no room for.
  const spoken = [
    dayRange(view),
    kindLabel(view.kind),
    ...all.filter((fact) => !facts.includes(fact)),
    `${view.session.capacity} seats`,
    view.session.status === 'cancelled' ? 'Cancelled' : '',
  ].filter(Boolean).join(', ')
  const classes = [
    'td-bar',
    `td-bar-${view.kind}`,
    `td-bar-${view.session.learning_type}`,
    `td-bar-${view.session.offering_type}`,
    selected ? 'td-bar-selected' : '',
    view.session.status === 'cancelled' ? 'td-bar-cancelled' : '',
    bar.continuesBefore ? 'td-bar-from-before' : '',
    bar.continuesAfter ? 'td-bar-goes-on' : '',
  ].filter(Boolean).join(' ')
  return (
    <Link
      className={classes}
      style={{ gridColumn: `${bar.column} / span ${bar.span}`, gridRow: bar.lane + 1 }}
      data-days={bar.span}
      data-session={view.session.id}
      href={calendarHref(state, { session: view.session.id })}
      scroll={false}
      aria-current={selected ? 'true' : undefined}
      title={fullLabel(view)}
    >
      <b>{bar.totalDays > 1 && bar.firstDayNumber > 1 ? `Day ${bar.firstDayNumber} · ` : ''}{view.title}</b>
      <Facts items={facts} />
      <span className="sr-only">, {spoken}</span>
    </Link>
  )
}

/** A month or week without weekend sessions gives most of the weekend width to the weekdays. */
function isQuietWeekend(weeks: WeekLayout[]): boolean {
  return !weeks.some((week) => week.bars.some((bar) => bar.column + bar.span - 1 >= 6) || week.hidden.slice(5).some(Boolean))
}

function MonthView({ views, state, today }: { views: SessionView[]; state: CalendarState; today: string }) {
  const byId = new Map(views.map((view) => [view.session.id, view]))
  const weeks = layoutMonth(monthCalendarDays(state.date), views.map((view) => ({ sessionId: view.session.id, days: view.days })), MONTH_LANES)
  return (
    <div className={`td-month${isQuietWeekend(weeks) ? ' td-month-quiet-weekend' : ''}`} role="group" aria-label={`Training calendar, ${calendarPeriodLabel(state.date, 'month')}`}>
      <div className="td-weekdays" aria-hidden="true">{WEEKDAY_LABELS.map((day) => <span key={day}>{day}</span>)}</div>
      {weeks.map((week) => (
        <div className="td-week" key={week.days[0]} style={{ gridTemplateRows: `var(--td-day-head) repeat(${Math.max(week.lanes, 1)}, auto) minmax(var(--td-day-foot), auto)` }}>
          {week.days.map((day, index) => (
            <div
              className={`td-day${isDateInAnchorMonth(day, state.date) ? '' : ' td-day-outside'}${day === today ? ' td-day-today' : ''}${index > 4 ? ' td-day-weekend' : ''}`}
              style={{ gridColumn: index + 1, gridRow: `1 / span ${Math.max(week.lanes, 1) + 2}` }}
              key={day}
            >
              <span className="td-day-number">{formatCalendarDay(day, index === 0 || day.endsWith('-01') ? { day: 'numeric', month: 'short' } : { day: 'numeric' })}</span>
            </div>
          ))}
          {week.bars.map((bar) => {
            const view = byId.get(bar.sessionId)
            return view ? <SessionBar view={view} bar={bar} state={state} wide={false} key={`${bar.sessionId}-${bar.column}`} /> : null
          })}
          {week.hidden.map((count, index) => count ? (
            <Link className="td-more" style={{ gridColumn: index + 1, gridRow: Math.max(week.lanes, 1) + 2 }} href={calendarHref(state, { view: 'week', date: week.days[index], session: '' })} key={week.days[index]}>
              +{count} more
            </Link>
          ) : null)}
        </div>
      ))}
    </div>
  )
}

function WeekView({ views, state, today }: { views: SessionView[]; state: CalendarState; today: string }) {
  const days = weekCalendarDays(state.date)
  const byId = new Map(views.map((view) => [view.session.id, view]))
  const [week] = layoutMonth(days, views.map((view) => ({ sessionId: view.session.id, days: view.days })), 99)
  // The phone agenda below has its own empty text.
  if (!week.bars.length) return <div className="td-desktop-only"><EmptyState>No sessions match in this week.</EmptyState></div>
  return (
    <div className={`td-month td-weekview${isQuietWeekend([week]) ? ' td-month-quiet-weekend' : ''}`} role="group" aria-label={`Training calendar, week of ${calendarPeriodLabel(state.date, 'week')}`}>
      <div className="td-week" style={{ gridTemplateRows: `var(--td-day-head) repeat(${week.lanes}, auto) var(--td-day-foot)` }}>
        {days.map((day, index) => (
          <div className={`td-day${day === today ? ' td-day-today' : ''}${index > 4 ? ' td-day-weekend' : ''}`} style={{ gridColumn: index + 1, gridRow: `1 / span ${week.lanes + 2}` }} key={day}>
            <span className="td-day-number"><small>{formatCalendarDay(day, { weekday: 'short' })}</small> {formatCalendarDay(day, { day: 'numeric', month: 'short' })}</span>
          </div>
        ))}
        {week.bars.map((bar) => {
          const view = byId.get(bar.sessionId)
          return view ? <SessionBar view={view} bar={bar} state={state} wide key={`${bar.sessionId}-${bar.column}`} /> : null
        })}
      </div>
    </div>
  )
}

/** The phone layout of the month and week views: one group per day. */
function Agenda({ views, state, days }: { views: SessionView[]; state: CalendarState; days: string[] }) {
  const wanted = new Set(days)
  const groups = new Map<string, SessionView[]>()
  for (const view of views) for (const day of view.days) if (wanted.has(day)) groups.set(day, [...(groups.get(day) ?? []), view])
  const dayKeys = Array.from(groups.keys()).sort()
  if (!dayKeys.length) return <div className="td-agenda"><EmptyState>No sessions match in this period.</EmptyState></div>
  return (
    <div className="td-agenda">
      {dayKeys.map((day) => (
        <section key={day} aria-label={formatCalendarDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}>
          <h2>{formatCalendarDay(day, { weekday: 'short', day: 'numeric', month: 'short' })}</h2>
          {groups.get(day)!.map((view) => (
            <Link className={`td-agenda-item td-bar-${view.kind} td-bar-${view.session.learning_type} td-bar-${view.session.offering_type}${view.session.status === 'cancelled' ? ' td-bar-cancelled' : ''}${state.session === view.session.id ? ' td-bar-selected' : ''}`} href={calendarHref(state, { session: view.session.id })} scroll={false} key={view.session.id} data-session={view.session.id}>
              <b>{view.title}</b>
              <Facts items={[...(view.session.status === 'cancelled' ? ['Cancelled'] : []), ...(view.days.length > 1 ? [`Day ${view.days.indexOf(day) + 1} of ${view.days.length}`] : []), view.mode, view.offering, seatText(view), view.goLabel, ...venueFact(view), view.trainerName ?? 'No trainer yet']} />
              <span className="sr-only">, {kindLabel(view.kind)}</span>
            </Link>
          ))}
        </section>
      ))}
    </div>
  )
}

function sortValue(view: SessionView, sort: ListSort): string | number {
  if (sort === 'course') return view.title.toLowerCase()
  if (sort === 'trainer') return (view.trainerName ?? '').toLowerCase()
  if (sort === 'venue') return view.venueName.toLowerCase()
  if (sort === 'seats') return view.seats.occupied
  if (sort === 'status') return view.session.status
  if (sort === 'mode') return view.mode
  if (sort === 'offering') return view.offering
  if (sort === 'go') return view.session.go_status
  return view.session.starts_at
}

function ListView({ views, state, allDates }: { views: SessionView[]; state: CalendarState; allDates: boolean }) {
  const scoped = allDates ? views : views.filter((view) => view.days.some((day) => isDateInAnchorMonth(day, state.date)))
  if (!scoped.length) return <EmptyState>{allDates ? 'No sessions match this search.' : 'No sessions match in this month.'}</EmptyState>
  const direction = state.dir === 'desc' ? -1 : 1
  const sorted = [...scoped].sort((a, b) => {
    const left = sortValue(a, state.sort)
    const right = sortValue(b, state.sort)
    return (left < right ? -1 : left > right ? 1 : a.session.starts_at.localeCompare(b.session.starts_at)) * direction
  })
  const pages = Math.max(1, Math.ceil(sorted.length / LIST_PAGE_SIZE))
  const page = Math.min(state.page, pages)
  const rows = sorted.slice((page - 1) * LIST_PAGE_SIZE, page * LIST_PAGE_SIZE)
  const heading = (sort: ListSort, label: string, className?: string) => {
    const active = state.sort === sort
    return (
      <th scope="col" className={className} aria-sort={active ? (state.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
        <Link href={calendarHref(state, { sort, dir: active && state.dir === 'asc' ? 'desc' : 'asc', page: 1 })} scroll={false}>{label}<span aria-hidden="true">{active ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span></Link>
      </th>
    )
  }
  return (
    <>
      <div className="td-table-wrap">
        <table className="td-table">
          <caption className="sr-only">Sessions, {allDates ? 'all dates' : calendarPeriodLabel(state.date, 'month')}</caption>
          <thead>
            <tr>{heading('date', 'Dates')}{heading('course', 'Course')}{heading('mode', 'Mode', 'td-col-extra')}{heading('offering', 'Offering', 'td-col-extra')}{heading('trainer', 'Trainer')}{heading('venue', 'Venue')}{heading('seats', 'Seats')}{heading('go', 'Go/No-Go')}{heading('status', 'Status')}</tr>
          </thead>
          <tbody>
            {rows.map((view) => (
              <tr key={view.session.id} className={state.session === view.session.id ? 'td-row-selected' : undefined}>
                <td className="td-nowrap">{dayRange(view)}{view.days.length > 1 ? <small>{view.days.length} days</small> : null}</td>
                <th scope="row" className="td-col-course"><Link href={calendarHref(state, { session: view.session.id })} scroll={false} data-session={view.session.id}>{view.title}</Link><small>{view.number}{view.customerName ? ` · ${view.customerName}` : ''}<span className="td-col-folded"> · {view.mode} · {view.offering} · {kindLabel(view.kind)}</span></small></th>
                <td className="td-col-extra">{view.mode}<small>{kindLabel(view.kind)}</small></td>
                <td className="td-col-extra">{view.offering}</td>
                <td data-label="Trainer">{view.trainerName ?? <span className="td-open-point">No trainer yet</span>}</td>
                <td data-label="Venue">{view.venueName}</td>
                <td className="td-nowrap" data-label="Seats">{view.seats.occupied} of {view.session.capacity}<small>min {view.session.minimum_participants}</small></td>
                {/* Color marks what differs from a planned session. The two starting values stay plain text. */}
                <td data-label="Go/No-Go">{view.session.go_status === 'pending' ? <span className="td-open-point">Pending</span> : <span className={`td-chip td-chip-${view.session.go_status}`}>{view.goLabel}</span>}</td>
                <td data-label="Status">{view.session.status === 'scheduled' ? statusLabel(view.session.status) : <span className={`td-chip td-chip-${view.session.status}`}>{statusLabel(view.session.status)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className="td-paging" aria-label="List pages">
        <span>{(page - 1) * LIST_PAGE_SIZE + 1} to {Math.min(page * LIST_PAGE_SIZE, sorted.length)} of {sorted.length}</span>
        {page > 1 ? <Link className="button button-quiet" href={calendarHref(state, { page: page - 1 })} scroll={false}>Previous</Link> : null}
        {page < pages ? <Link className="button button-quiet" href={calendarHref(state, { page: page + 1 })} scroll={false}>Next</Link> : null}
      </nav>
    </>
  )
}

interface DeliveryCalendarProps {
  workspace: DeliveryWorkspace
  state: CalendarState
  today: string
  canManage: boolean
  /** The result of the last save. Shown inside the session panel while it is open. */
  message?: string
  error?: string
  failed?: PanelFailure
}

export function DeliveryCalendar({ workspace, state, today, canManage, message, error, failed }: DeliveryCalendarProps) {
  const sessions = [...workspace.sessions].sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const all = buildSessionViews(workspace, sessions)
  const categoryOf = new Map(workspace.courses.map((item) => [item.id, item.category_id]))
  const views = all.filter(({ session, seats }) => (
    (!state.trainer || (session.trainer_id ?? UNASSIGNED_TRAINER) === state.trainer)
    && (!state.venue || session.venue_id === state.venue)
    && (!state.status || session.status === state.status)
    && (!state.category || categoryOf.get(session.course_id) === state.category)
    && (!state.course || session.course_id === state.course)
    && (!state.offering || session.offering_type === state.offering)
    && (!state.mode || session.learning_type === state.mode)
    && (!state.seats || isBookable(session, seats.available))
  )).filter((view) => (!state.kind || view.kind === state.kind) && matchesSearch(view, state.q))

  // A search looks through every date, so it shows as a list whatever view was open.
  const searching = Boolean(state.q)
  const view: CalendarView = searching ? 'list' : state.view
  const selected = state.session ? all.find((item) => item.session.id === state.session) : undefined
  const periodDays = view === 'week' ? weekCalendarDays(state.date) : monthCalendarDays(state.date).filter((day) => isDateInAnchorMonth(day, state.date))
  const inPeriod = views.filter((item) => item.days.some((day) => periodDays.includes(day))).length

  const name = (list: { id: string; name: string }[], id: string) => list.find((item) => item.id === id)?.name ?? id
  const chips: { key: (typeof FILTER_KEYS)[number]; label: string }[] = []
  if (state.q) chips.push({ key: 'q', label: `Search: ${state.q}` })
  if (state.trainer) chips.push({ key: 'trainer', label: `Trainer: ${state.trainer === UNASSIGNED_TRAINER ? 'none yet' : name(workspace.trainers, state.trainer)}` })
  if (state.venue) chips.push({ key: 'venue', label: `Venue: ${name(workspace.venues, state.venue)}` })
  if (state.status) chips.push({ key: 'status', label: `Status: ${statusLabel(state.status)}` })
  if (state.category) chips.push({ key: 'category', label: `Category: ${name(workspace.categories, state.category)}` })
  if (state.course) chips.push({ key: 'course', label: `Course: ${workspace.courses.find((item) => item.id === state.course)?.title ?? state.course}` })
  if (state.offering) chips.push({ key: 'offering', label: offeringLabel(state.offering) })
  if (state.mode) chips.push({ key: 'mode', label: modeLabel(state.mode) })
  if (state.seats) chips.push({ key: 'seats', label: 'Seats available' })
  if (state.kind) chips.push({ key: 'kind', label: kindLabel(state.kind) })
  const cleared: Partial<CalendarState> = { q: '', trainer: '', venue: '', status: '', category: '', course: '', offering: '', mode: '', seats: '', kind: '', page: 1 }
  const moreCount = [state.category, state.course, state.offering, state.mode, state.seats, state.kind].filter(Boolean).length

  return (
    <div className={`td-workbench${selected ? ' td-workbench-open' : ''}`}>
      <div className="td-main">
        <CalendarControls view={state.view} activeFilters={chips.length - (state.q ? 1 : 0)}>
          <form key={FILTER_KEYS.map((key) => state[key]).join('|')} className="td-filters" method="get" action="/training" role="search" aria-label="Find sessions">
            <input type="hidden" name="view" value={state.view} />
            <input type="hidden" name="date" value={state.date} />
            <label className="td-search"><span className="sr-only">Search by course, customer or session number</span><input type="search" name="q" defaultValue={state.q} placeholder="Course, customer or number" /></label>
            <button className="button button-secondary" type="submit">Search</button>
            <label><span className="sr-only">Trainer</span><select name="trainer" defaultValue={state.trainer} data-auto-submit><option value="">All trainers</option><option value={UNASSIGNED_TRAINER}>No trainer yet</option>{workspace.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <label><span className="sr-only">Venue</span><select name="venue" defaultValue={state.venue} data-auto-submit><option value="">All venues</option>{workspace.venues.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <label><span className="sr-only">Status</span><select name="status" defaultValue={state.status} data-auto-submit><option value="">All statuses</option>{SESSION_STATUSES.map((status) => <option value={status} key={status}>{statusLabel(status)}</option>)}</select></label>
            <details className="td-more-filters">
              <summary>More filters{moreCount ? ` (${moreCount})` : ''}</summary>
              <div>
                <label className="field"><span>Training type</span><select name="kind" defaultValue={state.kind} data-auto-submit><option value="">PersCert and Professional</option><option value="perscert">PersCert</option><option value="professional">Professional</option></select></label>
                <label className="field"><span>Category</span><select name="category" defaultValue={state.category} data-auto-submit><option value="">All categories</option>{workspace.categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
                <label className="field"><span>Course</span><select name="course" defaultValue={state.course} data-auto-submit><option value="">All courses</option>{workspace.courses.map((item) => <option value={item.id} key={item.id}>{item.code} · {item.title}</option>)}</select></label>
                <label className="field"><span>Delivery mode</span><select name="mode" defaultValue={state.mode} data-auto-submit><option value="">All modes</option><option value="classroom">Classroom</option><option value="virtual">Online</option><option value="onsite">Onsite</option></select></label>
                <label className="field"><span>Offering</span><select name="offering" defaultValue={state.offering} data-auto-submit><option value="">All offerings</option><option value="public">Public</option><option value="private">Private</option><option value="internal">Internal</option></select></label>
                <label className="field"><span>Seats</span><select name="seats" defaultValue={state.seats} data-auto-submit><option value="">Any</option><option value="open">Seats available</option></select></label>
              </div>
            </details>
          </form>

          {chips.length ? (
            <div className="td-active" aria-label="Active filters">
              {chips.map((chip) => <Link className="td-filter-chip" href={calendarHref(state, { [chip.key]: '', page: 1 })} key={chip.key} aria-label={`Remove filter ${chip.label}`}>{chip.label}<span aria-hidden="true">×</span></Link>)}
              <Link className="td-reset" href={calendarHref(state, cleared)}>Reset filters</Link>
            </div>
          ) : null}

          <div className="td-toolbar">
            {searching ? (
              <p className="td-period" aria-live="polite"><strong>{views.length} result{views.length === 1 ? '' : 's'}</strong><span>All dates</span></p>
            ) : (
              <>
                <div className="td-nav">
                  <Link className="button button-quiet" href={calendarHref(state, { date: moveCalendarAnchor(state.date, view, -1), page: 1 })} aria-label="Previous period">‹</Link>
                  <Link className="button button-quiet" href={calendarHref(state, { date: today, page: 1 })}>Today</Link>
                  <Link className="button button-quiet" href={calendarHref(state, { date: moveCalendarAnchor(state.date, view, 1), page: 1 })} aria-label="Next period">›</Link>
                  <form key={state.date} method="get" action="/training" className="td-jump">
                    <input type="hidden" name="view" value={state.view} />
                    {FILTER_KEYS.map((key) => state[key] ? <input type="hidden" name={key} value={state[key]} key={key} /> : null)}
                    <label><span className="sr-only">Go to date</span><input type="date" name="date" defaultValue={state.date} data-auto-submit required /></label>
                  </form>
                </div>
                <p className="td-period" aria-live="polite"><strong>{calendarPeriodLabel(state.date, view)}</strong><span>{inPeriod} session{inPeriod === 1 ? '' : 's'}</span></p>
              </>
            )}
            <nav className="td-views" aria-label="Calendar view">
              {CALENDAR_VIEWS.map((item) => <Link className={item === view ? 'active' : ''} href={calendarHref(state, { view: item, q: '', page: 1 })} key={item} aria-current={item === view ? 'page' : undefined} data-view={item}>{item}</Link>)}
            </nav>
          </div>
        </CalendarControls>

        {view === 'month' ? <><MonthView views={views} state={state} today={today} /><Agenda views={views} state={state} days={periodDays} /></> : null}
        {view === 'week' ? <><WeekView views={views} state={state} today={today} /><Agenda views={views} state={state} days={periodDays} /></> : null}
        {view === 'list' ? <ListView views={views} state={state} allDates={searching} /> : null}
        {view !== 'list' ? (
          <p className="td-legend" aria-label="Bar colors">
            <span><i className="td-key td-bar-perscert" />PersCert</span>
            <span><i className="td-key td-bar-professional td-bar-virtual" />Professional, online</span>
            <span><i className="td-key td-bar-professional td-bar-classroom" />Professional, classroom</span>
            <span><i className="td-key td-bar-professional td-bar-onsite" />Professional, onsite</span>
            <span><i className="td-key td-key-plain td-bar-private" />Private</span>
            <span><i className="td-key td-key-plain td-bar-internal" />Internal</span>
          </p>
        ) : null}
      </div>

      {selected ? <SessionPanel view={selected} all={all} workspace={workspace} canManage={canManage} closeHref={calendarHref(state, { session: '' })} returnTo={calendarHref(state)} message={message} error={error} failed={failed} /> : null}
      <CalendarAssist sessionId={selected?.session.id ?? ''} closeHref={calendarHref(state, { session: '' })} />
    </div>
  )
}
