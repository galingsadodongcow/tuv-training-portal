import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatCalendarDay, sessionDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber } from '@/features/delivery/rules'
import { CHANGE_ACTION_LABELS, CHANGE_RESULT_LABELS, FLAG_LABELS, IMPORT_FIELDS, IMPORT_KIND_LABELS, MATCH_LABELS, MAX_IMPORT_ROWS, SUMMARY_KEYS, SUMMARY_LABELS, VERIFICATION_FIELD_LABELS, type ImportKind, type MatchStatus, type RowFlag } from '@/features/marketing/importing'
import { MarketingFrame, manilaTime } from '@/features/marketing/MarketingFrame'
import { PendingDatabase } from '@/features/marketing/MarketingNav'
import { importBatchAction, resolveImportRowAction, uploadImportAction } from '@/features/marketing/opsActions'
import { getImportBatch, getImportBatches, getImportProgress, getImportRow, getListings, getUnmatchedImportCourses, hasImportIntegrity, hasMarketingOps } from '@/features/marketing/opsQueries'
import { displayBatchNumber, type ImportBatchRow } from '@/features/marketing/opsTypes'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { RECONCILIATION_LABELS, RECONCILIATION_ORDER, RECONCILIATION_WORK, reconciliationClass, type ReconciliationClass } from '@/features/marketing/reconcile'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows, type ListState } from '@/lib/listState'
import { canManageMarketingAs } from '@/lib/permissions'

export const metadata = { title: 'Webshop reconciliation' }

const PATH = '/marketing/reconciliation'
const VIEWS = ['sessions', 'courses', 'imports'] as const
type View = (typeof VIEWS)[number]
const VIEW_LABELS: Record<View, string> = { sessions: 'Sessions', courses: 'By course', imports: 'Import files' }
const CLASS_STATUS: Record<ReconciliationClass, string> = { removal_required: 'rejected', publication_discrepancy: 'rejected', awaiting_matching: 'pending', missing_listing: 'pending', pending_publication: 'pending', published_public: 'active', unpublished_public: 'draft', private: 'draft', internal: 'draft', cancelled: 'cancelled', completed: 'completed' }
const COLUMNS = ['starts', 'session', 'course', 'class'] as const
const ORDERS = [['starts.asc', 'Earliest session first'], ['starts.desc', 'Latest session first'], ['class.asc', 'Highest priority first'], ['course.asc', 'Course, A to Z']] as const
const COURSE_COLUMNS = ['sessions', 'course'] as const
const COURSE_ORDERS = [['sessions.desc', 'Most sessions first'], ['sessions.asc', 'Fewest sessions first'], ['course.asc', 'Course, A to Z']] as const
const MATCHES: MatchStatus[] = ['matched', 'review', 'deactivation', 'unchanged', 'unmatched', 'ambiguous', 'duplicate', 'invalid']
const MATCH_CLASS: Record<MatchStatus, string> = { matched: 'active', unchanged: 'completed', unmatched: 'pending', ambiguous: 'pending', duplicate: 'draft', invalid: 'rejected', review: 'pending', deactivation: 'rejected' }

type Query = Partial<Record<'view' | 'q' | 'cls' | 'sort' | 'dir' | 'page' | 'batch' | 'match' | 'act' | 'flag' | 'row' | 'upload' | 'undo' | 'message' | 'error', string>>

const day = (key: string) => formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' })

