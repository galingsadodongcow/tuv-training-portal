import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { addCalendarDays, currentManilaDate, formatCalendarDay, isDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { getWebshopFacts } from '@/features/readiness/queries'
import { AREA_LABELS, classCounts, inWindow, matchesReadiness, READINESS_CLASSES, READINESS_ONLY, READINESS_LABELS, READINESS_WINDOWS, readinessRows, sortReadiness, windowSummary, type ReadinessArea, type ReadinessClass, type ReadinessView } from '@/features/readiness/readiness'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Training readiness' }

const PATH = '/training/readiness'
type Query = Partial<Record<'within' | 'from' | 'to' | 'cls' | 'area' | 'owner' | 'offering' | 'only' | 'q' | 'sort' | 'dir' | 'page', string>>

const CLASS_STYLE: Record<ReadinessClass, string> = {
  blocked: 'status-returned', critical: 'status-returned', at_risk: 'status-draft', attention: 'status-draft', awaiting: 'status-draft', ready: 'status-active', not_applicable: 'status-inactive',
}
const COLUMNS = ['class', 'start', 'session', 'trainer', 'seats'] as const
const ORDERS = [['class.asc', 'Highest priority first'], ['start.asc', 'Earliest session first'], ['start.desc', 'Latest session first'], ['session.asc', 'Course, A to Z']] as const
const OWNERS = ['Operations', 'Marketing', 'Sales'] as const
const OFFERINGS = { public: 'Public', private: 'Private', internal: 'Internal' } as const
const day = (dateKey: string) => formatCalendarDay(dateKey, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

export default async function TrainingReadinessPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewDelivery(profile.role)) redirect('/?refused=1')
  const [delivery, webshop, query] = await Promise.all([getDeliveryWorkspace(), getWebshopFacts(), searchParams])
  const today = currentManilaDate()
  const all = readinessRows(delivery, webshop.facts, today, (await getMarketingSettings()).thresholds, webshop.known)

  const custom = isDateKey(query.from) || isDateKey(query.to)
  const within = READINESS_WINDOWS.includes(Number(query.within) as (typeof READINESS_WINDOWS)[number]) ? Number(query.within) : 30
  const view: ReadinessView = {
    within, from: isDateKey(query.from) ? query.from : undefined, to: isDateKey(query.to) ? query.to : undefined,
    cls: READINESS_CLASSES.includes(query.cls as ReadinessClass) ? query.cls : undefined,
    area: query.area && query.area in AREA_LABELS ? query.area : undefined,
    owner: OWNERS.includes(query.owner as (typeof OWNERS)[number]) ? query.owner : undefined,
    offering: query.offering && query.offering in OFFERINGS ? query.offering : undefined,
    search: query.q?.trim() || undefined,
    only: query.only && query.only in READINESS_ONLY ? query.only : undefined,
  }
  const place: Query = { within: custom || within === 30 ? undefined : String(within), from: view.from, to: view.to, cls: view.cls, area: view.area, owner: view.owner, offering: view.offering, q: view.search, only: view.only, sort: query.sort, dir: query.dir }
  const period = all.filter((row) => inWindow(row, view))
  const counts = classCounts(period)
  const listed = sortReadiness(all.filter((row) => matchesReadiness(row, view)))
  const state = readListState(query, COLUMNS, { sort: 'class', dir: 'asc' })
  const sortProps = { path: PATH, query: { ...place }, state }
  const page = pageRows(sortRows(listed, (row) => state.sort === 'start' ? row.session.starts_at : state.sort === 'session' ? row.title : state.sort === 'trainer' ? row.trainer : state.sort === 'seats' ? row.confirmed : READINESS_CLASSES.indexOf(row.cls), state.dir), state.page)
  const summary = windowSummary(all)
  const periodText = custom ? `${view.from ? day(view.from) : 'today'} to ${view.to ? day(view.to) : 'the last scheduled session'}` : `the next ${within} days, to ${day(addCalendarDays(today, within))}`
  const filtered = Boolean(view.cls || view.area || view.owner || view.offering || view.only || view.search)

  return (
    <AppShell profile={profile} active="training">
      <div className="page-heading">
        <div><h1>Training readiness</h1><p>Every upcoming session with its class and the reasons. Worked out on each visit from the calendar, the rosters, trainer qualifications and the webshop records in the portal. Nothing here changes a session.</p></div>
        <div className="button-row">
          <Link className="button button-secondary" href="/training">Training calendar</Link>
          <a className="button button-secondary" href={`${PATH}/export${listHref('', place)}`}>Download (CSV)</a>
        </div>
      </div>
      {!webshop.known.listings || !webshop.known.prices ? <p role="alert"><strong className="cell-urgent">{!webshop.known.listings ? 'The webshop records did not load or your role does not read them. The webshop check is not evaluated. ' : ''}{!webshop.known.prices ? 'The course prices did not load. The price check is not evaluated.' : ''}</strong></p> : null}
      <section className="workspace-section" aria-labelledby="windows-title">
        <div className="section-heading"><div><h2 id="windows-title">By period</h2><p>Sessions that start within each period, by class. A period includes the shorter ones.</p></div></div>
        <div className="table-wrap"><table className="stack-table">
          <caption className="sr-only">Sessions per readiness class for the next 7, 14, 30, 60 and 90 days.</caption>
          <thead><tr><th scope="col">Period</th><th scope="col" className="numeric">Sessions</th>{READINESS_CLASSES.map((key) => <th key={key} scope="col" className="numeric">{READINESS_LABELS[key]}</th>)}</tr></thead>
          <tbody>{summary.map((item) => (
            <tr key={item.days} aria-current={!custom && within === item.days ? 'true' : undefined}>
              <th scope="row" data-label="Period"><Link href={listHref(PATH, { within: item.days === 30 ? undefined : String(item.days) })} scroll={false}>Next {item.days} days</Link></th>
              <td data-label="Sessions" className="numeric">{item.total}</td>
              {READINESS_CLASSES.map((key) => <td key={key} data-label={READINESS_LABELS[key]} className="numeric">{item.counts[key] ? <Link href={listHref(PATH, { within: item.days === 30 ? undefined : String(item.days), cls: key })} scroll={false}>{item.counts[key]}</Link> : 0}</td>)}
            </tr>
          ))}</tbody>
        </table></div>
      </section>
      <section className="workspace-section" aria-labelledby="sessions-title">
        <div className="section-heading"><div><h2 id="sessions-title">Sessions</h2><p>{period.length} {period.length === 1 ? 'session' : 'sessions'} in {periodText}.</p></div></div>
        <nav className="summary-line" aria-label="Sessions by class">
          {READINESS_CLASSES.map((key) => <Link key={key} href={listHref(PATH, { ...place, cls: view.cls === key ? undefined : key })} scroll={false} aria-current={view.cls === key ? 'true' : undefined}
            className={`summary-item${view.cls === key ? ' summary-item-active' : ''}${counts[key] === 0 ? ' summary-item-empty' : key === 'blocked' || key === 'critical' ? ' summary-item-urgent' : ''}`}><strong>{counts[key]}</strong> {READINESS_LABELS[key]}</Link>)}
        </nav>
        <AutoFilters path={PATH} keep={{ cls: view.cls }} label="Filter sessions">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={view.search ?? ''} placeholder="Session, course, trainer or venue" /></label>
          <label className="field"><span>Period</span><select name="within" defaultValue={custom || within === 30 ? '' : String(within)}>{custom ? <option value="">Custom dates</option> : null}{READINESS_WINDOWS.map((value) => <option key={value} value={value === 30 && !custom ? '' : value}>Next {value} days</option>)}</select></label>
          <label className="field"><span>From <small>optional</small></span><input name="from" type="date" defaultValue={view.from ?? ''} min={today} /></label>
          <label className="field"><span>To <small>optional</small></span><input name="to" type="date" defaultValue={view.to ?? ''} min={today} /></label>
          <label className="field"><span>Reason</span><select name="area" defaultValue={view.area ?? ''}><option value="">All reasons</option>{(Object.keys(AREA_LABELS) as ReadinessArea[]).map((key) => <option key={key} value={key}>{AREA_LABELS[key]}</option>)}</select></label>
          <label className="field"><span>Show</span><select name="only" defaultValue={view.only ?? ''}><option value="">All sessions</option>{Object.entries(READINESS_ONLY).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Who acts</span><select name="owner" defaultValue={view.owner ?? ''}><option value="">Anyone</option>{OWNERS.map((key) => <option key={key} value={key}>{key}</option>)}</select></label>
          <label className="field"><span>Offering</span><select name="offering" defaultValue={view.offering ?? ''}><option value="">All offerings</option>{Object.entries(OFFERINGS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <SortSelect state={state} usual="class.asc" choices={ORDERS} />
          {filtered || custom || within !== 30 ? <Link className="button button-secondary" href={PATH}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>{period.length === 0 ? 'No session starts in this period.' : 'No session matches these filters.'}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Upcoming sessions with their readiness class and reasons. The session number opens the session.</caption>
            <thead><tr><SortHeader {...sortProps} column="session">Session</SortHeader><SortHeader {...sortProps} column="start" kind="due">Start</SortHeader><SortHeader {...sortProps} column="trainer">Trainer and venue</SortHeader><SortHeader {...sortProps} column="seats" kind="number" className="numeric">Seats</SortHeader><SortHeader {...sortProps} column="class" kind="due">Readiness</SortHeader><th scope="col">Reasons</th></tr></thead>
            <tbody>{page.rows.map((row) => (
              <tr key={row.session.id}>
                <td data-label="Session"><Link className="cell-title" href={`/training/sessions/${row.session.id}`}>{row.number}</Link><span className="cell-subtitle">{row.code ? `${row.code} · ` : ''}{row.title} · {OFFERINGS[row.session.offering_type]}</span></td>
                <td data-label="Start">{day(row.dateKey)}<span className="cell-subtitle">{row.days === 0 ? 'Today' : row.days === 1 ? 'Tomorrow' : `In ${row.days} days`}</span></td>
                <td data-label="Trainer and venue">{row.trainer ?? <span className="cell-urgent">No trainer</span>}<span className="cell-subtitle">{row.venue || 'No venue'}</span></td>
                <td data-label="Seats" className="numeric">{row.confirmed} of {row.capacity}<span className="cell-subtitle">minimum {row.minimum}</span></td>
                <td data-label="Readiness"><span className={`status ${CLASS_STYLE[row.cls]}`}>{READINESS_LABELS[row.cls]}</span></td>
                <td data-label="Reasons">{row.reasons.length === 0 ? row.summary : <ul className="plain-list">{row.reasons.map((reason, index) => <li key={index}><strong>{AREA_LABELS[reason.area]}</strong> ({READINESS_LABELS[reason.level]}, {reason.owner}): {reason.text}</li>)}</ul>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Pager path={PATH} query={place} page={page} noun="sessions" />
      </section>
    </AppShell>
  )
}
