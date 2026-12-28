import { RecordSelect } from '@/components/ui/RecordSelect'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { Notice } from '@/components/ui/Notice'
import { SortSelect } from '@/components/ui/SortSelect'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { displayItemNumber, filterItems, listItems, mayOwnItem, QUEUE_LABELS, queueCounts, QUEUES, REMEDIATION_STATUS_LABELS, sortItems, SOURCE_CHECK_LABELS, statusChoices, type Queue, type RemediationStatus } from '@/features/quality/remediation'
import { updateRemediationAction, validateRemediationAction } from '@/features/quality/remediationActions'
import { getPeople, getQualityNow, getRemediationEvents, getRemediationItems, hasRemediation } from '@/features/quality/remediationQueries'
import { AREA_LABELS, SEVERITY_LABELS, SEVERITY_RANK, type QualityArea, type Severity } from '@/features/quality/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canManageRemediation, canViewDataQuality, opensPath } from '@/lib/permissions'

export const metadata = { title: 'Remediation register' }

const PATH = '/data-quality/remediation'
type Query = Partial<Record<'queue' | 'department' | 'area' | 'owner' | 'severity' | 'q' | 'sort' | 'dir' | 'page' | 'item' | 'message' | 'error' | 'stale', string>>
const COLUMNS = ['urgent', 'item', 'record', 'finding', 'department', 'owner', 'priority', 'target', 'status'] as const
const ORDERS = [['urgent.asc', 'Most urgent first'], ['priority.asc', 'Highest priority first'], ['item.desc', 'Newest first'], ['item.asc', 'Oldest first'], ['target.asc', 'Earliest target date first']] as const

const STATUS_CLASS: Record<RemediationStatus, string> = {
  open: 'status-draft', assigned: 'status-draft', in_progress: 'status-draft', awaiting_information: 'status-draft', pending_validation: 'status-draft',
  resolved: 'status-active', approved_exception: 'status-inactive', reopened: 'status-returned',
}
const SEVERITY_CLASS: Record<Severity, string> = { high: 'status-returned', medium: 'status-draft', low: 'status-inactive' }
const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })
const moment = (value: string) => `${day(manilaDateKey(value))}, ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' }).format(new Date(value))}`
const UUID = /^[0-9a-f-]{36}$/i

