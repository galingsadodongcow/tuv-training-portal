import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager } from '@/components/ui/ListParts'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatCalendarDay, sessionDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber } from '@/features/delivery/rules'
import { IMPORT_FIELDS, IMPORT_KIND_LABELS, MATCH_LABELS, MAX_IMPORT_ROWS, type ImportKind, type MatchStatus } from '@/features/marketing/importing'
import { MarketingFrame, manilaTime } from '@/features/marketing/MarketingFrame'
import { PendingDatabase } from '@/features/marketing/MarketingNav'
import { importBatchAction, uploadImportAction } from '@/features/marketing/opsActions'
import { getImportBatch, getImportBatches, getListings, getUnmatchedImportCourses, hasMarketingOps } from '@/features/marketing/opsQueries'
import { displayBatchNumber } from '@/features/marketing/opsTypes'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { RECONCILIATION_LABELS, RECONCILIATION_ORDER, RECONCILIATION_WORK, reconciliationClass, type ReconciliationClass } from '@/features/marketing/reconcile'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows } from '@/lib/listState'
import { canManageMarketingAs } from '@/lib/permissions'

export const metadata = { title: 'Webshop reconciliation' }

const PATH = '/marketing/reconciliation'
const VIEWS = ['sessions', 'courses', 'imports'] as const
type View = (typeof VIEWS)[number]
const VIEW_LABELS: Record<View, string> = { sessions: 'Sessions', courses: 'By course', imports: 'Import files' }
const CLASS_STATUS: Record<ReconciliationClass, string> = { removal_required: 'rejected', publication_discrepancy: 'rejected', awaiting_matching: 'pending', missing_listing: 'pending', pending_publication: 'pending', published_public: 'active', unpublished_public: 'draft', private: 'draft', internal: 'draft', cancelled: 'cancelled', completed: 'completed' }
const MATCHES: MatchStatus[] = ['matched', 'unchanged', 'unmatched', 'ambiguous', 'duplicate', 'invalid']
const MATCH_CLASS: Record<MatchStatus, string> = { matched: 'active', unchanged: 'completed', unmatched: 'pending', ambiguous: 'pending', duplicate: 'draft', invalid: 'rejected' }

type Query = Partial<Record<'view' | 'q' | 'cls' | 'page' | 'batch' | 'match' | 'upload' | 'message' | 'error', string>>

const day = (key: string) => formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' })

