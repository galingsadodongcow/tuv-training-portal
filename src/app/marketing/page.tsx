import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { FocusBox } from '@/components/ui/FocusBox'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { Notice } from '@/components/ui/Notice'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { addCalendarDays, currentManilaDate, formatCalendarDay, isDateKey, manilaDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber } from '@/features/delivery/rules'
import { modeLabel } from '@/features/delivery/sessionView'
import { createRequestAction, requestRowAction, saveListingAction, saveProductAction, transitionRequestAction } from '@/features/marketing/actions'
import { MarketingNav } from '@/features/marketing/MarketingNav'
import { CHANGE_COLUMNS, ChangeTable, changeValue } from '@/features/marketing/ChangeTable'
import { hiddenMarketingPages } from '@/features/marketing/access'
import { listingCheck, VERIFIED_STATES } from '@/features/marketing/listingChecks'
import { manilaTime } from '@/features/marketing/MarketingFrame'
import { getCampaigns, getListings, getOpenRequests, hasMarketingOps } from '@/features/marketing/opsQueries'
import type { VerificationState } from '@/features/marketing/reconcile'
import { CHANGE_LABELS, changeCounts, FOCUS, FOCUS_LABELS, FOCUS_ONE, todayItems, type Focus, type TodayRequest } from '@/features/marketing/today'
import { getMarketingChanges, recordMarketingVisit } from '@/features/marketing/todayQueries'
import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import { CAPACITY_LABELS, PROMOTION_QUEUE, URGENCY_LABELS, URGENCY_ORDER, type CapacityStatus, type PromotionUrgency } from '@/features/marketing/priority'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { actionQueueHref, displayRequestNumber, isOpenRequest, MARKETING_KINDS, MARKETING_STATUS_LABELS, WEBSHOP_GAP_LABELS, type WebshopGap } from '@/features/marketing/rules'
import type { MarketingKind, MarketingRequest } from '@/features/marketing/types'
import { daysBetween, dueText, ENROLLMENT_LABELS, marketingRows, marketingTab, matchesEnrollmentView, matchesRequestView, matchesWebshopView, MISSING_FACT_LABELS, planWeeks, REQUEST_VIEWS, type EnrollmentState, type MarketingRow, type MarketingTab, type MissingFact, type RequestView } from '@/features/marketing/workspace'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canManageMarketingAs, canRequestMarketing, canViewCampaigns } from '@/lib/permissions'

export const metadata = { title: 'Marketing' }

const PATH = '/marketing'
const GAPS: WebshopGap[] = ['listing', 'product', 'dates', 'remove']
const FACTS: MissingFact[] = ['url', 'seminar', 'price']
const STATES: EnrollmentState[] = ['below_minimum', 'minimum_reached', 'full', 'waitlist']
const WINDOWS = ['14', '30', '60', '90']
const PLAN_WEEKS = 8
const TODAY_SIZE = 12
const CHANGE_DAYS = ['1', '7', '30']
const URGENCY_CLASS: Record<PromotionUrgency, string> = { go_no_go_review: 'rejected', critical_enrollment: 'rejected', priority_promotion: 'pending', promotion_required: 'pending', configuration: 'draft', scheduled: 'open', minimum_achieved: 'active', started: 'cancelled' }
const CAPACITY_CLASS: Record<CapacityStatus, string> = { configuration: 'draft', available: 'open', nearly_full: 'pending', last_seats: 'pending', fully_booked: 'completed' }
const CAPACITIES: CapacityStatus[] = ['nearly_full', 'last_seats', 'fully_booked', 'available', 'configuration']
const STATE_CLASS: Record<EnrollmentState, string> = { below_minimum: 'pending', minimum_reached: 'active', full: 'open', waitlist: 'waitlisted' }
const TITLES: Record<MarketingTab, [string, string]> = {
  overview: ['Marketing today', 'What needs Marketing now, from the training calendar, the webshop records and the requests.'],
  changes: ['Changes', 'What moved in the training calendar and in the queue.'],
  queue: ['Action queue', 'Requests from Sales and Operations, and session changes to copy to the webshop.'],
  webshop: ['Webshop', 'Every public session against what Marketing recorded for Docebo and PIMCore.'],
  products: ['Products', 'One PIMCore product per course. All its sessions share the product.'],
  enrollment: ['Enrollment', 'Confirmed seats of each upcoming public session against its minimum and its capacity.'],
  plan: ['Plan', 'Public sessions and requests due, week by week.'],
}

type Query = Partial<Record<'tab' | 'q' | 'gap' | 'month' | 'state' | 'view' | 'kind' | 'source' | 'cls' | 'urg' | 'cap' | 'wait' | 'within' | 'from' | 'sort' | 'dir' | 'page' | 'focus' | 'edit' | 'act' | 'new' | 'message' | 'error', string>>