export default async function RemediationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewDataQuality(profile)) redirect('/?refused=1')
  const query = await searchParams
  const heading = (
    <div className="page-heading">
      <div><h1>Remediation register</h1><p>Who corrects which finding, by when, and what was decided. The findings stay read only. This register never changes a business record.</p></div>
      <Link className="button button-secondary" href="/data-quality">Findings</Link>
    </div>
  )
  if (!(await hasRemediation())) {
    return <AppShell profile={profile} active="data-quality">{heading}<EmptyState>The register needs a database update that is waiting. The findings are on the Data quality page.</EmptyState></AppShell>
  }
  const [now, register, people] = await Promise.all([getQualityNow(profile), getRemediationItems(), getPeople()])
  const mayManage = canManageRemediation(profile)
  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const rows = listItems(register.items.filter((item) => now.areas.includes(item.area)), now.current, now.today)
  const counts = queueCounts(rows, profile.id)
  const queue: Queue = QUEUES.includes(query.queue as Queue) ? query.queue as Queue : 'work'
  const departments = [...new Set(rows.map((row) => row.item.department))].sort()
  const owners = [...new Set(rows.map((row) => row.item.owner_id).filter((id): id is string => Boolean(id)))].map((id) => ({ id, name: names.get(id) ?? 'Unknown person' })).sort((a, b) => a.name.localeCompare(b.name))
  const place: Query = {
    queue: queue === 'work' ? undefined : queue,
    department: departments.includes(query.department ?? '') ? query.department : undefined,
    area: now.areas.includes(query.area as QualityArea) ? query.area : undefined,
    owner: query.owner === 'none' || owners.some((owner) => owner.id === query.owner) ? query.owner : undefined,
    severity: query.severity && query.severity in SEVERITY_LABELS ? query.severity : undefined,
    q: query.q?.trim() || undefined,
    sort: query.sort,
    dir: query.dir,
  }
  const listed = sortItems(filterItems(rows, { queue, department: place.department, area: place.area, owner: place.owner, severity: place.severity, search: place.q }, profile.id))
  const state = readListState(query, COLUMNS, { sort: 'urgent', dir: 'asc' })
  const sortProps = { path: PATH, query: { ...place }, state }
  const urgency = new Map(listed.map((row, index) => [row.item.id, index]))
  const page = pageRows(sortRows(listed, ({ item, standing: now }) => {
    if (state.sort === 'item') return item.item_number
    if (state.sort === 'record') return item.record_ref
    if (state.sort === 'finding') return item.rule_title
    if (state.sort === 'department') return item.department
    if (state.sort === 'owner') return item.owner_id ? names.get(item.owner_id) : null
    if (state.sort === 'priority') return SEVERITY_RANK[item.severity]
    if (state.sort === 'target') return item.target_date
    if (state.sort === 'status') return REMEDIATION_STATUS_LABELS[now.status]
    return urgency.get(item.id)
  }, state.dir), state.page)
  const drift = rows.filter((row) => row.standing.drift).length
  const unknown = rows.filter((row) => row.standing.check === 'unknown' && row.standing.status !== 'approved_exception').length
  const here = listHref(PATH, { ...place, page: query.page })

  const chosen = query.item && UUID.test(query.item) ? rows.find((row) => row.item.id === query.item) : undefined
  const events = chosen ? await getRemediationEvents(chosen.item.id) : []
  const itemHref = (id: string) => listHref(PATH, { ...place, page: query.page, item: id })

  let detail = null
  if (chosen) {
    const { item, standing: state } = chosen
    const back = itemHref(item.id)
    const active = people.filter((person) => mayOwnItem(person, item.area) || person.id === item.owner_id)
    detail = (
      <section className="workspace-section" aria-labelledby="item-title">
        <div className="section-heading"><div><h2 id="item-title">{displayItemNumber(item.item_number)}: {item.record_ref}</h2><p>{item.rule_title}</p></div><Link className="button button-secondary" href={here} scroll={false}>Close</Link></div>
        <dl className="detail-grid">
          <div><dt>Source record</dt><dd>{item.record_href && opensPath(profile, item.record_href) ? <Link href={item.record_href}>{item.record_ref}</Link> : item.record_ref}{item.record_label ? ` · ${item.record_label}` : ''}</dd></div>
          <div><dt>Record state now</dt><dd>{SOURCE_CHECK_LABELS[state.check]}{item.last_validated_at ? ` · last validation ${moment(item.last_validated_at)}` : ' · never validated'}</dd></div>
          <div><dt>Status</dt><dd><span className={`status ${STATUS_CLASS[state.status]}`}>{REMEDIATION_STATUS_LABELS[state.status]}</span>{item.reopen_count ? ` · reopened ${item.reopen_count} ${item.reopen_count === 1 ? 'time' : 'times'}` : ''}</dd></div>
          <div><dt>Priority and department</dt><dd>{SEVERITY_LABELS[item.severity]} · {item.department} · {AREA_LABELS[item.area]}</dd></div>
          <div><dt>Business impact</dt><dd>{item.impact ?? '—'}</dd></div>
          <div><dt>Corrective action</dt><dd>{item.action ?? '—'}</dd></div>
          {item.status === 'resolved' && state.status === 'resolved' && item.resolved_at ? <div><dt>Resolved</dt><dd>{moment(item.resolved_at)} by {item.resolved_by ? names.get(item.resolved_by) ?? 'Unknown person' : 'Unknown person'}</dd></div> : null}
          {item.status === 'approved_exception' ? <div className="detail-wide"><dt>Exception</dt><dd>{item.exception_reason} · approved by {item.exception_approved_by ? names.get(item.exception_approved_by) ?? 'Unknown person' : 'Unknown person'}</dd></div> : null}
        </dl>
        {state.note ? <p role="status"><strong className={state.status === 'reopened' || (state.check === 'present' && state.drift) ? 'cell-urgent' : undefined}>{state.note}</strong></p> : null}
        {mayManage ? (
          <>
            <ActionForm name="remediation-item" action={updateRemediationAction} className="workflow-form" aria-label="Item details">
              <input type="hidden" name="return_to" value={back} /><input type="hidden" name="id" value={item.id} /><input type="hidden" name="version" value={item.version} />
              <div className="field-grid field-grid-three">
                <label className="field"><span>Status</span><RecordSelect name="status" defaultValue={state.status}>{statusChoices(profile.role, state.status).map((status) => <option key={status} value={status}>{REMEDIATION_STATUS_LABELS[status]}</option>)}</RecordSelect></label>
                <label className="field"><span>Owner</span><RecordSelect name="owner_id" defaultValue={item.owner_id ?? ''}><option value="">Unassigned</option>{active.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</RecordSelect></label>
                <label className="field"><span>Target date <small>optional</small></span><input name="target_date" type="date" defaultValue={item.target_date ?? ''} /></label>
                <label className="field field-wide"><span>Remarks <small>optional</small></span><textarea name="remarks" rows={3} maxLength={2000} defaultValue={item.remarks ?? ''} /></label>
                <label className="field field-wide"><span>Evidence <small>optional. A reference or a link, no customer data.</small></span><textarea name="evidence" rows={2} maxLength={2000} defaultValue={item.evidence ?? ''} /></label>
                <label className="field field-wide"><span>Reason for an exception <small>needed for Approved exception</small></span><textarea name="exception_reason" rows={2} maxLength={1000} defaultValue={item.exception_reason ?? ''} /></label>
              </div>
              <SubmitButton>Save item</SubmitButton>
            </ActionForm>
            {item.status !== 'approved_exception' ? (
              <ActionForm name="remediation-validate-one" action={validateRemediationAction} className="button-row" aria-label="Validate this item">
                <input type="hidden" name="return_to" value={back} /><input type="hidden" name="id" value={item.id} />
                <SubmitButton className="button-secondary" pendingLabel="Validating…">Validate against the record now</SubmitButton>
              </ActionForm>
            ) : null}
          </>
        ) : (
          <dl className="detail-grid">
            <div><dt>Owner</dt><dd>{item.owner_id ? names.get(item.owner_id) ?? 'Unknown person' : 'Unassigned'}</dd></div>
            <div><dt>Target date</dt><dd>{item.target_date ? day(item.target_date) : '—'}</dd></div>
            <div className="detail-wide"><dt>Remarks</dt><dd>{item.remarks ?? '—'}</dd></div>
            <div className="detail-wide"><dt>Evidence</dt><dd>{item.evidence ?? '—'}</dd></div>
          </dl>
        )}
        <h3 style={{ marginTop: 22 }}>History</h3>
        <SortTable name="remediation-history" className="stack-table" caption="History of this item." columns={[{ label: 'When', sort: 'when', kind: 'date' }, { label: 'Who', sort: 'who' }, { label: 'What' }]} usual="when.desc" rows={events.map((event) => ({ id: event.id, sort: { when: event.occurred_at, who: event.actor_id ? names.get(event.actor_id) : 'System' }, row: (<tr>
              <td data-label="When">{moment(event.occurred_at)}</td>
              <td data-label="Who">{event.actor_id ? names.get(event.actor_id) ?? 'Unknown person' : 'System'}</td>
              <td data-label="What">{event.to_status ? `${event.from_status ? `${REMEDIATION_STATUS_LABELS[event.from_status as RemediationStatus] ?? event.from_status} to ` : ''}${REMEDIATION_STATUS_LABELS[event.to_status as RemediationStatus] ?? event.to_status}. ` : ''}{event.note ?? ''}</td>
            </tr>) }))} />
      </section>
    )
  }

  return (
    <AppShell profile={profile} active="data-quality">
      <Notice message={query.message} error={query.error} />
      {heading}
      {register.failed ? <p role="alert"><strong className="cell-urgent">The register did not load. This is not an empty register. Load the page again.</strong></p> : null}
      <nav className="summary-line" aria-label="Queues">
        {QUEUES.map((key) => <Link key={key} href={listHref(PATH, { ...place, queue: key === 'work' ? undefined : key })} scroll={false} aria-current={queue === key ? 'true' : undefined}
          className={`summary-item${queue === key ? ' summary-item-active' : ''}${counts[key] === 0 ? ' summary-item-empty' : key === 'overdue' || key === 'reopened' ? ' summary-item-urgent' : ''}`}><strong>{counts[key]}</strong> {QUEUE_LABELS[key]}</Link>)}
      </nav>
      <section className="workspace-section" aria-labelledby="validation-title">
        <div className="section-heading"><div><h2 id="validation-title">Validation</h2>
          <p>{drift === 0 ? 'Every item agrees with the records as they are now.' : `${drift} ${drift === 1 ? 'item differs' : 'items differ'} from the records as they are now. A validation resolves corrected items and reopens items whose defect is back.`}{unknown ? ` ${unknown} ${unknown === 1 ? 'item has' : 'items have'} no answer, because their check did not run or your role does not read the records. These stay as they are.` : ''}</p></div>
          <div className="button-row">
            {mayManage && rows.length ? <ActionForm name="remediation-validate" action={validateRemediationAction} aria-label="Validate the register"><input type="hidden" name="return_to" value={here} /><SubmitButton className="button-secondary" pendingLabel="Validating…">Validate all now</SubmitButton></ActionForm> : null}
            <a className="button button-secondary" href={`${PATH}/export${listHref('', place)}`}>Download (CSV)</a>
          </div>
        </div>
      </section>
      {detail}
      <section className="workspace-section" aria-labelledby="items-title">
        <div className="section-heading"><div><h2 id="items-title">{QUEUE_LABELS[queue]}</h2><p>An item enters the register from a finding on the Data quality page.</p></div></div>
        <AutoFilters path={PATH} keep={{ queue: place.queue }} label="Filter items">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={place.q ?? ''} placeholder="Number, reference or remark" /></label>
          <label className="field"><span>Department</span><select name="department" defaultValue={place.department ?? ''}><option value="">All departments</option>{departments.map((key) => <option key={key} value={key}>{key}</option>)}</select></label>
          <label className="field"><span>Area</span><select name="area" defaultValue={place.area ?? ''}><option value="">All areas</option>{now.areas.map((key) => <option key={key} value={key}>{AREA_LABELS[key]}</option>)}</select></label>
          <label className="field"><span>Owner</span><select name="owner" defaultValue={place.owner ?? ''}><option value="">All owners</option><option value="none">Unassigned</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</select></label>
          <label className="field"><span>Priority</span><select name="severity" defaultValue={place.severity ?? ''}><option value="">All priorities</option>{Object.entries(SEVERITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <SortSelect state={state} usual="urgent.asc" choices={ORDERS} />
          {place.q || place.department || place.area || place.owner || place.severity ? <Link className="button button-secondary" href={listHref(PATH, { queue: place.queue })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>{rows.length === 0 ? 'No item is on the register yet. Open a finding on the Data quality page and put its records on the register.' : 'No item matches this queue and these filters.'}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Remediation items. The number opens the item.</caption>
            <thead><tr><SortHeader {...sortProps} column="item" kind="date">Item</SortHeader><SortHeader {...sortProps} column="record">Source record</SortHeader><SortHeader {...sortProps} column="finding">Finding</SortHeader><SortHeader {...sortProps} column="department">Department</SortHeader><SortHeader {...sortProps} column="owner">Owner</SortHeader><SortHeader {...sortProps} column="priority" kind="due">Priority</SortHeader><SortHeader {...sortProps} column="target" kind="due">Target date</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader><th scope="col">Record now</th></tr></thead>
            <tbody>{page.rows.map(({ item, standing: state, overdue }) => (
              <tr key={item.id} aria-current={chosen?.item.id === item.id ? 'true' : undefined}>
                <td data-label="Item"><Link className="cell-title" href={itemHref(item.id)} scroll={false}>{displayItemNumber(item.item_number)}</Link></td>
                <td data-label="Source record">{item.record_href && opensPath(profile, item.record_href) ? <Link href={item.record_href}>{item.record_ref}</Link> : item.record_ref}{item.record_label ? <span className="cell-subtitle">{item.record_label}</span> : null}</td>
                <td data-label="Finding">{item.rule_title}</td>
                <td data-label="Department">{item.department}</td>
                <td data-label="Owner">{item.owner_id ? names.get(item.owner_id) ?? 'Unknown person' : 'Unassigned'}</td>
                <td data-label="Priority"><span className={`status ${SEVERITY_CLASS[item.severity]}`}>{SEVERITY_LABELS[item.severity]}</span></td>
                <td data-label="Target date">{item.target_date ? <span className={overdue ? 'cell-urgent' : undefined}>{day(item.target_date)}{overdue ? ' · overdue' : ''}</span> : '—'}</td>
                <td data-label="Status"><span className={`status ${STATUS_CLASS[state.status]}`}>{REMEDIATION_STATUS_LABELS[state.status]}</span></td>
                <td data-label="Record now">{SOURCE_CHECK_LABELS[state.check]}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Pager path={PATH} query={place} page={page} noun="items" />
      </section>
    </AppShell>
  )
}
