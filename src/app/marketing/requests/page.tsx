import { RecordSelect } from '@/components/ui/RecordSelect'
import { serviceText } from '@/features/marketing/settings'
import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { addCalendarDays, currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { MarketingFrame } from '@/features/marketing/MarketingFrame'
import { PendingDatabase } from '@/features/marketing/MarketingNav'
import { openRequestAction, planRequestAction, saveNonWorkingDayAction, stepRequestAction } from '@/features/marketing/opsActions'
import { getCampaignOptions, getMarketingPeople, getNonWorkingDays, getOpenRequests, getRequestPage, hasMarketingOps, type RequestFilter } from '@/features/marketing/opsQueries'
import { OPS_OPEN, OPS_STATUS_CLASS, OPS_STATUS_LABELS, ORIGIN_LABELS, type OpsRequest } from '@/features/marketing/opsTypes'
import { displayRequestNumber, MARKETING_KINDS } from '@/features/marketing/rules'
import { dueGroup, PRIORITY_LABELS, PRIORITY_ORDER, type MarketingPriority } from '@/features/marketing/sla'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, PAGE_SIZE, readListState, type Page } from '@/lib/listState'
import { canManageMarketingAs, canRequestMarketing } from '@/lib/permissions'

export const metadata = { title: 'Marketing action queue' }

const PATH = '/marketing/requests'
const VIEWS = ['open', 'unassigned', 'mine', 'overdue', 'today', 'week', 'done', 'closed', 'all'] as const
type View = (typeof VIEWS)[number]
const VIEW_LABELS: Record<View, string> = { open: 'open', unassigned: 'unassigned', mine: 'assigned to me', overdue: 'overdue', today: 'due today', week: 'due within 7 days', done: 'Completed', closed: 'Declined or cancelled', all: 'All' }
const COLUMNS = ['due', 'request', 'priority', 'status', 'updated'] as const
const SORT_COLUMN: Record<(typeof COLUMNS)[number], string> = { due: 'needed_by', request: 'request_number', priority: 'priority_rank', status: 'status', updated: 'updated_at' }
const ORDERS = [['due.asc', 'Most urgent first'], ['priority.asc', 'Highest priority first'], ['request.desc', 'Newest first'], ['request.asc', 'Oldest first'], ['updated.desc', 'Latest update first']] as const
const PRIORITY_CLASS: Record<MarketingPriority, string> = { critical: 'rejected', high: 'pending', normal: 'open', low: 'draft' }

type Query = Partial<Record<'view' | 'q' | 'priority' | 'owner' | 'kind' | 'origin' | 'sort' | 'dir' | 'page' | 'new' | 'plan' | 'days' | 'message' | 'error', string>>

const day = (key: string) => formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' })

/** The same rule for a figure and for the list it opens. */
function viewFilter(view: View, me: string, today: string): RequestFilter {
  const open = [...OPS_OPEN]
  if (view === 'unassigned') return { status: open, assignee: 'none' }
  if (view === 'mine') return { status: open, assignee: me }
  if (view === 'overdue') return { status: open, dueBefore: today }
  if (view === 'today') return { status: open, dueFrom: today, dueTo: today }
  if (view === 'week') return { status: open, dueFrom: today, dueTo: addCalendarDays(today, 7) }
  if (view === 'done') return { status: ['done'] }
  if (view === 'closed') return { status: ['declined', 'cancelled'] }
  if (view === 'all') return {}
  return { status: open }
}

function inView(request: OpsRequest, view: View, me: string, today: string): boolean {
  const filter = viewFilter(view, me, today)
  if (filter.assignee === 'none' ? request.assigned_to !== null : filter.assignee && request.assigned_to !== filter.assignee) return false
  if (filter.dueBefore && !(request.needed_by < filter.dueBefore)) return false
  if (filter.dueFrom && request.needed_by < filter.dueFrom) return false
  return !(filter.dueTo && request.needed_by > filter.dueTo)
}