export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, ops, delivery, marketing] = await Promise.all([searchParams, hasMarketingOps(), getDeliveryWorkspace(), getMarketingWorkspace()])
  const mayManage = ops && canManageMarketingAs(profile)
  const view: View = query.batch ? 'imports' : VIEWS.includes(query.view as View) ? query.view as View : 'sessions'
  const [listings, unmatched, batches, batch] = ops ? await Promise.all([
    getListings(), getUnmatchedImportCourses(), view === 'imports' && mayManage ? getImportBatches() : Promise.resolve([]),
    view === 'imports' && mayManage && query.batch ? getImportBatch(query.batch, MATCHES.includes(query.match as MatchStatus) ? query.match : undefined, Math.max(1, Number(query.page) || 1), 50) : Promise.resolve(null),
  ]) : [{ sessions: [], courses: [] }, new Set<string>(), [], null]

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
  const place: Query = { view: view === 'sessions' ? undefined : view, q: query.q, cls: query.cls, page: query.page }
  const tabs = <nav className="month-tabs" aria-label="Reconciliation views">{VIEWS.filter((key) => key !== 'imports' || mayManage || !ops).map((key) => <Link key={key} className={key === view ? 'active' : ''} aria-current={key === view ? 'true' : undefined} href={listHref(PATH, { view: key === 'sessions' ? undefined : key, cls: key === 'imports' ? undefined : query.cls })}>{VIEW_LABELS[key]}</Link>)}</nav>
  const summary = <nav className="summary-line" aria-label="Sessions by class">
    <Link href={listHref(PATH, { view: place.view })} className={`summary-item${cls === 'work' ? ' summary-item-active' : ''}${work === 0 ? ' summary-item-empty' : ''}`} aria-current={cls === 'work' ? 'true' : undefined} scroll={false}><strong>{work}</strong> to work on</Link>
    {RECONCILIATION_ORDER.map((key) => { const value = count(key); return <Link key={key} href={listHref(PATH, { view: place.view, cls: key })} className={`summary-item${cls === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : ''}`} aria-current={cls === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {RECONCILIATION_LABELS[key].toLowerCase()}</Link> })}
  </nav>
  const filters = <AutoFilters path={PATH} keep={{ view: place.view }} label="Find sessions">
    <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Session, course, Docebo ID" /></label>
    <label className="field"><span>Class</span><select name="cls" defaultValue={cls === 'work' ? '' : cls}><option value="">To work on</option><option value="all">All sessions</option>{RECONCILIATION_ORDER.map((key) => <option key={key} value={key}>{RECONCILIATION_LABELS[key]}</option>)}</select></label>
    {needle || query.cls ? <Link className="button button-secondary" href={listHref(PATH, { view: place.view })}>Reset</Link> : null}
  </AutoFilters>
  const intro = 'Every session of the calendar in one class. A session without a Docebo record counts as a missing listing only when it is public, published and still to come. Nothing here creates a task or changes a webshop.'

  let content
  if (view === 'sessions') {
    const page = pageRows(matching, Math.max(1, Number(query.page) || 1))
    content = <section className="workspace-section" aria-labelledby="reconcile-title">
      <div className="section-heading"><div><h2 id="reconcile-title">Sessions against the webshop record</h2><p>{intro}</p></div>{tabs}</div>
      {summary}{filters}
      {page.total === 0 ? <EmptyState>No session matches this view.</EmptyState> : <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr><th scope="col">Session</th><th scope="col">Course</th><th scope="col">Starts</th><th scope="col">Docebo ID</th><th scope="col">Class</th><th scope="col">Next step</th></tr></thead><tbody>{page.rows.map((line) => <tr key={line.session.id}>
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
    const page = pageRows([...groups.values()].sort((a, b) => b.total - a.total || a.title.localeCompare(b.title)), Math.max(1, Number(query.page) || 1))
    content = <section className="workspace-section" aria-labelledby="reconcile-title">
      <div className="section-heading"><div><h2 id="reconcile-title">Sessions grouped by course</h2><p>One line per course in place of one task per session. Load the Docebo export to record many listings in one step.</p></div>{tabs}</div>
      {summary}{filters}
      {page.total === 0 ? <EmptyState>No course matches this view.</EmptyState> : <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr><th scope="col">Course</th><th scope="col">Sessions</th><th scope="col">Classes</th><th scope="col">Open</th></tr></thead><tbody>{page.rows.map((group) => <tr key={group.code + group.title}>
        <td data-label="Course"><span className="cell-title">{group.title}</span><span className="cell-subtitle">{group.code}</span></td><td data-label="Sessions">{group.total}</td>
        <td data-label="Classes">{RECONCILIATION_ORDER.filter((key) => group.counts[key]).map((key) => <span className="cell-subtitle" key={key}>{group.counts[key]} {RECONCILIATION_LABELS[key].toLowerCase()}</span>)}</td>
        <td data-label="Open"><Link className="table-link" href={listHref(PATH, { q: group.code, cls: query.cls })}>Sessions of this course</Link></td>
      </tr>)}</tbody></table></div>}
      <Pager path={PATH} query={place} page={page} noun="courses" />
    </section>
  } else if (!ops) {
    content = <><section className="workspace-section"><div className="section-heading"><div><h2>Import files</h2><p>Load a Pimcore product export first, then a Docebo session export.</p></div>{tabs}</div></section><PendingDatabase what="Reading export files, the row review and the import history need new tables." /></>
  } else {
    const uploading = query.upload === 'pimcore_products' || query.upload === 'docebo_sessions' ? query.upload as ImportKind : null
    const matchFilter = MATCHES.includes(query.match as MatchStatus) ? query.match as MatchStatus : ''
    const rejected = batch ? (['unmatched', 'ambiguous', 'duplicate', 'invalid'] as MatchStatus[]).reduce((sum, key) => sum + (batch.batch.summary[key] ?? 0), 0) : 0
    const batchPath = batch ? listHref(PATH, { batch: batch.batch.id }) : PATH
    const pages = batch ? Math.max(1, Math.ceil(batch.total / 50)) : 1
    const current = Math.min(Math.max(1, Number(query.page) || 1), pages)
    content = <>
      <section className="workspace-section" aria-labelledby="import-title">
        <div className="section-heading"><div><h2 id="import-title">Import files</h2><p>Step 1: load the Pimcore product export, so that every course has its product. Step 2: load the Docebo session export. A file is read and matched first. Nothing is recorded until you press Record.</p></div>{tabs}</div>
        <div className="row-actions">
          <Link className="button" href={listHref(PATH, { view: 'imports', upload: 'pimcore_products' })} scroll={false}>1. Load Pimcore products</Link>
          <Link className="button button-secondary" href={listHref(PATH, { view: 'imports', upload: 'docebo_sessions' })} scroll={false}>2. Load Docebo sessions</Link>
          <a className="button button-quiet" href={`${PATH}/file?template=pimcore_products`}>Pimcore template</a><a className="button button-quiet" href={`${PATH}/file?template=docebo_sessions`}>Docebo template</a>
        </div>
        {uploading ? <div className="setup-form"><div className="section-heading"><h3>Load {IMPORT_KIND_LABELS[uploading]}</h3><Link className="button button-quiet button-small" href={listHref(PATH, { view: 'imports' })}>Cancel</Link></div>
          <ActionForm name={`import-${uploading}`} action={uploadImportAction} className="workflow-form" aria-label={`Load ${IMPORT_KIND_LABELS[uploading]}`}><input type="hidden" name="return_to" value={listHref(PATH, { view: 'imports', upload: uploading })} /><input type="hidden" name="kind" value={uploading} />
            <label className="field"><span>CSV file <small>up to 5 MB and {MAX_IMPORT_ROWS.toLocaleString('en')} rows. In Excel choose Save as, CSV UTF-8.</small></span><input name="file" type="file" accept=".csv,text/csv,text/plain" required /></label>
            <p className="muted">Columns the import looks for: {IMPORT_FIELDS[uploading].map((field) => `${field.label}${field.required ? '' : ' (optional)'}`).join(', ')}.</p>
            <details className="td-more-filters"><summary>My file uses other column names</summary><div className="field-grid field-grid-three">{IMPORT_FIELDS[uploading].map((field) => <label className="field" key={field.key}><span>{field.label} <small>column name in your file</small></span><input name={`column_${field.key}`} maxLength={80} placeholder={field.aliases[0]} /></label>)}</div></details>
            <SubmitButton pendingLabel="Reading…">Read file</SubmitButton></ActionForm></div> : null}
      </section>

      {batch ? <section className="workspace-section" aria-labelledby="batch-title">
        <div className="section-heading"><div><h2 id="batch-title">{displayBatchNumber(batch.batch.batch_number)} · {IMPORT_KIND_LABELS[batch.batch.kind]}</h2>
          <p>{batch.batch.file_name} · {batch.batch.total_rows} {batch.batch.total_rows === 1 ? 'row' : 'rows'} · read {manilaTime(batch.batch.created_at)} · {batch.batch.status === 'previewed' ? 'not recorded yet' : batch.batch.status === 'applied' ? `recorded ${manilaTime(batch.batch.applied_at)}` : `rolled back ${manilaTime(batch.batch.reverted_at)}`}</p></div>
          <div className="row-actions">
            {batch.batch.status === 'previewed' && (batch.batch.summary.matched ?? 0) > 0 ? <ActionForm name="import-apply" action={importBatchAction} aria-label="Record matched rows"><input type="hidden" name="return_to" value={batchPath} /><input type="hidden" name="batch_id" value={batch.batch.id} /><SubmitButton name="step" value="apply">Record {batch.batch.summary.matched} matched {batch.batch.summary.matched === 1 ? 'row' : 'rows'}</SubmitButton></ActionForm> : null}
            {batch.batch.status === 'applied' ? <ActionForm name="import-revert" action={importBatchAction} aria-label="Roll back import"><input type="hidden" name="return_to" value={batchPath} /><input type="hidden" name="batch_id" value={batch.batch.id} /><SubmitButton className="button-secondary" name="step" value="revert">Roll back this import</SubmitButton></ActionForm> : null}
            {rejected ? <a className="button button-secondary" href={`${PATH}/file?rejected=${batch.batch.id}`}>Download {rejected} rows not recorded</a> : null}
          </div></div>
        <nav className="summary-line" aria-label="Rows by result">
          <Link href={batchPath} className={`summary-item${matchFilter ? '' : ' summary-item-active'}`} scroll={false}><strong>{batch.batch.total_rows}</strong> rows</Link>
          {MATCHES.map((key) => { const value = batch.batch.summary[key] ?? 0; return <Link key={key} href={listHref(PATH, { batch: batch.batch.id, match: key })} className={`summary-item${matchFilter === key ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : ''}`} aria-current={matchFilter === key ? 'true' : undefined} scroll={false}><strong>{value}</strong> {MATCH_LABELS[key].toLowerCase()}</Link> })}
        </nav>
        {batch.rows.length === 0 ? <EmptyState>No row in this view.</EmptyState> : <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr><th scope="col">Row</th><th scope="col">External ID</th><th scope="col">File values</th><th scope="col">Result</th><th scope="col">Message</th></tr></thead><tbody>{batch.rows.map((row) => <tr key={row.id}>
          <td data-label="Row">{row.row_number}</td><td data-label="External ID">{row.external_id ? <span className="code">{row.external_id}</span> : <span className="muted">None</span>}</td>
          <td data-label="File values">{Object.entries(row.payload).filter(([, value]) => value !== null && value !== '').map(([key, value]) => <span className="cell-subtitle" key={key}>{key.replace(/_/g, ' ')}: {String(value)}</span>)}</td>
          <td data-label="Result"><span className={`workflow-status status-${MATCH_CLASS[row.match_status]}`}>{MATCH_LABELS[row.match_status]}</span>{row.applied ? <span className="cell-subtitle">Recorded</span> : null}</td>
          <td data-label="Message">{row.message ?? <span className="muted">—</span>}</td></tr>)}</tbody></table></div>}
        <Pager path={PATH} query={{ batch: batch.batch.id, match: matchFilter || undefined }} page={{ rows: batch.rows, total: batch.total, page: current, pages, from: batch.total ? (current - 1) * 50 + 1 : 0, to: Math.min(batch.total, current * 50) }} noun="rows" />
      </section> : null}

      <section className="workspace-section" aria-labelledby="history-title">
        <div className="section-heading"><div><h2 id="history-title">Import history</h2><p>The latest 30 files. Loading the same file again changes nothing: rows already on record are skipped.</p></div></div>
        {batches.length === 0 ? <EmptyState>No file has been loaded yet.</EmptyState> : <div className="table-wrap"><table className="stack-table"><thead><tr><th scope="col">Import</th><th scope="col">File</th><th scope="col">Read</th><th scope="col">Rows</th><th scope="col">Status</th></tr></thead><tbody>{batches.map((item) => <tr key={item.id}>
          <td data-label="Import"><Link className="code table-link" href={listHref(PATH, { batch: item.id })}>{displayBatchNumber(item.batch_number)}</Link><span className="cell-subtitle">{IMPORT_KIND_LABELS[item.kind]}</span></td>
          <td data-label="File">{item.file_name}</td><td data-label="Read">{manilaTime(item.created_at)}</td>
          <td data-label="Rows">{item.total_rows}<span className="cell-subtitle">{item.summary.matched ?? 0} matched, {item.summary.unchanged ?? 0} already on record, {(item.summary.unmatched ?? 0) + (item.summary.ambiguous ?? 0) + (item.summary.duplicate ?? 0) + (item.summary.invalid ?? 0)} not recorded</span></td>
          <td data-label="Status">{item.status === 'previewed' ? 'Read, not recorded' : item.status === 'applied' ? 'Recorded' : 'Rolled back'}</td></tr>)}</tbody></table></div>}
      </section>
    </>
  }

  return (
    <MarketingFrame profile={profile} active="reconciliation" ops={ops} title="Webshop reconciliation" lead="The training calendar against what is on record for Docebo and PIMCore, and the export files that fill the gaps." message={query.message} error={query.error}>
      {content}
    </MarketingFrame>
  )
}