export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, ops, delivery, marketing] = await Promise.all([searchParams, hasMarketingOps(), getDeliveryWorkspace(), getMarketingWorkspace()])
  const mayManage = ops && canManageMarketingAs(profile)
  const asked: View = query.batch ? 'imports' : VIEWS.includes(query.view as View) ? query.view as View : 'sessions'
  // Only Marketing loads files. A typed address of the import view opens the sessions for everybody else.
  const view: View = asked === 'imports' && ops && !mayManage ? 'sessions' : asked
  const integrity = ops && await hasImportIntegrity()
  const files = view === 'imports' && mayManage && integrity
  const ACTIONS = ['create', 'update', 'deactivate', 'none']
  const [listings, unmatched, batches, batch, detail, progress] = ops ? await Promise.all([
    getListings(), getUnmatchedImportCourses(), files ? getImportBatches() : Promise.resolve([]),
    files && query.batch ? getImportBatch(query.batch, MATCHES.includes(query.match as MatchStatus) ? query.match : undefined, Math.max(1, Number(query.page) || 1), 50, { action: ACTIONS.includes(query.act ?? '') ? query.act : undefined, flag: query.flag && query.flag in FLAG_LABELS ? query.flag : undefined }) : Promise.resolve(null),
    files && query.batch && query.row ? getImportRow(query.batch, Number(query.row)) : Promise.resolve(null),
    files && query.batch ? getImportProgress(query.batch) : Promise.resolve({ ready: 0, waiting: 0 }),
  ]) : [{ sessions: [], courses: [] }, new Set<string>(), [], null, null, { ready: 0, waiting: 0 }]

  const now = new Date().getTime()
  const course = new Map(delivery.courses.map((item) => [item.id, item]))
  const listing = new Map(marketing.sessions.map((item) => [item.session_id, item]))
  const discrepancy = new Set(listings.sessions.filter((item) => item.discrepancy_status === 'open').map((item) => item.session_id))
  const lines = delivery.sessions.map((session) => {
    const record = listing.get(session.id)
    const dateKey = sessionDateKey(session)
    const datesDiffer = Boolean(record?.is_live && (record.listed_starts_at === null || Date.parse(record.listed_starts_at) !== Date.parse(session.starts_at)))
    const cls = reconciliationClass({ offering: session.offering_type, status: session.status, publication: session.publication_status, started: Date.parse(session.starts_at) <= now, externalId: record?.docebo_id ?? null, live: Boolean(record?.is_live), discrepancyOpen: discrepancy.has(session.id), datesDiffer, unmatchedImport: unmatched.has(session.course_id) })
    return { session, dateKey, cls, code: course.get(session.course_id)?.code ?? '', title: course.get(session.course_id)?.title ?? 'Unknown course', doceboId: record?.docebo_id ?? null }
  }).sort((a, b) => a.session.starts_at.localeCompare(b.session.starts_at) || a.session.session_number - b.session.session_number)

  const cls = RECONCILIATION_ORDER.includes(query.cls as ReconciliationClass) ? query.cls as ReconciliationClass : query.cls === 'all' ? 'all' : 'work'
  const needle = (query.q ?? '').trim().toLowerCase()
  const wanted = (line: (typeof lines)[number]) => (cls === 'all' || (cls === 'work' ? RECONCILIATION_WORK.includes(line.cls) : line.cls === cls))
    && (!needle || [displaySessionNumber(line.session.session_number), line.code, line.title, line.doceboId].some((value) => value?.toLowerCase().includes(needle)))
  const matching = lines.filter(wanted)
  const count = (key: ReconciliationClass) => lines.filter((line) => line.cls === key).length
  const work = lines.filter((line) => RECONCILIATION_WORK.includes(line.cls)).length
  const place: Query = { view: view === 'sessions' ? undefined : view, q: query.q, cls: query.cls, sort: query.sort, dir: query.dir, page: query.page }
  const tabs = <nav className="month-tabs" aria-label="Reconciliation views">{VIEWS.filter((key) => key !== 'imports' || mayManage || !ops).map((key) => <Link key={key} className={key === view ? 'active' : ''} aria-current={key === view ? 'true' : undefined} href={listHref(PATH, { view: key === 'sessions' ? undefined : key, cls: key === 'imports' ? undefined : query.cls })}>{VIEW_LABELS[key]}</Link>)}</nav>
  const summary = <nav className="summary-line" aria-label="Sessions by class">
    <Link href={listHref(PATH, { view: place.view, sort: query.sort, dir: query.dir })} className={`summary-item${cls === 'work' ? ' summary-item-active' : ''}${work === 0 ? ' summary-item-empty' : ''}`} aria-current={cls === 'work' ? 'true' : undefined} scroll={false}><strong>{work}</strong> to work on</Link>
    {RECONCILIATION_ORDER.map((key) => { const value = count(key); return <Link key={key} href={listHref(PATH, { view: place.view, cls: key, sort: query.sort, dir: query.dir })} className={`summary-item${cls === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : ''}`} aria-current={cls === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {RECONCILIATION_LABELS[key].toLowerCase()}</Link> })}
  </nav>
  // Each view has its own columns, so a change of view starts with the usual order again.
  const state = view === 'courses' ? readListState(query, COURSE_COLUMNS, { sort: 'sessions', dir: 'desc' }) : readListState(query, COLUMNS, { sort: 'starts', dir: 'asc' })
  const sortProps = { path: PATH, query: place, state: state as ListState<string> }
  const filters = <AutoFilters path={PATH} keep={{ view: place.view }} label="Find sessions">
    <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Session, course, Docebo ID" /></label>
    <label className="field"><span>Class</span><select name="cls" defaultValue={cls === 'work' ? '' : cls}><option value="">To work on</option><option value="all">All sessions</option>{RECONCILIATION_ORDER.map((key) => <option key={key} value={key}>{RECONCILIATION_LABELS[key]}</option>)}</select></label>
    <SortSelect state={state} usual={view === 'courses' ? 'sessions.desc' : 'starts.asc'} choices={view === 'courses' ? COURSE_ORDERS : ORDERS} />
    {needle || query.cls ? <Link className="button button-secondary" href={listHref(PATH, { view: place.view })}>Reset</Link> : null}
  </AutoFilters>
  const intro = 'Every session of the calendar in one class. A session without a Docebo record counts as a missing listing only when it is public, published and still to come. Nothing here creates a task or changes a webshop.'

  let content
  if (view === 'sessions') {
    const page = pageRows(sortRows(matching, (line) => state.sort === 'session' ? line.session.session_number : state.sort === 'course' ? line.title : state.sort === 'class' ? RECONCILIATION_ORDER.indexOf(line.cls) : line.session.starts_at, state.dir), state.page)
    content = <section className="workspace-section" aria-labelledby="reconcile-title">
      <div className="section-heading"><div><h2 id="reconcile-title">Sessions against the webshop record</h2><p>{intro}</p></div>{tabs}</div>
      {summary}{filters}
      {page.total === 0 ? <EmptyState>No session matches this view.</EmptyState> : <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Sessions by reconciliation class"><thead><tr><SortHeader {...sortProps} column="session" kind="number">Session</SortHeader><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="starts" kind="due">Starts</SortHeader><th scope="col">Docebo ID</th><SortHeader {...sortProps} column="class" kind="due">Class</SortHeader><th scope="col">Next step</th></tr></thead><tbody>{page.rows.map((line) => <tr key={line.session.id}>
        <td data-label="Session"><Link className="code table-link" href={`/training/sessions/${line.session.id}`}>{displaySessionNumber(line.session.session_number)}</Link></td>
        <td data-label="Course"><span className="cell-title">{line.title}</span><span className="cell-subtitle">{line.code}</span></td><td data-label="Starts">{day(line.dateKey)}</td>
        <td data-label="Docebo ID">{line.doceboId ? <span className="code">{line.doceboId}</span> : <span className="muted">None</span>}</td>
        <td data-label="Class"><span className={`workflow-status status-${CLASS_STATUS[line.cls]}`}>{RECONCILIATION_LABELS[line.cls]}</span></td>
        <td data-label="Next step">{line.cls === 'missing_listing' || line.cls === 'pending_publication' ? <Link className="table-link" href={`/marketing?tab=webshop&q=${displaySessionNumber(line.session.session_number)}`}>Record the listing</Link>
          : line.cls === 'awaiting_matching' ? <Link className="table-link" href={listHref(PATH, { view: 'imports' })}>Review the import rows</Link>
          : line.cls === 'publication_discrepancy' || line.cls === 'removal_required' ? <Link className="table-link" href={`/marketing/verification?q=${displaySessionNumber(line.session.session_number)}`}>Open the verification</Link>
          : <span className="muted">None</span>}</td>
      </tr>)}</tbody></table></div>}
      <Pager path={PATH} query={place} page={page} noun="sessions" />
    </section>
  } else if (view === 'courses') {
    const groups = new Map<string, { code: string; title: string; counts: Partial<Record<ReconciliationClass, number>>; total: number }>()
    for (const line of matching) {
      const group = groups.get(line.session.course_id) ?? { code: line.code, title: line.title, counts: {}, total: 0 }
      group.counts[line.cls] = (group.counts[line.cls] ?? 0) + 1
      group.total += 1
      groups.set(line.session.course_id, group)
    }
    const page = pageRows(sortRows([...groups.values()].sort((a, b) => a.title.localeCompare(b.title)), (group) => state.sort === 'course' ? group.title : group.total, state.dir), state.page)
    content = <section className="workspace-section" aria-labelledby="reconcile-title">
      <div className="section-heading"><div><h2 id="reconcile-title">Sessions grouped by course</h2><p>One line per course in place of one task per session. Load the Docebo export to record many listings in one step.</p></div>{tabs}</div>
      {summary}{filters}
      {page.total === 0 ? <EmptyState>No course matches this view.</EmptyState> : <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Courses by reconciliation class"><thead><tr><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="sessions" kind="number">Sessions</SortHeader><th scope="col">Classes</th><th scope="col">Open</th></tr></thead><tbody>{page.rows.map((group) => <tr key={group.code + group.title}>
        <td data-label="Course"><span className="cell-title">{group.title}</span><span className="cell-subtitle">{group.code}</span></td><td data-label="Sessions">{group.total}</td>
        <td data-label="Classes">{RECONCILIATION_ORDER.filter((key) => group.counts[key]).map((key) => <span className="cell-subtitle" key={key}>{group.counts[key]} {RECONCILIATION_LABELS[key].toLowerCase()}</span>)}</td>
        <td data-label="Open"><Link className="table-link" href={listHref(PATH, { q: group.code, cls: query.cls })}>Sessions of this course</Link></td>
      </tr>)}</tbody></table></div>}
      <Pager path={PATH} query={place} page={page} noun="courses" />
    </section>
  } else if (!ops) {
    content = <><section className="workspace-section"><div className="section-heading"><div><h2>Import files</h2><p>Load a PIMCore product export first, then a Docebo session export.</p></div>{tabs}</div></section><PendingDatabase what="Reading export files, the row review and the import history need new tables." /></>
  } else if (!integrity) {
    content = <><section className="workspace-section"><div className="section-heading"><div><h2>Import files</h2><p>Load a PIMCore product export first, then a Docebo session export.</p></div>{tabs}</div></section><PendingDatabase what="Reading and recording files is switched off until the import checks are in the database: three-state publication, partial verification and decisions on conflicting rows." /></>
  } else {
    const uploading = query.upload === 'pimcore_products' || query.upload === 'docebo_sessions' ? query.upload as ImportKind : null
    const matchFilter = MATCHES.includes(query.match as MatchStatus) ? query.match as MatchStatus : ''
    const summary = batch?.batch.summary ?? {}
    const rejected = (['unmatched', 'ambiguous', 'duplicate', 'invalid'] as MatchStatus[]).reduce((sum, key) => sum + (summary[key] ?? 0), 0)
    const batchQuery: Query = batch ? { batch: batch.batch.id, match: matchFilter || undefined, act: query.act, flag: query.flag, page: query.page } : {}
    const batchPath = batch ? listHref(PATH, batchQuery) : PATH
    const pages = batch ? Math.max(1, Math.ceil(batch.total / 50)) : 1
    const current = Math.min(Math.max(1, Number(query.page) || 1), pages)
    const open = batch && batch.batch.status !== 'reverted'
    const ready = (row: ImportBatchRow) => !row.applied && !row.stale && (row.match_status === 'matched' || row.match_status === 'deactivation' || ((row.match_status === 'review' || row.match_status === 'ambiguous') && (row.resolution === 'confirm_mapping' || row.resolution === 'select_record')))
    const proposed = (row: ImportBatchRow) => (row.changes ?? []).filter((change) => change.imported !== null && change.action !== 'compare' && change.action !== 'keep' && change.imported !== change.existing)
    const decisionLabel: Record<string, string> = { confirm_mapping: 'Mapping confirmed', select_record: 'Portal record chosen', keep_portal: 'Portal record kept', reject_match: 'Match rejected' }
    content = <>
      <section className="workspace-section" aria-labelledby="import-title">
        <div className="section-heading"><div><h2 id="import-title">Import files</h2><p>Step 1: load the PIMCore product export, so that every course has its product. Step 2: load the Docebo session export. A file is read and compared first. Nothing is recorded until you choose the rows and press Record.</p></div>{tabs}</div>
        <div className="row-actions">
          <Link className="button" href={listHref(PATH, { view: 'imports', upload: 'pimcore_products' })} scroll={false}>1. Load PIMCore products</Link>
          <Link className="button button-secondary" href={listHref(PATH, { view: 'imports', upload: 'docebo_sessions' })} scroll={false}>2. Load Docebo sessions</Link>
          <a className="button button-quiet" href={`${PATH}/file?template=pimcore_products`}>PIMCore template</a><a className="button button-quiet" href={`${PATH}/file?template=docebo_sessions`}>Docebo template</a>
        </div>
        {uploading ? <div className="setup-form"><div className="section-heading"><h3>Load {IMPORT_KIND_LABELS[uploading]}</h3><Link className="button button-quiet button-small" href={listHref(PATH, { view: 'imports' })}>Cancel</Link></div>
          <ActionForm name={`import-${uploading}`} action={uploadImportAction} className="workflow-form" aria-label={`Load ${IMPORT_KIND_LABELS[uploading]}`}><input type="hidden" name="return_to" value={listHref(PATH, { view: 'imports', upload: uploading })} /><input type="hidden" name="kind" value={uploading} />
            <label className="field"><span>CSV file <small>up to 5 MB and {MAX_IMPORT_ROWS.toLocaleString('en')} rows. In Excel choose Save as, CSV UTF-8.</small></span><input name="file" type="file" accept=".csv,text/csv,text/plain" required /></label>
            <p className="muted">Columns the import looks for: {IMPORT_FIELDS[uploading].map((field) => `${field.label}${field.required ? '' : ' (optional)'}`).join(', ')}.</p>
            <p className="muted">An empty cell counts as unknown. An empty publication cell never switches a live record off, and a row without a start time leaves the start time unverified.</p>
            <details className="form-more"><summary>My file uses other column names</summary><div className="field-grid field-grid-three">{IMPORT_FIELDS[uploading].map((field) => <label className="field" key={field.key}><span>{field.label} <small>column name in your file</small></span><input name={`column_${field.key}`} maxLength={80} placeholder={field.aliases[0]} /></label>)}</div></details>
            <SubmitButton pendingLabel="Reading…">Read file</SubmitButton></ActionForm></div> : null}
      </section>

      {batch && detail ? <section className="workspace-section" aria-labelledby="row-title">
        <div className="section-heading"><div><h2 id="row-title">Row {detail.row_number} of {displayBatchNumber(batch.batch.batch_number)}, field by field</h2>
          <p><span className={`workflow-status status-${MATCH_CLASS[detail.match_status]}`}>{MATCH_LABELS[detail.match_status]}</span> {detail.message}</p></div>
          <Link className="button button-quiet button-small" href={batchPath} scroll={false}>Close</Link></div>
        {(detail.changes ?? []).length ? <div className="table-wrap"><table className="stack-table"><caption className="sr-only">Portal value and file value of each field</caption><thead><tr><th scope="col">Field</th><th scope="col">Portal record</th><th scope="col">File</th><th scope="col">On recording</th><th scope="col">Check</th><th scope="col">Risk</th></tr></thead><tbody>{(detail.changes ?? []).map((change) => <tr key={change.field}>
          <th scope="row" data-label="Field">{VERIFICATION_FIELD_LABELS[change.field] ?? change.field}</th>
          <td data-label="Portal record">{change.existing ?? <span className="muted">Nothing on record</span>}</td>
          <td data-label="File">{change.imported ?? <span className="muted">Not in the file</span>}</td>
          <td data-label="On recording">{change.result === 'conflict' && change.action !== 'compare' ? 'Waits for your decision' : CHANGE_ACTION_LABELS[change.action]}</td>
          <td data-label="Check">{change.result === 'conflict' ? <span className="cell-urgent">{CHANGE_RESULT_LABELS[change.result]}</span> : CHANGE_RESULT_LABELS[change.result]}</td>
          <td data-label="Risk">{change.risk === 'high' ? 'High' : change.risk === 'medium' ? 'Medium' : 'Low'}</td></tr>)}</tbody></table></div> : <p className="muted">This row was not compared field by field.</p>}
        <p className="muted">Confirmed by the file: {(detail.verified_fields ?? []).map((field) => VERIFICATION_FIELD_LABELS[field]).join(', ') || 'nothing'}. Stays unverified: {(detail.unverified_fields ?? []).map((field) => VERIFICATION_FIELD_LABELS[field]).join(', ') || 'nothing'}.</p>
        {detail.resolution ? <p>{decisionLabel[detail.resolution]} on {manilaTime(detail.resolved_at)}. Reason: {detail.resolution_reason}</p> : null}
        {open && !detail.applied && (detail.match_status === 'review' || detail.match_status === 'ambiguous') ? <ActionForm name="import-resolve" action={resolveImportRowAction} className="workflow-form" aria-label={`Decide row ${detail.row_number}`}>
          <input type="hidden" name="return_to" value={listHref(PATH, { ...batchQuery, row: String(detail.id) })} /><input type="hidden" name="row_id" value={detail.id} />
          <fieldset className="field"><legend>Your decision</legend>
            {detail.match_status === 'review' ? <label className="check"><input type="radio" name="resolution" value="confirm_mapping" required /> <span>Confirm the mapping. The file values are recorded when you record this row, and they replace the portal identifier.</span></label> : null}
            {detail.match_status === 'ambiguous' && detail.candidates?.length ? <><label className="check"><input type="radio" name="resolution" value="select_record" required /> <span>Choose the portal record this row belongs to.</span></label>
              <label className="field"><span>Portal record</span><select name="target" defaultValue=""><option value="">Choose</option>{detail.candidates.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label></> : null}
            <label className="check"><input type="radio" name="resolution" value="keep_portal" required /> <span>Keep the portal information. Nothing from this row is recorded.</span></label>
            <label className="check"><input type="radio" name="resolution" value="reject_match" required /> <span>Reject the match. This row does not belong to this portal record.</span></label>
          </fieldset>
          <label className="field"><span>Reason <small>kept in the audit trail</small></span><textarea name="reason" required minLength={3} maxLength={500} rows={2} /></label>
          <SubmitButton pendingLabel="Saving…">Record the decision</SubmitButton></ActionForm> : null}
      </section> : null}

      {batch ? <section className="workspace-section" aria-labelledby="batch-title">
        <div className="section-heading"><div><h2 id="batch-title">{displayBatchNumber(batch.batch.batch_number)} · {IMPORT_KIND_LABELS[batch.batch.kind]}</h2>
          <p>{batch.batch.file_name} · {batch.batch.total_rows} {batch.batch.total_rows === 1 ? 'row' : 'rows'} · read {manilaTime(batch.batch.created_at)} · {batch.batch.status === 'previewed' ? 'not recorded yet' : batch.batch.status === 'applied' ? `recorded ${manilaTime(batch.batch.applied_at)}` : `rolled back ${manilaTime(batch.batch.reverted_at)}`}</p></div>
          <div className="row-actions">
            {batch.batch.status === 'applied' && query.undo !== '1' ? <Link className="button button-secondary" href={listHref(PATH, { ...batchQuery, undo: '1' })} scroll={false}>Roll back this import</Link> : null}
            {rejected ? <a className="button button-secondary" href={`${PATH}/file?rejected=${batch.batch.id}`}>Download {rejected} rows not recorded</a> : null}
          </div></div>
        {batch.batch.status === 'applied' && query.undo === '1' ? <div className="setup-form"><h3>Roll back {displayBatchNumber(batch.batch.batch_number)}?</h3>
          <p>Each record this import wrote goes back to what the portal held before. A record that changed after the import stays as it is. To record the file again, load the file again.</p>
          <ActionForm name="import-revert" action={importBatchAction} aria-label="Roll back import"><input type="hidden" name="return_to" value={batchPath} /><input type="hidden" name="batch_id" value={batch.batch.id} />
            <div className="row-actions"><SubmitButton name="step" value="revert" pendingLabel="Rolling back…">Yes, roll back</SubmitButton><Link className="button button-quiet" href={batchPath} scroll={false}>Keep the import</Link></div></ActionForm></div> : null}
        <dl className="summary-line" aria-label="Preview summary">{SUMMARY_KEYS.map((key) => <div key={key} className={`summary-item${(summary[key] ?? 0) === 0 ? ' summary-item-empty' : ''}`}><dt>{SUMMARY_LABELS[key]}</dt><dd><strong>{summary[key] ?? (key === 'total' ? batch.batch.total_rows : 0)}</strong></dd></div>)}</dl>
        <nav className="summary-line" aria-label="Rows by result">
          <Link href={listHref(PATH, { batch: batch.batch.id })} className={`summary-item${matchFilter || query.act || query.flag ? '' : ' summary-item-active'}`} scroll={false}><strong>{batch.batch.total_rows}</strong> rows</Link>
          {MATCHES.map((key) => { const value = summary[key] ?? 0; return <Link key={key} href={listHref(PATH, { batch: batch.batch.id, match: key })} className={`summary-item${matchFilter === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : ''}`} aria-current={matchFilter === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {key === 'invalid' && value !== 1 ? 'rows not usable' : MATCH_LABELS[key].toLowerCase()}</Link> })}
        </nav>
        <AutoFilters path={PATH} keep={{ batch: batch.batch.id, match: matchFilter || undefined }} label="Filter rows">
          <label className="field"><span>Proposed action</span><select name="act" defaultValue={query.act ?? ''}><option value="">Any</option><option value="create">New record</option><option value="update">Update</option><option value="deactivate">Deactivation</option><option value="none">No change</option></select></label>
          <label className="field"><span>Finding</span><select name="flag" defaultValue={query.flag ?? ''}><option value="">Any</option>{(Object.keys(FLAG_LABELS) as RowFlag[]).map((key) => <option key={key} value={key}>{FLAG_LABELS[key]}</option>)}</select></label>
        </AutoFilters>
        {batch.rows.length === 0 ? <EmptyState>No row in this view.</EmptyState> : <ActionForm name="import-apply" action={importBatchAction} aria-label="Record rows"><input type="hidden" name="return_to" value={batchPath} /><input type="hidden" name="batch_id" value={batch.batch.id} />
          <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Rows of the file"><thead><tr>{open ? <th scope="col">Tick</th> : null}<th scope="col">Row</th><th scope="col">External ID</th><th scope="col">Proposed change</th><th scope="col">Result</th><th scope="col">Message</th><th scope="col">Detail</th></tr></thead><tbody>{batch.rows.map((row) => <tr key={row.id}>
            {open ? <td data-label="Tick">{ready(row) ? <input type="checkbox" name="row" value={row.id} aria-label={`Tick row ${row.row_number}`} /> : <span className="muted">{row.applied ? 'Recorded' : '—'}</span>}</td> : null}
            <td data-label="Row">{row.row_number}</td><td data-label="External ID">{row.external_id ? <span className="code">{row.external_id}</span> : <span className="muted">None</span>}</td>
            <td data-label="Proposed change">{row.match_status === 'unchanged' ? <span className="muted">No change</span> : proposed(row).length ? proposed(row).map((change) => <span className="cell-subtitle" key={change.field}>{VERIFICATION_FIELD_LABELS[change.field] ?? change.field}: {change.existing ?? 'nothing'} → {change.action === 'switch_off' ? 'not live' : change.imported}</span>)
              : row.changes?.length ? <span className="muted">No change</span> : Object.entries(row.payload).filter(([, value]) => value !== null && value !== '').map(([key, value]) => <span className="cell-subtitle" key={key}>{key.replace(/_/g, ' ')}: {String(value)}</span>)}
              {row.flags.length ? <span className="cell-subtitle">{row.flags.map((flag) => FLAG_LABELS[flag] ?? flag).join(', ')}</span> : null}</td>
            <td data-label="Result"><span className={`workflow-status status-${MATCH_CLASS[row.match_status]}`}>{MATCH_LABELS[row.match_status]}</span>{row.applied ? <span className="cell-subtitle">Recorded{row.revert_note ? `. ${row.revert_note}` : ''}</span> : null}{row.stale ? <span className="cell-subtitle cell-urgent">Out of date</span> : null}{row.resolution ? <span className="cell-subtitle">{decisionLabel[row.resolution]}</span> : null}</td>
            <td data-label="Message">{row.message ?? <span className="muted">—</span>}</td>
            <td data-label="Detail">{row.changes?.length || row.candidates?.length ? <Link className="table-link" href={listHref(PATH, { ...batchQuery, row: String(row.id) })} scroll={false} aria-label={`${!row.applied && !row.resolution && (row.match_status === 'review' || (row.match_status === 'ambiguous' && row.candidates?.length)) ? 'Decide' : 'Compare'} row ${row.row_number}`}>{!row.applied && !row.resolution && (row.match_status === 'review' || (row.match_status === 'ambiguous' && row.candidates?.length)) ? 'Decide' : 'Compare'}</Link> : <span className="muted">—</span>}</td></tr>)}</tbody></table></div>
          {open && progress.ready + progress.waiting === 0 ? <p className="muted">Nothing is left to record from this file.</p> : null}
          {open && progress.ready + progress.waiting > 0 ? <div className="row-actions">
            {(summary.deactivation ?? 0) > 0 ? <label className="check"><input type="checkbox" name="confirm_deactivations" value="yes" /> <span>I confirm: switch off the live records this file shows as not published ({summary.deactivation}).</span></label> : null}
            <SubmitButton name="step" value="apply_ticked" pendingLabel="Recording…">Record ticked rows</SubmitButton>
            <SubmitButton className="button-secondary" name="step" value="apply" pendingLabel="Recording…">Record all ready rows</SubmitButton>
            <span className="muted">Rows that wait for a decision, and deactivations without the confirmation, are left out.</span>
          </div> : null}
        </ActionForm>}
        <Pager path={PATH} query={{ batch: batch.batch.id, match: matchFilter || undefined, act: query.act, flag: query.flag }} page={{ rows: batch.rows, total: batch.total, page: current, pages, from: batch.total ? (current - 1) * 50 + 1 : 0, to: Math.min(batch.total, current * 50) }} noun="rows" />
      </section> : null}

      <section className="workspace-section" aria-labelledby="history-title">
        <div className="section-heading"><div><h2 id="history-title">Import history</h2><p>The latest 30 files. Loading the same file again changes nothing: rows already on record are skipped.</p></div></div>
        {batches.length === 0 ? <EmptyState>No file has been loaded yet.</EmptyState> : <SortTable name="import-files" label="Loaded files" className="stack-table" columns={[{ label: 'Import', sort: 'import', kind: 'date' }, { label: 'File', sort: 'file' }, { label: 'Read', sort: 'read', kind: 'date' }, { label: 'Rows', sort: 'rows', kind: 'number' }, { label: 'Status', sort: 'status' }]} usual="import.desc" rows={batches.map((item) => ({ id: item.id, sort: { import: item.batch_number, file: item.file_name, read: item.created_at, rows: item.total_rows, status: item.status }, row: (<tr>
          <td data-label="Import"><Link className="code table-link" href={listHref(PATH, { batch: item.id })}>{displayBatchNumber(item.batch_number)}</Link><span className="cell-subtitle">{IMPORT_KIND_LABELS[item.kind]}</span></td>
          <td data-label="File">{item.file_name}</td><td data-label="Read">{manilaTime(item.created_at)}</td>
          <td data-label="Rows">{item.total_rows}<span className="cell-subtitle">{item.status === 'previewed' ? `${item.summary.matched ?? 0} ready` : `${item.recorded_rows ?? 0} ${item.status === 'applied' ? 'recorded' : 'rolled back'}`}, {item.summary.unchanged ?? 0} already on record, {(item.summary.review ?? 0) + (item.summary.deactivation ?? 0)} for a decision, {(item.summary.unmatched ?? 0) + (item.summary.ambiguous ?? 0) + (item.summary.duplicate ?? 0) + (item.summary.invalid ?? 0)} not recorded</span></td>
          <td data-label="Status">{item.status === 'previewed' ? 'Read, not recorded' : item.status === 'applied' ? 'Recorded' : 'Rolled back'}</td></tr>) }))} />}
      </section>
    </>
  }

  return (
    <MarketingFrame profile={profile} active={view === 'imports' ? 'imports' : 'reconciliation'} ops={ops} title="Webshop reconciliation" lead="The training calendar against what is on record for Docebo and PIMCore, and the export files that fill the gaps." message={query.message} error={query.error}>
      {content}
    </MarketingFrame>
  )
}