export default async function MarketingRequestsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, ops] = await Promise.all([searchParams, hasMarketingOps()])
  if (!ops) {
    return <MarketingFrame profile={profile} active="queue" ops={false} title="Action queue" lead="Owners, priorities, due dates and service levels for Marketing requests." message={query.message} error={query.error}>
      <PendingDatabase what="Owners, priorities and service levels need new columns on the Marketing requests." />
      <p><Link className="button button-secondary" href="/marketing?tab=queue">Open the current queue</Link></p>
    </MarketingFrame>
  }
  const mayManage = canManageMarketingAs(profile)
  const serviceDays = (await getMarketingSettings()).serviceDays
  const serviceWords = Object.fromEntries(PRIORITY_ORDER.map((key) => [key, serviceText(serviceDays[key])])) as Record<(typeof PRIORITY_ORDER)[number], string>
  const mayRequest = mayManage || canRequestMarketing(profile.role)
  const today = currentManilaDate()
  const view: View = VIEWS.includes(query.view as View) ? query.view as View : 'open'
  const priority = PRIORITY_ORDER.includes(query.priority as MarketingPriority) ? query.priority as MarketingPriority : ''
  const kind = query.kind && query.kind in MARKETING_KINDS ? query.kind : ''
  const origin = query.origin && query.origin in ORIGIN_LABELS ? query.origin : ''
  const state = readListState(query, COLUMNS, { sort: 'due', dir: 'asc' })
  const [people, open, campaigns, nonWorking] = await Promise.all([getMarketingPeople(), getOpenRequests(), getCampaignOptions(), getNonWorkingDays()])
  const owner = query.owner === 'none' || people.some((person) => person.id === query.owner) ? query.owner as string : ''
  const filter: RequestFilter = { ...viewFilter(view, profile.id, today), search: query.q, priority: priority || undefined, kind: kind || undefined, origin: origin || undefined }
  if (owner && !filter.assignee) filter.assignee = owner
  const result = await getRequestPage(filter, { column: SORT_COLUMN[state.sort], ascending: state.dir === 'asc' }, state.page, PAGE_SIZE)
  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
  const page: Page<OpsRequest> = { rows: result.rows, total: result.total, page: Math.min(state.page, pages), pages, from: result.total ? (Math.min(state.page, pages) - 1) * PAGE_SIZE + 1 : 0, to: Math.min(result.total, Math.min(state.page, pages) * PAGE_SIZE) }
  if (state.page > pages) redirect(listHref(PATH, { ...query, message: undefined, error: undefined, page: String(pages) }))

  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const place: Query = { view: view === 'open' ? undefined : view, q: query.q, priority: priority || undefined, owner: owner || undefined, kind: kind || undefined, origin: origin || undefined, sort: query.sort, dir: query.dir, page: query.page }
  const here = listHref(PATH, place)
  const hidden = (extra: Query = {}) => <input type="hidden" name="return_to" value={listHref(PATH, { ...place, ...extra })} />
  const planning = mayManage ? result.rows.find((request) => request.id === query.plan && OPS_OPEN.includes(request.status)) ?? open.find((request) => request.id === query.plan) : undefined
  const count = (key: View) => open.filter((request) => inView(request, key, profile.id, today)).length
  const workload = [...new Map(open.filter((request) => request.assigned_to).map((request) => [request.assigned_to as string, 0])).keys()]
    .map((id) => ({ id, name: names.get(id) ?? 'Former Marketing owner', total: open.filter((request) => request.assigned_to === id).length, overdue: open.filter((request) => request.assigned_to === id && request.needed_by < today).length }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  const filtered = Boolean(query.q || priority || owner || kind || origin || query.view)
  const sortProps = { path: PATH, query: place, state }
  const dueCell = (request: OpsRequest) => {
    const group = OPS_OPEN.includes(request.status) ? dueGroup(request.needed_by, today) : null
    return <>{day(request.needed_by)}{group === 'overdue' ? <span className="cell-subtitle cell-urgent">Overdue</span> : group === 'today' ? <span className="cell-subtitle cell-urgent">Due today</span> : null}
      <span className="cell-subtitle">{request.due_agreed ? 'Agreed date' : `Service level: ${serviceWords[request.priority]}`}</span></>
  }

  return (
    <MarketingFrame profile={profile} active="queue" ops title="Action queue" lead="Every Marketing request with its owner, priority and due date. Work starts once a request has an owner." message={query.message} error={query.error}
      actions={mayRequest && query.new !== '1' ? <Link className="button" href={listHref(PATH, { ...place, new: '1' })}>{mayManage ? 'New request' : 'Ask Marketing'}</Link> : null}>
      <section className="workspace-section" aria-labelledby="queue-title">
        <div className="section-heading"><div><h2 id="queue-title">Requests</h2><p>Due dates follow the service level of the priority in Philippine business days, unless a date was agreed.</p></div></div>
        <nav className="summary-line" aria-label="Open requests">
          {(['open', 'unassigned', 'mine', 'overdue', 'today', 'week'] as View[]).map((key) => { const value = count(key); return <Link key={key} href={listHref(PATH, { view: key === 'open' ? undefined : key, sort: query.sort, dir: query.dir })} className={`summary-item${view === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : key === 'overdue' || key === 'unassigned' ? ' summary-item-urgent' : ''}`} aria-current={view === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {VIEW_LABELS[key]}</Link> })}
        </nav>
        {workload.length ? <nav className="summary-line" aria-label="Open requests by owner">
          {workload.map((item) => <Link key={item.id} href={listHref(PATH, { owner: item.id, sort: query.sort, dir: query.dir })} className={`summary-item${owner === item.id ? ' summary-item-active' : ''}`} scroll={false}><strong>{item.total}</strong> {item.name}{item.overdue ? `, ${item.overdue} overdue` : ''}</Link>)}
        </nav> : null}

        {mayRequest && query.new === '1' ? <div className="setup-form"><div className="section-heading"><h3>{mayManage ? 'New request' : 'Ask Marketing for support'}</h3><Link className="button button-quiet button-small" href={here}>Cancel</Link></div>
          <ActionForm name="marketing-ops-new" action={openRequestAction} className="workflow-form" aria-label="New request">{hidden({ new: '1' })}<div className="field-grid field-grid-three">
            <label className="field"><span>What do you need?</span><input name="title" minLength={5} maxLength={160} required /></label>
            <label className="field"><span>Type</span><select name="kind" required defaultValue=""><option value="" disabled>Choose type</option>{Object.entries(MARKETING_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <label className="field"><span>Priority</span><select name="priority" defaultValue="normal">{PRIORITY_ORDER.map((key) => <option key={key} value={key}>{PRIORITY_LABELS[key]} · {serviceWords[key]}</option>)}</select></label>
            <label className="field"><span>Agreed date <small>optional. Empty uses the service level.</small></span><input name="needed_by" type="date" min={today} /></label>
            {campaigns?.length ? <label className="field"><span>Campaign <small>optional</small></span><select name="campaign_id" defaultValue=""><option value="">None</option>{campaigns.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label> : null}
            <label className="field field-wide"><span>Details <small>optional</small></span><textarea name="details" rows={3} maxLength={2000} /></label>
          </div><SubmitButton>Send request</SubmitButton></ActionForm></div> : null}

        {planning ? <div className="setup-form"><div className="section-heading"><h3>Owner, priority and due date of {displayRequestNumber(planning.request_number)}: {planning.title}</h3><Link className="button button-quiet button-small" href={here}>Cancel</Link></div>
          <ActionForm name="marketing-ops-plan" action={planRequestAction} className="workflow-form" aria-label="Plan request">{hidden({ plan: planning.id })}
            <input type="hidden" name="request_id" value={planning.id} /><input type="hidden" name="version" value={planning.version} />
            <div className="field-grid field-grid-three">
              <label className="field"><span>Marketing owner</span><RecordSelect name="assignee" defaultValue={planning.assigned_to ?? ''}><option value="">Unassigned</option>{people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</RecordSelect></label>
              <label className="field"><span>Priority</span><RecordSelect name="priority" defaultValue={planning.priority}>{PRIORITY_ORDER.map((key) => <option key={key} value={key}>{PRIORITY_LABELS[key]} · {serviceWords[key]}</option>)}</RecordSelect></label>
              <label className="field"><span>Due date <small>{planning.due_agreed ? 'agreed' : 'from the service level'}</small></span><input name="needed_by" type="date" defaultValue={planning.needed_by} required /></label>
            </div><SubmitButton>Save plan</SubmitButton></ActionForm></div> : null}

        <AutoFilters path={PATH} label="Find requests">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, title, details" /></label>
          <label className="field"><span>Show</span><select name="view" defaultValue={view === 'open' ? '' : view}><option value="">Open</option>{VIEWS.filter((key) => key !== 'open').map((key) => <option key={key} value={key}>{VIEW_LABELS[key].replace(/^./, (letter) => letter.toUpperCase())}</option>)}</select></label>
          <label className="field"><span>Priority</span><select name="priority" defaultValue={priority}><option value="">All</option>{PRIORITY_ORDER.map((key) => <option key={key} value={key}>{PRIORITY_LABELS[key]}</option>)}</select></label>
          <label className="field"><span>Owner</span><select name="owner" defaultValue={owner}><option value="">Anyone</option><option value="none">Unassigned</option>{people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>
          <label className="field"><span>Type</span><select name="kind" defaultValue={kind}><option value="">All</option>{Object.entries(MARKETING_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Origin</span><select name="origin" defaultValue={origin}><option value="">All</option>{Object.entries(ORIGIN_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <SortSelect state={state} usual="due.asc" choices={ORDERS} />
          {filtered ? <Link className="button button-secondary" href={PATH}>Reset</Link> : null}
        </AutoFilters>

        {page.total === 0 ? <EmptyState>{filtered ? 'No request matches this view.' : 'No open request. New requests arrive here without an owner.'}</EmptyState> : (
          <ActionForm name="marketing-ops-rows" action={stepRequestAction} aria-label="Requests">{hidden()}
            <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Marketing requests"><thead><tr>
              <SortHeader {...sortProps} column="request" kind="date">Request</SortHeader><SortHeader {...sortProps} column="priority" kind="due">Priority</SortHeader><th scope="col">Owner</th><SortHeader {...sortProps} column="due" kind="due">Due</SortHeader>
              <SortHeader {...sortProps} column="status">Status</SortHeader><SortHeader {...sortProps} column="updated" kind="date">Last update</SortHeader><th scope="col">Next action</th>
            </tr></thead><tbody>{page.rows.map((request) => <tr key={request.id}>
              <td data-label="Request"><Link className="code table-link" href={`${PATH}/${request.id}`}>{displayRequestNumber(request.request_number)}</Link><span className="cell-title">{request.title}</span>
                <span className="cell-subtitle">{MARKETING_KINDS[request.kind]} · {ORIGIN_LABELS[request.origin]}</span>
                {request.origin === 'session_change' && request.details ? <span className="cell-subtitle">{request.details}</span> : null}
                {request.session_id ? <span className="cell-subtitle"><Link className="table-link" href={`/training/sessions/${request.session_id}`}>Open the session</Link>{mayManage ? <> · <Link className="table-link" href={`/marketing?tab=webshop&edit=${request.session_id}`}>Record the webshop change</Link></> : null}</span> : null}
                {request.response_note ? <span className="cell-subtitle"><strong>Marketing:</strong> {request.response_note}</span> : null}</td>
              <td data-label="Priority"><span className={`workflow-status status-${PRIORITY_CLASS[request.priority]}`}>{PRIORITY_LABELS[request.priority]}</span></td>
              <td data-label="Owner">{request.assigned_to ? names.get(request.assigned_to) ?? 'Former Marketing owner' : <span className="cell-urgent">Unassigned</span>}</td>
              <td data-label="Due">{dueCell(request)}</td>
              <td data-label="Status"><span className={`workflow-status status-${OPS_STATUS_CLASS[request.status]}`}>{OPS_STATUS_LABELS[request.status]}</span>{request.status === 'done' ? <span className="cell-subtitle">{request.verified_at ? 'Completion verified' : 'Not verified yet'}</span> : null}</td>
              <td data-label="Last update">{day(manilaDateKey(request.updated_at))}</td>
              <td data-label="Next action"><div className="row-actions">
                {mayManage && OPS_OPEN.includes(request.status) ? <Link className="button button-secondary button-small" href={listHref(PATH, { ...place, plan: request.id })} scroll={false} aria-label={`${request.assigned_to ? 'Plan' : 'Assign'} ${displayRequestNumber(request.request_number)}`}>{request.assigned_to ? 'Plan' : 'Assign'}</Link> : null}
                {mayManage && (request.status === 'new' || request.status === 'awaiting_info') && request.assigned_to ? <SubmitButton className="button-small" name="step" value={`start|${request.id}|${request.version}`} aria-label={`${request.status === 'new' ? 'Start' : 'Resume'} ${displayRequestNumber(request.request_number)}`}>{request.status === 'new' ? 'Start' : 'Resume'}</SubmitButton> : null}
                <Link className="button button-quiet button-small" href={`${PATH}/${request.id}`} aria-label={`${request.status === 'awaiting_info' && request.requested_by === profile.id && request.origin === 'person' ? 'Answer' : 'Open'} ${displayRequestNumber(request.request_number)}`}>{request.status === 'awaiting_info' && request.requested_by === profile.id && request.origin === 'person' ? 'Answer' : 'Open'}</Link>
              </div></td>
            </tr>)}</tbody></table></div>
          </ActionForm>
        )}
        <Pager path={PATH} query={place} page={page} noun="requests" />
      </section>

      {profile.role === 'administrator' ? <section className="workspace-section" aria-labelledby="days-title">
        <div className="section-heading"><div><h2 id="days-title">Non-working days</h2><p>Service levels skip Saturdays, Sundays and the days listed here. The list starts empty. Add each company holiday yourself.</p></div>
          {query.days === '1' ? <Link className="button button-quiet button-small" href={here}>Close</Link> : <Link className="button button-secondary button-small" href={listHref(PATH, { ...place, days: '1' })} scroll={false}>Manage {nonWorking.length} {nonWorking.length === 1 ? 'day' : 'days'}</Link>}</div>
        {query.days === '1' ? <>
          <ActionForm name="marketing-ops-day" action={saveNonWorkingDayAction} className="workflow-form" aria-label="Add non-working day">{hidden({ days: '1' })}<div className="field-grid field-grid-three">
            <label className="field"><span>Day</span><input name="day" type="date" required /></label>
            <label className="field"><span>Name <small>optional</small></span><input name="label" maxLength={80} /></label>
          </div><SubmitButton>Add day</SubmitButton></ActionForm>
          {nonWorking.length ? <SortTable name="non-working-days" label="Non-working days" className="stack-table" columns={[{ label: 'Day', sort: 'day', kind: 'date' }, { label: 'Name', sort: 'name' }, { label: 'Action' }]} rows={nonWorking.map((item) => ({ id: item.day, sort: { day: item.day, name: item.label }, row: <tr>
            <td data-label="Day">{day(item.day)}</td><td data-label="Name">{item.label ?? <span className="muted">—</span>}</td>
            <td data-label="Action"><ActionForm name={`marketing-ops-day-${item.day}`} action={saveNonWorkingDayAction} aria-label={`Remove ${day(item.day)}`}>{hidden({ days: '1' })}<input type="hidden" name="day" value={item.day} /><input type="hidden" name="remove" value="yes" /><SubmitButton className="button-secondary button-small">Remove</SubmitButton></ActionForm></td>
          </tr> }))} /> : null}
        </> : null}
      </section> : null}
    </MarketingFrame>
  )
}