const day = (key: string, year = true) => formatCalendarDay(key, year ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' })
const inDays = (days: number) => days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

export default async function MarketingPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  // One queue: with owners and due dates in the database, every link to the first queue opens the action queue.
  const asked = await searchParams
  if (marketingTab(asked.tab) === 'queue' && await hasMarketingOps()) redirect(actionQueueHref(asked))
  const [delivery, marketing, query, ops] = await Promise.all([getDeliveryWorkspace(), getMarketingWorkspace(), searchParams, hasMarketingOps()])
  const mayManage = canManageMarketingAs(profile)
  const mayRequest = canRequestMarketing(profile.role)
  const today = currentManilaDate()
  const tab = marketingTab(query.tab)
  const rows = marketingRows(delivery, marketing, new Date(), today, (await getMarketingSettings()).thresholds)
  const selling = rows.filter((row) => row.sellable)
  const names = new Map(delivery.profiles.map((item) => [item.id, item.full_name]))
  const sessionNumber = new Map(delivery.sessions.map((item) => [item.id, item.session_number]))
  const open = marketing.requests.filter(isOpenRequest)
  const search = query.q?.trim() ?? ''

  // The address of this view with its filters. Saves return here.
  const place: Query = { tab: tab === 'overview' ? undefined : tab, q: query.q, gap: query.gap, month: query.month, state: query.state, view: query.view, kind: query.kind, source: query.source, cls: query.cls, urg: query.urg, cap: query.cap, wait: query.wait, within: query.within, from: query.from, sort: query.sort, dir: query.dir, page: query.page }
  const here = listHref(PATH, place)
  const to = (key: MarketingTab, changes: Query = {}) => key === 'queue' && ops ? actionQueueHref(changes) : listHref(PATH, { tab: key === 'overview' ? undefined : key, ...changes })
  const hidden = (extra: Query = {}) => <input type="hidden" name="return_to" value={listHref(PATH, { ...place, ...extra })} />
  const formShell = (title: string, form: ReactNode) => <div className="setup-form"><div className="section-heading"><h3>{title}</h3><Link className="button button-quiet button-small" href={here}>Cancel</Link></div>{form}</div>

  const webshopCount = (view: Parameters<typeof matchesWebshopView>[1]) => rows.filter((row) => matchesWebshopView(row, view)).length
  const gapCount = (gap: WebshopGap) => webshopCount({ gap })
  // Counted in sessions, the same unit as the list each figure opens.
  const sessionsMissing = (fact: MissingFact) => webshopCount({ gap: fact })
  const needsWork = webshopCount({ gap: 'any' })
  const productsNotLive = new Set(selling.filter((row) => !row.productLive).map((row) => row.session.course_id)).size
  const belowMinimum = rows.filter((row) => matchesEnrollmentView(row, { state: 'below_minimum' })).length
  const counts: Record<MarketingTab, number | null> = { overview: null, changes: null, queue: open.length, webshop: needsWork, products: productsNotLive, enrollment: belowMinimum, plan: null }

  const urgencyCount = (urgency: PromotionUrgency) => rows.filter((row) => matchesEnrollmentView(row, { urgency })).length
  const capacityCount = (capacity: CapacityStatus) => rows.filter((row) => matchesEnrollmentView(row, { capacity })).length
  const stateBadge = (row: MarketingRow) => <span className={`workflow-status status-${STATE_CLASS[row.enrollment.state]}`}>{ENROLLMENT_LABELS[row.enrollment.state]}</span>
  const sessionLink = (row: MarketingRow) => <Link className="code table-link" href={`/training/sessions/${row.session.id}`}>{displaySessionNumber(row.session.session_number)}</Link>
  const requestOrigin = (request: MarketingRequest) => request.session_id ? `Session change${sessionNumber.has(request.session_id) ? ` · ${displaySessionNumber(sessionNumber.get(request.session_id) as number)}` : ''}` : names.get(request.requested_by) ?? 'A colleague'

  let content: ReactNode = null

  if (tab === 'overview') {
    const [visit, listings, opsRequests, settings] = await Promise.all([
      canViewCampaigns(profile) ? recordMarketingVisit() : Promise.resolve({ ready: false, since: null }),
      ops ? getListings() : Promise.resolve(null), ops ? getOpenRequests() : Promise.resolve(null), getMarketingSettings(),
    ])
    const requests: TodayRequest[] = opsRequests ?? open
    const fields = new Map(listings?.sessions.map((item) => [item.session_id, item]) ?? [])
    const checks = new Map(ops ? rows.map((row) => [row.session.id, listingCheck(row, fields.get(row.session.id), today, settings.soonDays)]) : [])
    const items = todayItems({ rows, requests, checks, today, ops })
    const focus = FOCUS.includes(query.focus as Focus) ? query.focus as Focus : undefined
    const shown = focus ? items.filter((entry) => entry.focus === focus) : items
    const state = readListState(query, ['priority', 'when', 'todo', 'record'] as const, { sort: 'priority', dir: 'asc' })
    const page = pageRows(sortRows(shown, (entry) => state.sort === 'when' ? entry.dateKey : state.sort === 'todo' ? entry.todo : state.sort === 'record' ? entry.record : entry.rank, state.dir), state.page, TODAY_SIZE)
    const list = { focus, sort: query.sort, dir: query.dir, page: query.page }
    const sortProps = { path: PATH, query: list, state }
    // The most urgent line of the open list, in every order of the list.
    const start = page.page === 1 ? shown[0] : undefined
    const changes = visit.since ? await getMarketingChanges(visit.since) : []
    const item = (label: string, value: number, href: string, urgent = false, one = label) => <Link key={label} href={href} className={`summary-item${value === 0 ? ' summary-item-empty' : urgent ? ' summary-item-urgent' : ''}`}><strong>{value}</strong> {value === 1 ? one : label}</Link>
    const requestsTo = (view: string) => ops ? listHref('/marketing/requests', { view }) : to('queue', { view: view === 'today' || view === 'week' ? undefined : view })
    const due = (from: number, until: number) => requests.filter((request) => { const days = daysBetween(today, request.needed_by); return days >= from && days <= until }).length
    const verificationCount = (test: (state: VerificationState) => boolean) => [...checks.values()].filter((check) => check.state !== 'not_applicable' && test(check.state)).length
    content = <>
      <section className="workspace-section" aria-labelledby="first-title">
        <h2 id="first-title" className="sr-only">Do first</h2>
        <FocusBox
          label="Work by kind"
          figures={[{ key: 'all', label: 'in all', value: items.length, href: to('overview', { sort: query.sort, dir: query.dir }), current: !focus }, ...FOCUS.map((key) => { const value = items.filter((entry) => entry.focus === key).length; return { key, label: value === 1 ? FOCUS_ONE[key] : FOCUS_LABELS[key], value, href: to('overview', { focus: key, sort: query.sort, dir: query.dir }), current: focus === key } })]}
          first={start ? { title: 'Start here', what: start.record, context: start.title, why: `${start.todo}. ${start.why}`, action: start.action, href: start.href } : undefined}
        />
        {page.total > 1 ? <AutoFilters path={PATH} keep={{ focus }} label="Order of the work">
          <SortSelect state={state} usual="priority.asc" choices={[['priority.asc', 'Highest priority first'], ['when.asc', 'Earliest date first'], ['when.desc', 'Latest date first']]} />
        </AutoFilters> : null}
        {page.total ? <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Do first"><thead><tr><SortHeader {...sortProps} column="todo">What to do</SortHeader><SortHeader {...sortProps} column="record">Record</SortHeader><th scope="col">Why</th><SortHeader {...sortProps} column="when" kind="due">When</SortHeader><th scope="col">Open</th></tr></thead><tbody>{page.rows.map((entry) => <tr key={entry.key}>
          <td data-label="What to do">{entry.urgent ? <span className="cell-urgent">{entry.todo}</span> : <strong>{entry.todo}</strong>}</td>
          <td data-label="Record"><span className="code">{entry.record}</span><span className="cell-title">{entry.title}</span></td>
          <td data-label="Why">{entry.why}</td>
          <td data-label="When">{entry.when}<span className="cell-subtitle">{day(entry.dateKey)}</span></td>
          <td data-label="Open"><Link className="table-link" href={entry.href} aria-label={`${entry.action} ${entry.record}`}>{entry.action}</Link></td>
        </tr>)}</tbody></table></div> : <EmptyState>{focus ? 'Nothing of this kind needs Marketing now.' : 'Nothing needs Marketing now.'}</EmptyState>}
        <Pager path={PATH} query={list} page={page} noun="lines" />
      </section>

      {canViewCampaigns(profile) ? <section className="workspace-section" aria-labelledby="since-title">
        <div className="section-heading"><div><h2 id="since-title">Changes since your last visit</h2><p>{visit.since ? `Since ${manilaTime(visit.since)}, Philippine time.` : visit.ready ? 'This is your first visit on record. Your next visit shows what changed in between.' : 'This list needs a database update that is waiting.'}</p></div>{visit.ready ? <Link className="table-link" href={to('changes')}>All changes</Link> : null}</div>
        {visit.since ? changes.length ? <><nav className="summary-line" aria-label="Changes by kind">{changeCounts(changes).map(({ key, count }) => item(CHANGE_LABELS[key].toLowerCase(), count, to('changes', { kind: key }), key === 'cancelled' || key === 'moved'))}</nav>
          <ChangeTable changes={changes.slice(0, 5)} />{changes.length > 5 ? <p className="muted"><Link className="table-link" href={to('changes')}>All {changes.length} changes</Link></p> : null}</> : <EmptyState>Nothing changed.</EmptyState> : null}
      </section> : null}

      <section className="workspace-section" aria-labelledby="counts-title">
        <div className="section-heading"><div><h2 id="counts-title">Open work in numbers</h2><p>{plural(selling.length, 'public session', 'public sessions')} on sale. Each figure opens its list. Status is what Marketing recorded here. The portal does not read Docebo or PIMCore.</p></div></div>
        <div className="count-rows">
          <nav className="summary-line" aria-label="Open requests"><span className="count-label">Requests</span>
            {item('overdue', due(-100000, -1), requestsTo('overdue'), true)}
            {item('due today', due(0, 0), requestsTo('today'), true)}
            {item('due within 7 days', due(0, 7), requestsTo('week'))}
            {ops ? item('without an owner', requests.filter((request) => !request.assigned_to).length, requestsTo('unassigned')) : null}
          </nav>
          <nav className="summary-line" aria-label="Promotion urgency"><span className="count-label">Promotion</span>
            {PROMOTION_QUEUE.map((key) => item(URGENCY_LABELS[key].toLowerCase(), urgencyCount(key), to('enrollment', { urg: key }), key === 'go_no_go_review' || key === 'critical_enrollment'))}
            {item('with a minimum or capacity to fix', urgencyCount('configuration'), to('enrollment', { urg: 'configuration' }))}
          </nav>
          <nav className="summary-line" aria-label="Capacity"><span className="count-label">Seats</span>
            {item('nearly full', capacityCount('nearly_full'), to('enrollment', { cap: 'nearly_full' }))}
            {item('on last seats', capacityCount('last_seats'), to('enrollment', { cap: 'last_seats' }))}
            {item('fully booked', capacityCount('fully_booked'), to('enrollment', { cap: 'fully_booked' }))}
            {item('with a waitlist', rows.filter((row) => matchesEnrollmentView(row, { waitlist: true })).length, to('enrollment', { wait: '1' }))}
          </nav>
          <nav className="summary-line" aria-label="Webshop work"><span className="count-label">Webshop</span>
            {item('sessions to take off', gapCount('remove'), to('webshop', { gap: 'remove' }), true, 'session to take off')}
            {item('date changes to copy', gapCount('dates'), to('webshop', { gap: 'dates' }), true, 'date change to copy')}
            {item('sessions to list on Docebo', gapCount('listing'), to('webshop', { gap: 'listing' }), false, 'session to list on Docebo')}
            {item('courses without a live PIMCore product', productsNotLive, to('products', { state: 'notlive' }), false, 'course without a live PIMCore product')}
          </nav>
          {ops ? <nav className="summary-line" aria-label="Verification"><span className="count-label">Verification</span>
            {item('with an open difference', verificationCount((state) => state === 'publication_discrepancy'), '/marketing/verification?state=publication_discrepancy', true)}
            {item('to check again', verificationCount((state) => state === 'verification_overdue'), '/marketing/verification?state=verification_overdue')}
            {item('without a verified Docebo listing', verificationCount((state) => !VERIFIED_STATES.includes(state)), '/marketing/verification?state=unverified')}
          </nav> : null}
          <nav className="summary-line" aria-label="Missing information"><span className="count-label">Missing facts</span>
            {item('sessions whose course has no webshop page', sessionsMissing('url'), to('webshop', { gap: 'url' }), false, 'session whose course has no webshop page')}
            {item('sessions without a final seminar number', sessionsMissing('seminar'), to('webshop', { gap: 'seminar' }), false, 'session without a final seminar number')}
            {item('sessions without a standard price', sessionsMissing('price'), to('webshop', { gap: 'price' }), false, 'session without a standard price')}
          </nav>
        </div>
      </section>
    </>
  }

  if (tab === 'changes') {
    const days = CHANGE_DAYS.includes(query.within ?? '') ? query.within as string : '7'
    const kind = query.kind && query.kind in CHANGE_LABELS ? query.kind : ''
    const visit = canViewCampaigns(profile) ? await recordMarketingVisit() : { ready: false, since: null }
    const sinceVisit = !query.within && visit.since !== null
    const start = sinceVisit ? visit.since as string : new Date(new Date().getTime() - Number(days) * 86_400_000).toISOString()
    const changes = visit.ready ? await getMarketingChanges(start) : []
    const state = readListState(query, CHANGE_COLUMNS, { sort: 'when', dir: 'desc' })
    const order = { sort: query.sort, dir: query.dir }
    const page = pageRows(sortRows(kind ? changes.filter((entry) => entry.change === kind) : changes, (entry) => changeValue(entry, state.sort), state.dir), state.page)
    const list = { ...place, within: query.within }
    const period = (label: string, within: string | undefined, active: boolean) => <Link key={label} className={active ? 'active' : ''} aria-current={active ? 'true' : undefined} href={to('changes', { within, kind: kind || undefined, ...order })} scroll={false}>{label}</Link>
    content = <section className="workspace-section" aria-labelledby="changes-title">
      <div className="section-heading"><div><h2 id="changes-title">Since {manilaTime(start)}</h2><p>Changes of public sessions and new requests. One line per session and kind of change.</p></div>
        <nav className="month-tabs" aria-label="Period">{visit.since ? period('Last visit', undefined, sinceVisit) : null}{CHANGE_DAYS.map((value) => period(value === '1' ? '1 day' : `${value} days`, value, !sinceVisit && days === value))}</nav></div>
      {!canViewCampaigns(profile) ? <p className="muted">Marketing, management and audit read this list.</p> : !visit.ready ? <p className="muted">This list needs a database update that is waiting.</p> : <>
        <nav className="summary-line" aria-label="Changes by kind"><Link href={to('changes', { within: query.within, ...order })} className={`summary-item${kind ? '' : ' summary-item-active'}`} aria-current={kind ? undefined : 'true'} scroll={false}><strong>{changes.length}</strong> in all</Link>
          {changeCounts(changes).map(({ key, count }) => <Link key={key} href={to('changes', { within: query.within, kind: key, ...order })} className={`summary-item${kind === key ? ' summary-item-active' : ''}`} aria-current={kind === key ? 'true' : undefined} scroll={false}><strong>{count}</strong> {CHANGE_LABELS[key].toLowerCase()}</Link>)}</nav>
        {page.total > 1 ? <AutoFilters path={PATH} keep={{ tab: 'changes', within: query.within, kind: kind || undefined }} label="Order of the changes">
          <SortSelect state={state} usual="when.desc" choices={[['when.desc', 'Newest first'], ['when.asc', 'Oldest first'], ['record.asc', 'Session or request number']]} />
        </AutoFilters> : null}
        {page.total ? <ChangeTable changes={page.rows} headings={{ path: PATH, query: list, state }} /> : <EmptyState>Nothing changed in this period.</EmptyState>}
        <Pager path={PATH} query={list} page={page} noun="changes" /></>}
    </section>
  }

  if (tab === 'queue') {
    const view: RequestView = REQUEST_VIEWS.includes(query.view as RequestView) ? query.view as RequestView : 'open'
    const kind = query.kind && query.kind in MARKETING_KINDS ? query.kind as MarketingKind : ''
    const source = query.source === 'session' || query.source === 'person' ? query.source : ''
    const columns = ['needed', 'request', 'status', 'updated'] as const
    const state = readListState(query, columns, { sort: 'needed', dir: 'asc' })
    const needle = search.toLowerCase()
    const matching = marketing.requests.filter((request) => matchesRequestView(request, view, today) && (!kind || request.kind === kind)
      && (!source || (source === 'session') === Boolean(request.session_id))
      && (!needle || [displayRequestNumber(request.request_number), request.title, request.details, request.response_note, names.get(request.requested_by)].some((value) => value?.toLowerCase().includes(needle))))
    const page = pageRows(sortRows(matching, (request) => state.sort === 'request' ? request.request_number : state.sort === 'status' ? MARKETING_STATUS_LABELS[request.status] : state.sort === 'updated' ? request.updated_at : request.needed_by, state.dir), state.page)
    const acting = mayManage ? marketing.requests.find((request) => request.id === query.act && isOpenRequest(request)) : undefined
    const creating = mayRequest && query.new === '1'
    const filtered = Boolean(search || query.view || kind || source)
    const sortProps = { path: PATH, query: place, state }
    content = <section className="workspace-section" aria-labelledby="queue-title">
      <div className="section-heading"><div><h2 id="queue-title">{mayManage || !mayRequest ? 'Requests' : 'Requests you sent'}</h2><p>Each line says what is asked, who asked, and when it is due.</p></div></div>
      {creating ? formShell('Ask Marketing for support', <ActionForm name="marketing-new" action={createRequestAction} className="workflow-form" aria-label="New request">{hidden({ new: '1' })}<div className="field-grid field-grid-three">
        <label className="field"><span>What do you need?</span><input name="title" minLength={5} maxLength={160} required /></label>
        <label className="field"><span>Type</span><select name="kind" required defaultValue=""><option value="" disabled>Choose type</option>{Object.entries(MARKETING_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="field"><span>Needed by</span><input name="needed_by" type="date" min={today} required /></label>
        <label className="field field-wide"><span>Details <small>optional</small></span><textarea name="details" rows={3} maxLength={2000} /></label>
      </div><SubmitButton>Send request</SubmitButton></ActionForm>) : null}
      {acting ? formShell(`Close ${displayRequestNumber(acting.request_number)}: ${acting.title}`, <ActionForm name="marketing-close" action={transitionRequestAction} className="workflow-form" aria-label="Finish or decline request">{hidden({ act: acting.id })}
        <input type="hidden" name="request_id" value={acting.id} /><input type="hidden" name="version" value={acting.version} />
        {acting.details ? <p className="muted">{acting.details}</p> : null}
        <label className="field field-wide"><span>Note <small>what was done, or why not. Needed to decline.</small></span><textarea name="note" rows={2} maxLength={1000} /></label>
        <div className="row-actions"><SubmitButton name="status" value="done">Mark as done</SubmitButton><SubmitButton className="button-secondary" name="status" value="declined">Decline</SubmitButton></div>
      </ActionForm>) : null}
      <AutoFilters path={PATH} keep={{ tab: 'queue' }} label="Find requests">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, title, details, person" /></label>
        <label className="field"><span>Status</span><select name="view" defaultValue={query.view ?? ''}><option value="">Open</option><option value="overdue">Overdue</option><option value="new">New</option><option value="in_progress">In progress</option><option value="done">Done</option><option value="declined">Declined</option><option value="cancelled">Cancelled</option><option value="all">All</option></select></label>
        <label className="field"><span>Type</span><select name="kind" defaultValue={kind}><option value="">All types</option>{Object.entries(MARKETING_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="field"><span>From</span><select name="source" defaultValue={source}><option value="">Anyone</option><option value="session">Session changes</option><option value="person">Colleagues</option></select></label>
        <SortSelect state={state} usual="needed.asc" choices={[['needed.asc', 'Most urgent first'], ['request.desc', 'Newest first'], ['request.asc', 'Oldest first']]} />
        {filtered ? <Link className="button button-secondary" href={to('queue')}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{marketing.requests.length === 0 ? 'No requests yet.' : 'No request matches this view.'}</EmptyState> : (
        <ActionForm name="marketing-queue" action={requestRowAction} aria-label="Request steps">{hidden()}
          <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr>
            <SortHeader {...sortProps} column="request" kind="date">Request</SortHeader><th scope="col">What</th><th scope="col">From</th>
            <SortHeader {...sortProps} column="needed" kind="due">Due</SortHeader><SortHeader {...sortProps} column="updated" kind="date">Updated</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader><th scope="col">Next step</th>
          </tr></thead><tbody>{page.rows.map((request) => { const due = dueText(request, today); const number = displayRequestNumber(request.request_number); return <tr key={request.id}>
            <td data-label="Request"><span className="code">{number}</span></td>
            <td data-label="What"><span className="cell-title">{request.title}</span><span className="cell-subtitle">{MARKETING_KINDS[request.kind]}{request.details ? ` · ${request.details}` : ''}</span>{request.session_id ? <span className="cell-subtitle"><Link className="table-link" href={`/training/sessions/${request.session_id}`}>Open the session</Link> · <Link className="table-link" href={to('webshop', { edit: request.session_id })}>Record the webshop change</Link></span> : null}{request.response_note ? <span className="cell-subtitle"><strong>Marketing:</strong> {request.response_note}</span> : null}</td>
            <td data-label="From">{requestOrigin(request)}</td>
            <td data-label="Due">{due.urgent ? <strong>{due.text}</strong> : due.text}{isOpenRequest(request) ? <span className="cell-subtitle">{day(request.needed_by)}</span> : null}</td>
            <td data-label="Updated">{day(manilaDateKey(request.updated_at), false)}</td>
            <td data-label="Status"><span className={`workflow-status status-${request.status === 'done' ? 'completed' : request.status === 'declined' ? 'rejected' : request.status === 'new' ? 'pending' : request.status}`}>{MARKETING_STATUS_LABELS[request.status]}</span></td>
            <td data-label="Next step"><span className="row-actions">
              {mayManage && request.status === 'new' ? <SubmitButton className="button-secondary button-small" name="step" value={`in_progress|${request.id}|${request.version}`} aria-label={`Start ${number}`}>Start</SubmitButton> : null}
              {mayManage && isOpenRequest(request) ? <Link className="table-link" href={listHref(PATH, place, { act: request.id })} aria-label={`Finish or decline ${number}`}>Finish or decline</Link> : null}
              {request.status === 'new' && request.requested_by === profile.id && !request.session_id ? <SubmitButton className="button-quiet button-small" name="step" value={`cancelled|${request.id}|${request.version}`} aria-label={`Cancel ${number}`}>Cancel</SubmitButton> : null}
              {!isOpenRequest(request) || (!mayManage && request.requested_by !== profile.id) ? <span className="muted">—</span> : null}
            </span></td>
          </tr> })}</tbody></table></div>
        </ActionForm>
      )}
      <Pager path={PATH} query={place} page={page} noun="requests" />
    </section>
  }

  if (tab === 'webshop') {
    const gap = query.gap ?? ''
    const months = [...new Set(rows.map((row) => row.dateKey.slice(0, 7)))]
    const month = months.includes(query.month ?? '') ? query.month as string : ''
    const columns = ['starts', 'session', 'course', 'needs'] as const
    const state = readListState(query, columns, { sort: 'starts', dir: 'asc' })
    const within = WINDOWS.includes(query.within ?? '') ? Number(query.within) : 0
    const scope = { search, month, within }
    const matching = rows.filter((row) => matchesWebshopView(row, { ...scope, gap }))
    const page = pageRows(sortRows(matching, (row) => state.sort === 'session' ? row.session.session_number : state.sort === 'course' ? row.title : state.sort === 'needs' ? row.gaps.length + row.missing.length : row.session.starts_at, state.dir), state.page)
    const editing = mayManage ? rows.find((row) => row.session.id === query.edit) : undefined
    const sortProps = { path: PATH, query: place, state }
    const summary = [
      { label: webshopCount(scope) === 1 ? 'session' : 'sessions', value: webshopCount(scope), gap: undefined as string | undefined },
      { label: 'recorded live', value: webshopCount({ ...scope, gap: 'ready' }), gap: 'ready' },
      { label: 'need work', value: webshopCount({ ...scope, gap: 'any' }), gap: 'any' },
      ...GAPS.map((key) => ({ label: WEBSHOP_GAP_LABELS[key].charAt(0).toLowerCase() + WEBSHOP_GAP_LABELS[key].slice(1), value: webshopCount({ ...scope, gap: key }), gap: key as string })),
    ]
    content = <section className="workspace-section" aria-labelledby="webshop-title">
      <div className="section-heading"><div><h2 id="webshop-title">Public sessions</h2><p>Marketing records each listing by hand after the change is made in Docebo. The portal does not check the webshop.</p></div></div>
      {editing ? formShell(`Docebo listing for ${displaySessionNumber(editing.session.session_number)}`, <ActionForm name="marketing-listing" action={saveListingAction} className="workflow-form" aria-label="Record Docebo listing">{hidden({ edit: editing.session.id })}
        <input type="hidden" name="session_id" value={editing.session.id} />
        <p className="muted">{editing.title} · {day(editing.dateKey)} · {modeLabel(editing.session.learning_type)} · {editing.venue}{editing.webshopUrl ? <> · <a className="table-link" href={editing.webshopUrl} target="_blank" rel="noreferrer">Webshop page</a></> : null}</p>
        {editing.changeRequest ? editing.gaps.some((gap) => gap !== 'product') || !editing.listingLive ? <p className="muted"><strong>Changed on the calendar:</strong> {editing.changeRequest.details}</p>
          : <p className="muted">This listing agrees with the calendar. {ops ? <Link className="table-link" href={`/marketing/requests/${editing.changeRequest.id}`}>Complete {displayRequestNumber(editing.changeRequest.request_number)}</Link> : `Complete ${displayRequestNumber(editing.changeRequest.request_number)}`} to close the work.</p> : null}
        <div className="field-grid field-grid-three"><label className="field"><span>Docebo session ID</span><input name="docebo_id" maxLength={80} defaultValue={editing.doceboId ?? ''} /></label></div>
        <div className="row-actions">
          {editing.gaps.includes('remove') ? <SubmitButton name="is_live" value="false">Mark removed</SubmitButton>
            : <SubmitButton name="is_live" value="true">{editing.gaps.includes('dates') ? 'Dates updated' : editing.listingLive ? 'Save ID' : 'Mark live'}</SubmitButton>}
          {editing.listingLive && !editing.gaps.includes('remove') ? <SubmitButton className="button-secondary" name="is_live" value="false">Mark not live</SubmitButton> : null}
        </div>
      </ActionForm>) : null}
      <nav className="summary-line" aria-label="Webshop counts">{summary.map((item) => { const active = gap === (item.gap ?? ''); return <Link key={item.label} href={listHref(PATH, { tab: 'webshop', q: query.q, month: query.month, within: query.within, gap: item.gap, sort: query.sort, dir: query.dir })} className={`summary-item${active ? ' summary-item-active' : ''}${item.value === 0 ? ' summary-item-empty' : ''}`} aria-current={active ? 'true' : undefined} scroll={false}><strong>{item.value}</strong> {item.label}</Link> })}</nav>
      <AutoFilters path={PATH} keep={{ tab: 'webshop' }} label="Find public sessions">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Session, course, seminar number, Docebo ID" /></label>
        <label className="field"><span>Needs</span><select name="gap" defaultValue={gap}><option value="">Everything</option><option value="any">Any webshop work</option>{GAPS.map((key) => <option key={key} value={key}>{WEBSHOP_GAP_LABELS[key]}</option>)}<option value="ready">Nothing, recorded live</option>{FACTS.map((key) => <option key={key} value={key}>{MISSING_FACT_LABELS[key]}</option>)}</select></label>
        <label className="field"><span>Month</span><select name="month" defaultValue={month}><option value="">All months</option>{months.map((key) => <option key={key} value={key}>{formatCalendarDay(`${key}-01`, { month: 'long', year: 'numeric' })}</option>)}</select></label>
        <label className="field"><span>Starts within</span><select name="within" defaultValue={within ? String(within) : ''}><option value="">Any time</option>{WINDOWS.map((value) => <option key={value} value={value}>{value} days</option>)}</select></label>
        <SortSelect state={state} usual="starts.asc" choices={[['starts.asc', 'Earliest start first'], ['starts.desc', 'Latest start first'], ['needs.desc', 'Most open work first'], ['course.asc', 'Course, A to Z']]} />
        {search || gap || month || within ? <Link className="button button-secondary" href={to('webshop')}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{rows.length === 0 ? 'No upcoming public session is published.' : 'No session matches this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr>
          <SortHeader {...sortProps} column="session">Session</SortHeader><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="starts" kind="due">Starts</SortHeader>
          <th scope="col">Type and venue</th><th scope="col">PIMCore product</th><th scope="col">Docebo listing</th><SortHeader {...sortProps} column="needs" kind="number">Needs</SortHeader>{mayManage ? <th scope="col">Record</th> : null}
        </tr></thead><tbody>{page.rows.map((row) => <tr key={row.session.id}>
          <td data-label="Session">{sessionLink(row)}</td>
          <td data-label="Course"><span className="cell-title">{row.title}</span><span className="cell-subtitle">{row.seminar ? `Seminar ${row.seminar}` : `${row.code} · not final`}{row.webshopUrl ? <> · <a className="table-link" href={row.webshopUrl} target="_blank" rel="noreferrer">Webshop page<span className="sr-only"> for {row.title}, opens in a new tab</span></a></> : null}</span></td>
          <td data-label="Starts">{day(row.dateKey)}<span className="cell-subtitle">{row.days >= 0 ? inDays(row.days) : 'Started'}</span></td>
          <td data-label="Type and venue">{modeLabel(row.session.learning_type)}<span className="cell-subtitle">{row.venue}</span></td>
          <td data-label="PIMCore product">{row.productLive ? <span className="workflow-status status-active">Live</span> : <span className="workflow-status status-pending">Not live</span>}{row.pimcoreId ? <span className="cell-subtitle">{row.pimcoreId}</span> : null}</td>
          <td data-label="Docebo listing">{row.listingLive ? <span className="workflow-status status-active">Live</span> : <span className="workflow-status status-pending">Not live</span>}{row.doceboId ? <span className="cell-subtitle">{row.doceboId}</span> : null}</td>
          <td data-label="Needs">{row.gaps.length + row.missing.length === 0 ? <span className="muted">Nothing</span> : <>{row.gaps.map((key) => <span className="cell-subtitle" key={key}><strong>{WEBSHOP_GAP_LABELS[key]}</strong></span>)}{row.missing.map((key) => <span className="cell-subtitle" key={key}>{MISSING_FACT_LABELS[key]}</span>)}</>}</td>
          {mayManage ? <td data-label="Record"><Link className="table-link" href={listHref(PATH, place, { edit: row.session.id })} aria-label={`${row.gaps.includes('remove') ? 'Mark removed' : row.gaps.includes('dates') ? 'Dates updated' : row.listingLive ? 'Change' : 'Mark live'}: Docebo listing for ${displaySessionNumber(row.session.session_number)}`} scroll={false}>{row.gaps.includes('remove') ? 'Mark removed' : row.gaps.includes('dates') ? 'Dates updated' : row.listingLive ? 'Change' : 'Mark live'}</Link></td> : null}
        </tr>)}</tbody></table></div>
      )}
      <Pager path={PATH} query={place} page={page} noun="sessions" />
    </section>
  }

  if (tab === 'products') {
    const wanted = query.state === 'live' || query.state === 'notlive' ? query.state : ''
    const products = new Map(marketing.courses.map((item) => [item.course_id, item]))
    const perCourse = new Map<string, MarketingRow[]>()
    for (const row of selling) perCourse.set(row.session.course_id, [...(perCourse.get(row.session.course_id) ?? []), row])
    const list = [...perCourse.values()].map((items) => ({ id: items[0].session.course_id, code: items[0].code, title: items[0].title, seminar: items[0].seminar, url: items[0].webshopUrl, sessions: items.length, next: items[0].dateKey, product: products.get(items[0].session.course_id) }))
    const needle = search.toLowerCase()
    const columns = ['course', 'sessions', 'next', 'status'] as const
    const state = readListState(query, columns, { sort: 'course', dir: 'asc' })
    const matching = list.filter((item) => (!wanted || (wanted === 'live') === Boolean(item.product?.is_live)) && (!needle || [item.code, item.title, item.product?.pimcore_id].some((value) => value?.toLowerCase().includes(needle))))
    const page = pageRows(sortRows(matching, (item) => state.sort === 'sessions' ? item.sessions : state.sort === 'next' ? item.next : state.sort === 'status' ? (item.product?.is_live ? 'Live' : 'Not live') : item.title, state.dir), state.page)
    const editing = mayManage ? list.find((item) => item.id === query.edit) : undefined
    const sortProps = { path: PATH, query: place, state }
    content = <section className="workspace-section" aria-labelledby="products-title">
      <div className="section-heading"><div><h2 id="products-title">Courses on sale</h2><p>{plural(list.length, 'course has', 'courses have')} a public session on sale. {productsNotLive} without a live product.</p></div></div>
      {editing ? formShell(`PIMCore product for ${editing.code}`, <ActionForm name="marketing-product" action={saveProductAction} className="workflow-form" aria-label="Record PIMCore product">{hidden({ edit: editing.id })}
        <input type="hidden" name="course_id" value={editing.id} />
        <p className="muted">{editing.title} · {plural(editing.sessions, 'session', 'sessions')} on sale</p>
        <div className="field-grid field-grid-three"><label className="field"><span>PIMCore product ID</span><input name="pimcore_id" maxLength={80} defaultValue={editing.product?.pimcore_id ?? ''} /></label></div>
        <div className="row-actions"><SubmitButton name="is_live" value="true">{editing.product?.is_live ? 'Save ID' : 'Mark live'}</SubmitButton>{editing.product?.is_live ? <SubmitButton className="button-secondary" name="is_live" value="false">Mark not live</SubmitButton> : null}</div>
      </ActionForm>) : null}
      <AutoFilters path={PATH} keep={{ tab: 'products' }} label="Find products">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Course, seminar number, PIMCore ID" /></label>
        <label className="field"><span>Status</span><select name="state" defaultValue={wanted}><option value="">All</option><option value="notlive">Not live</option><option value="live">Live</option></select></label>
        <SortSelect state={state} usual="course.asc" choices={[['course.asc', 'Course, A to Z'], ['next.asc', 'Earliest start first'], ['next.desc', 'Latest start first'], ['sessions.desc', 'Most sessions first']]} />
        {search || wanted ? <Link className="button button-secondary" href={to('products')}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{list.length === 0 ? 'No course has a public session on sale.' : 'No course matches this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr>
          <SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="sessions" kind="number">Sessions on sale</SortHeader><SortHeader {...sortProps} column="next" kind="due">Next start</SortHeader><th scope="col">Webshop page</th><th scope="col">PIMCore ID</th><SortHeader {...sortProps} column="status">Status</SortHeader>{mayManage ? <th scope="col">Record</th> : null}
        </tr></thead><tbody>{page.rows.map((item) => <tr key={item.id}>
          <td data-label="Course"><span className="cell-title">{item.title}</span><span className="cell-subtitle">{item.seminar ? `Seminar ${item.seminar}` : `${item.code} · not final`}</span></td>
          <td data-label="Sessions on sale"><Link className="table-link" href={to('webshop', { q: item.code })}>{item.sessions}</Link></td>
          <td data-label="Next start">{day(item.next)}</td>
          <td data-label="Webshop page">{item.url ? <a className="table-link" href={item.url} target="_blank" rel="noreferrer">Open<span className="sr-only"> the webshop page of {item.title} in a new tab</span></a> : <span className="muted">Not on record</span>}</td>
          <td data-label="PIMCore ID">{item.product?.pimcore_id ? <span className="code">{item.product.pimcore_id}</span> : <span className="muted">Not recorded</span>}</td>
          <td data-label="Status"><span className={`workflow-status status-${item.product?.is_live ? 'active' : 'pending'}`}>{item.product?.is_live ? 'Live' : 'Not live'}</span></td>
          {mayManage ? <td data-label="Record"><Link className="table-link" href={listHref(PATH, place, { edit: item.id })} aria-label={`${item.product?.is_live ? 'Change' : 'Mark live'}: PIMCore product for ${item.code}`} scroll={false}>{item.product?.is_live ? 'Change' : 'Mark live'}</Link></td> : null}
        </tr>)}</tbody></table></div>
      )}
      <Pager path={PATH} query={place} page={page} noun="courses" />
    </section>
  }

  if (tab === 'enrollment') {
    const cls = STATES.includes(query.cls as EnrollmentState) ? query.cls as EnrollmentState : ''
    const within = WINDOWS.includes(query.within ?? '') ? Number(query.within) : 0
    const urg = URGENCY_ORDER.includes(query.urg as PromotionUrgency) ? query.urg as PromotionUrgency : ''
    const cap = CAPACITIES.includes(query.cap as CapacityStatus) ? query.cap as CapacityStatus : ''
    const wait = query.wait === '1'
    const columns = ['starts', 'session', 'course', 'minimum', 'confirmed', 'left', 'filled', 'needed', 'priority'] as const
    const state = readListState(query, columns, { sort: 'starts', dir: 'asc' })
    const inWindow = rows.filter((row) => matchesEnrollmentView(row, { search, within }))
    const matching = inWindow.filter((row) => matchesEnrollmentView(row, { search, within, state: cls, urgency: urg, capacity: cap, waitlist: wait }))
    const page = pageRows(sortRows(matching, (row) => state.sort === 'session' ? row.session.session_number : state.sort === 'course' ? row.title : state.sort === 'minimum' ? row.enrollment.minimum : state.sort === 'confirmed' ? row.enrollment.confirmed
      : state.sort === 'left' ? row.enrollment.available : state.sort === 'filled' ? row.enrollment.percent 
      // The order of urgency of the Marketing settings. Sessions of the same urgency stay in the order of their start.
      : state.sort === 'priority' ? URGENCY_ORDER.indexOf(row.promotion.urgency) : state.sort === 'needed' ? row.enrollment.needed : row.session.starts_at, state.dir), state.page)
    const sortProps = { path: PATH, query: place, state }
    content = <section className="workspace-section" aria-labelledby="enrollment-title">
      <div className="section-heading"><div><h2 id="enrollment-title">Upcoming public sessions</h2><p>Promotion urgency comes from the days to the start while confirmed seats are below the session’s minimum. Capacity comes from confirmed seats against the seats of the session. The two are separate, and each row gives its reason.</p></div></div>
      <nav className="summary-line" aria-label="Enrollment counts">
        <Link href={listHref(PATH, { tab: 'enrollment', q: query.q, within: query.within, sort: query.sort, dir: query.dir })} className={`summary-item${cls ? '' : ' summary-item-active'}`} aria-current={cls ? undefined : 'true'} scroll={false}><strong>{inWindow.length}</strong> {inWindow.length === 1 ? 'session' : 'sessions'}</Link>
        {STATES.map((key) => { const value = inWindow.filter((row) => row.enrollment.state === key).length; return <Link key={key} href={listHref(PATH, { tab: 'enrollment', q: query.q, within: query.within, sort: query.sort, dir: query.dir, cls: key })} className={`summary-item${cls === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : ''}`} aria-current={cls === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {ENROLLMENT_LABELS[key].toLowerCase()}</Link> })}
      </nav>
      <nav className="summary-line" aria-label="Promotion urgency">
        {URGENCY_ORDER.filter((key) => key !== 'started').map((key) => { const value = inWindow.filter((row) => row.promotion.urgency === key).length; return <Link key={key} href={listHref(PATH, { tab: 'enrollment', q: query.q, within: query.within, sort: query.sort, dir: query.dir, urg: key })} className={`summary-item${urg === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : ''}`} aria-current={urg === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {URGENCY_LABELS[key].toLowerCase()}</Link> })}
      </nav>
      <AutoFilters path={PATH} keep={{ tab: 'enrollment' }} label="Find sessions by enrollment">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Session, course, venue" /></label>
        <label className="field"><span>Enrollment</span><select name="cls" defaultValue={cls}><option value="">All</option>{STATES.map((key) => <option key={key} value={key}>{ENROLLMENT_LABELS[key]}</option>)}</select></label>
        <label className="field"><span>Promotion</span><select name="urg" defaultValue={urg}><option value="">All</option>{URGENCY_ORDER.map((key) => <option key={key} value={key}>{URGENCY_LABELS[key]}</option>)}</select></label>
        <label className="field"><span>Capacity</span><select name="cap" defaultValue={cap}><option value="">All</option>{CAPACITIES.map((key) => <option key={key} value={key}>{CAPACITY_LABELS[key]}</option>)}</select></label>
        <label className="field"><span>Waitlist</span><select name="wait" defaultValue={wait ? '1' : ''}><option value="">All</option><option value="1">Waitlist present</option></select></label>
        <label className="field"><span>Starts within</span><select name="within" defaultValue={within ? String(within) : ''}><option value="">Any time</option>{WINDOWS.map((value) => <option key={value} value={value}>{value} days</option>)}</select></label>
        <SortSelect state={state} usual="starts.asc" choices={[['starts.asc', 'Earliest start first'], ['starts.desc', 'Latest start first'], ['priority.asc', 'Highest priority first'], ['needed.desc', 'Most seats needed first']]} />
        {search || cls || within || urg || cap || wait ? <Link className="button button-secondary" href={to('enrollment')}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{selling.length === 0 ? 'No upcoming public session is published.' : 'No session matches this view.'}</EmptyState> : (
        <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr>
          <SortHeader {...sortProps} column="session">Session</SortHeader><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="starts" kind="due">Starts</SortHeader>
          <SortHeader {...sortProps} column="minimum" kind="number">Minimum</SortHeader><SortHeader {...sortProps} column="confirmed" kind="number">Confirmed</SortHeader><SortHeader {...sortProps} column="left" kind="number">Seats left</SortHeader><SortHeader {...sortProps} column="filled" kind="number">Filled</SortHeader><SortHeader {...sortProps} column="needed" kind="number">Still needed</SortHeader>
          <th scope="col">Go decision</th><SortHeader {...sortProps} column="priority">Promotion</SortHeader><th scope="col">Capacity</th>
        </tr></thead><tbody>{page.rows.map((row) => <tr key={row.session.id}>
          <td data-label="Session">{sessionLink(row)}</td>
          <td data-label="Course"><span className="cell-title">{row.title}</span><span className="cell-subtitle">{row.code} · {modeLabel(row.session.learning_type)}</span></td>
          <td data-label="Starts">{day(row.dateKey)}<span className="cell-subtitle">{inDays(row.days)}</span></td>
          <td data-label="Minimum">{row.enrollment.minimum}</td>
          <td data-label="Confirmed">{row.enrollment.confirmed}{row.enrollment.waitlisted ? <span className="cell-subtitle">{row.enrollment.waitlisted} waiting</span> : null}</td>
          <td data-label="Seats left">{row.enrollment.available} of {row.enrollment.capacity}</td>
          <td data-label="Filled">{row.enrollment.percent}%</td>
          <td data-label="Still needed">{row.enrollment.needed || <span className="muted">—</span>}</td>
          <td data-label="Go decision"><span className={`workflow-status status-${row.session.go_status}`}>{row.session.go_status === 'go' ? 'Go' : row.session.go_status === 'no_go' ? 'No-go' : 'Pending'}</span></td>
          <td data-label="Promotion"><span className={`workflow-status status-${URGENCY_CLASS[row.promotion.urgency]}`}>{URGENCY_LABELS[row.promotion.urgency]}</span><span className="cell-subtitle">{row.promotion.why.urgency}</span></td>
          <td data-label="Capacity"><span className={`workflow-status status-${CAPACITY_CLASS[row.promotion.capacity]}`}>{CAPACITY_LABELS[row.promotion.capacity]}</span>{row.promotion.waitlist ? <> <span className="workflow-status status-waitlisted">Waitlist present</span></> : null}<span className="cell-subtitle">{row.promotion.why.capacity}{row.promotion.waitlist ? ` ${row.promotion.why.waitlist}` : ''}</span></td>
        </tr>)}</tbody></table></div>
      )}
      <Pager path={PATH} query={place} page={page} noun="sessions" />
    </section>
  }

  if (tab === 'plan') {
    const from = isDateKey(query.from) ? query.from : today
    const weeks = planWeeks(rows, marketing.requests, from, PLAN_WEEKS)
    const campaigns = ops && canViewCampaigns(profile) ? (await getCampaigns()).filter((item) => item.starts_on && !['cancelled', 'archived'].includes(item.status)) : []
    const earlier = addCalendarDays(weeks[0].start, -7 * PLAN_WEEKS)
    const later = addCalendarDays(weeks[0].start, 7 * PLAN_WEEKS)
    content = <section className="workspace-section" aria-labelledby="plan-title">
      <div className="section-heading"><div><h2 id="plan-title">{day(weeks[0].start)} to {day(weeks[weeks.length - 1].end)}</h2><p>Training dates come from the training calendar. Due dates come from the action queue. {ops ? 'Campaign dates come from the campaign records.' : 'The portal holds no campaign dates.'}</p></div>
        <div className="heading-actions"><Link className="button button-secondary button-small" href={to('plan', { from: earlier })} scroll={false}>Earlier</Link>{from !== today ? <Link className="button button-secondary button-small" href={to('plan')} scroll={false}>This week</Link> : null}<Link className="button button-secondary button-small" href={to('plan', { from: later })} scroll={false}>Later</Link></div>
      </div>
      {weeks.map((week) => <div className="plan-week" key={week.start}>
        <h3><span>{day(week.start, false)} to {day(week.end, false)}</span> <small>{plural(week.rows.length, 'session', 'sessions')}{week.requests.length ? ` · ${plural(week.requests.length, 'request due', 'requests due')}` : ''}{week.rows.length ? <> · <Link className="table-link" href={`/training?view=week&date=${week.start}&offering=public`}>Open in the training calendar</Link></> : null}</small></h3>
        {campaigns.filter((item) => (item.starts_on as string) <= week.end && (item.ends_on ?? item.starts_on as string) >= week.start).length ? <ul className="plan-due">{campaigns.filter((item) => (item.starts_on as string) <= week.end && (item.ends_on ?? item.starts_on as string) >= week.start).map((item) => <li key={item.id}><strong>Campaign{(item.starts_on as string) >= week.start ? ` starts ${day(item.starts_on as string, false)}` : item.ends_on && item.ends_on <= week.end ? ` ends ${day(item.ends_on, false)}` : ' runs'}:</strong> <Link className="table-link" href={`/marketing/campaigns/${item.id}`}>{item.code}</Link> {item.name}</li>)}</ul> : null}
        {week.requests.length ? <ul className="plan-due">{week.requests.map((request) => <li key={request.id}><strong>Due {day(request.needed_by, false)}:</strong> <Link className="table-link" href={to('queue', { q: displayRequestNumber(request.request_number) })}>{displayRequestNumber(request.request_number)}</Link> {request.title}</li>)}</ul> : null}
        {week.rows.length ? <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr><th scope="col">Day</th><th scope="col">Session</th><th scope="col">Course</th><th scope="col">Seats</th><th scope="col">Enrollment</th><th scope="col">Go decision</th><th scope="col">Webshop</th></tr></thead><tbody>{week.rows.map((row) => <tr key={row.session.id}>
          <td data-label="Day">{formatCalendarDay(row.dateKey, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
          <td data-label="Session">{sessionLink(row)}</td>
          <td data-label="Course"><span className="cell-title">{row.title}</span><span className="cell-subtitle">{modeLabel(row.session.learning_type)} · {row.venue}</span></td>
          <td data-label="Seats">{row.enrollment.confirmed} of {row.enrollment.capacity}<span className="cell-subtitle">Minimum {row.enrollment.minimum}</span></td>
          <td data-label="Enrollment">{stateBadge(row)}</td>
          <td data-label="Go decision">{row.session.go_status === 'go' ? 'Go' : row.session.go_status === 'no_go' ? 'No-go' : 'Pending'}</td>
          <td data-label="Webshop">{row.gaps.length ? <Link className="table-link" href={to('webshop', { q: displaySessionNumber(row.session.session_number) })}>{row.gaps.map((key) => WEBSHOP_GAP_LABELS[key]).join('. ')}</Link> : 'Recorded live'}</td>
        </tr>)}</tbody></table></div> : <p className="muted">No public session this week.</p>}
      </div>)}
    </section>
  }

  return (
    <AppShell profile={profile} active="marketing">
      <div className="page-heading"><div><h1>{TITLES[tab][0]}</h1><p>{TITLES[tab][1]}</p></div>
        {mayRequest && !(tab === 'queue' && query.new === '1') ? <div className="heading-actions"><Link className={tab === 'overview' ? 'button button-secondary' : 'button'} href={to('queue', { new: '1' })}>{mayManage ? 'New request' : 'Ask Marketing'}</Link></div> : null}
      </div>
      <Notice message={query.message} error={query.error} />
      <MarketingNav active={tab} counts={counts} ops={ops} hidden={hiddenMarketingPages(profile)} />
      {content}
    </AppShell>
  )
}
