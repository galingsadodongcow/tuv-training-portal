import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { Notice } from '@/components/ui/Notice'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { MAX_IMPORT_ROWS } from '@/features/marketing/importing'
import { applySetupImportAction, rollbackSetupImportAction, uploadSetupImportAction } from '@/features/setupImports/actions'
import { RECORDABLE, SETUP_FIELDS, SETUP_IMPORT_KINDS, SETUP_IMPORT_LABELS, SETUP_IMPORT_NOTES, SETUP_STATUS_LABELS, setupSummary, type SetupImportKind, type SetupRowStatus } from '@/features/setupImports/definitions'
import { canImportSetup, displaySetupBatch, getSetupBatch, getSetupBatches, hasSetupImports, type SetupBatch } from '@/features/setupImports/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs, canManageTraining } from '@/lib/permissions'

export const metadata = { title: 'Data imports' }

const PATH = '/administration/imports'
type Query = Partial<Record<'kind' | 'batch' | 'show' | 'message' | 'error', string>>

const BATCH_STATUS: Record<SetupBatch['status'], { label: string; style: string }> = {
  preview: { label: 'Preview, nothing recorded', style: 'status-draft' },
  applied: { label: 'Recorded', style: 'status-active' },
  rolled_back: { label: 'Rolled back', style: 'status-inactive' },
  discarded: { label: 'Discarded', style: 'status-inactive' },
}
const ROW_STYLE: Record<SetupRowStatus, string> = { new: 'status-active', change: 'status-draft', unchanged: 'status-inactive', review: 'status-returned', invalid: 'status-returned', duplicate: 'status-returned', unmatched: 'status-returned' }
const DECISION_LABELS = { pending: 'Not recorded', applied: 'Recorded', stale: 'Refused, record changed', rolled_back: 'Rolled back', kept: 'Kept, changed later' } as const
const moment = (value: string) => `${formatCalendarDay(manilaDateKey(value), { day: 'numeric', month: 'short', year: 'numeric' })}, ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' }).format(new Date(value))}`
const UUID = /^[0-9a-f-]{36}$/i

export default async function SetupImportsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageTraining(profile.role)) redirect('/?refused=1')
  const [query, ready] = await Promise.all([searchParams, hasSetupImports()])
  const history = ready ? await getSetupBatches() : { batches: [], failed: false }
  const kind = SETUP_IMPORT_KINDS.includes(query.kind as SetupImportKind) ? query.kind as SetupImportKind : undefined
  const opened = ready && query.batch && UUID.test(query.batch) ? await getSetupBatch(query.batch) : null
  const latest = (key: SetupImportKind) => history.batches.find((item) => item.kind === key)
  const marketing = canManageMarketingAs(profile)

  let preview = null
  if (opened) {
    const { batch, rows } = opened
    const summary = setupSummary(rows)
    const show = query.show && query.show in SETUP_STATUS_LABELS ? query.show as SetupRowStatus : undefined
    const shown = (show ? rows.filter((row) => row.status === show) : rows).slice(0, 500)
    const fields = SETUP_FIELDS[batch.kind]
    const open = batch.status === 'preview'
    const table = (
      <SortTable name={`setup-import-rows-${batch.kind}`} className="stack-table" caption="Rows of the file with what the portal would do with each." columns={[...(open ? [{ label: 'Record' }] : []), { label: 'Row', sort: 'row', kind: 'number' as const }, ...fields.map((field) => ({ label: field.label })), { label: 'Result', sort: 'result' }, { label: 'What happens' }, ...(open ? [] : [{ label: 'Outcome' }])]} usual="row.asc" rows={shown.map((row) => ({ id: row.id, sort: { row: row.row_number, result: SETUP_STATUS_LABELS[row.status] }, row: (<tr>
            {open ? <td data-label="Record">{RECORDABLE.includes(row.status) && row.decision === 'pending' ? <input type="checkbox" name="row" value={row.id} aria-label={`Record row ${row.row_number}`} /> : <span aria-hidden="true">—</span>}</td> : null}
            <td data-label="Row">{row.row_number}</td>
            {fields.map((field) => <td key={field.key} data-label={field.label}>{row.source[field.key] || '—'}</td>)}
            <td data-label="Result"><span className={`status ${ROW_STYLE[row.status]}`}>{SETUP_STATUS_LABELS[row.status]}</span></td>
            <td data-label="What happens">{row.message ?? '—'}</td>
            {open ? null : <td data-label="Outcome">{DECISION_LABELS[row.decision]}</td>}
          </tr>) }))} />
    )
    preview = (
      <section className="workspace-section" aria-labelledby="batch-title">
        <div className="section-heading"><div><h2 id="batch-title">{displaySetupBatch(batch.batch_number)}: {SETUP_IMPORT_LABELS[batch.kind]}</h2><p>{batch.file_name} · {batch.row_count} {batch.row_count === 1 ? 'row' : 'rows'} · read {moment(batch.created_at)} · <span className={`status ${BATCH_STATUS[batch.status].style}`}>{BATCH_STATUS[batch.status].label}</span></p></div><Link className="button button-secondary" href={`${PATH}?kind=${batch.kind}`}>Close</Link></div>
        <nav className="summary-line" aria-label="Rows by result">
          <Link href={`${PATH}?kind=${batch.kind}&batch=${batch.id}`} className={`summary-item${show ? '' : ' summary-item-active'}`} scroll={false}><strong>{summary.total}</strong> All rows</Link>
          {(Object.keys(SETUP_STATUS_LABELS) as SetupRowStatus[]).map((key) => <Link key={key} href={`${PATH}?kind=${batch.kind}&batch=${batch.id}&show=${key}`} scroll={false} className={`summary-item${show === key ? ' summary-item-active' : ''}${summary[key] === 0 ? ' summary-item-empty' : ''}`}><strong>{summary[key]}</strong> {SETUP_STATUS_LABELS[key]}</Link>)}
        </nav>
        <p className="muted">{SETUP_IMPORT_NOTES[batch.kind]} Rows marked for review, not usable, repeated or without a portal record are never recorded.</p>
        {rows.length > shown.length && !show ? <p className="muted">The first 500 rows are shown. Use the counts above to see one result at a time.</p> : null}
        {open ? (
          <ActionForm name="setup-import-apply" action={applySetupImportAction} className="workflow-form" aria-label="Record rows">
            <input type="hidden" name="kind" value={batch.kind} /><input type="hidden" name="batch" value={batch.id} />
            {table}
            {summary.recordable > 0 ? <>
              <label className="check-field"><input type="checkbox" name="confirm" value="yes" required /> <span>I checked the ticked rows against the source. Record them.</span></label>
              <SubmitButton>Record the ticked rows</SubmitButton>
            </> : <p role="status"><strong>No row of this file is recordable.</strong></p>}
          </ActionForm>
        ) : table}
        {batch.status === 'applied' ? (
          <ActionForm name="setup-import-rollback" action={rollbackSetupImportAction} className="button-row" aria-label="Roll back">
            <input type="hidden" name="kind" value={batch.kind} /><input type="hidden" name="batch" value={batch.id} />
            <SubmitButton className="button-secondary" pendingLabel="Rolling back…">Roll back this import</SubmitButton>
          </ActionForm>
        ) : null}
      </section>
    )
  }

  return (
    <AppShell profile={profile} active="administration">
      <Notice message={query.message} error={query.error} />
      <div className="page-heading">
        <div><h1>Data imports</h1><p>Five files bring business data into the portal. Each has a template, a preview and a rollback. A file is read first and recorded only for the rows a person chose.</p></div>
        <Link className="button button-secondary" href="/administration">Setup</Link>
      </div>
      {!ready ? <p role="status"><strong>Reading files here needs a database update that is waiting. The templates are ready to download.</strong></p> : null}
      {history.failed ? <p role="alert"><strong className="cell-urgent">The import history did not load. Load the page again.</strong></p> : null}
      <section className="workspace-section" aria-labelledby="ready-title">
        <div className="section-heading"><div><h2 id="ready-title">Import readiness</h2><p>What each import needs and where it stands. No real business file has been loaded by the build. The sample files hold invented rows.</p></div></div>
        <div className="table-wrap"><table className="stack-table">
          <caption className="sr-only">The five imports with their files, the last use and who records them.</caption>
          <thead><tr><th scope="col">Import</th><th scope="col">Source</th><th scope="col">Files</th><th scope="col">Last file</th><th scope="col">Who records</th><th scope="col">Open</th></tr></thead>
          <tbody>
            <tr><th scope="row" data-label="Import">PIMCore product import</th><td data-label="Source">PIMCore export</td><td data-label="Files"><a href="/marketing/reconciliation/file?template=pimcore_products">Template</a></td><td data-label="Last file">On the Marketing page</td><td data-label="Who records">Marketing</td><td data-label="Open">{marketing ? <Link href="/marketing/reconciliation?view=imports">Marketing imports</Link> : 'Marketing access needed'}</td></tr>
            <tr><th scope="row" data-label="Import">Docebo session import</th><td data-label="Source">Docebo export</td><td data-label="Files"><a href="/marketing/reconciliation/file?template=docebo_sessions">Template</a></td><td data-label="Last file">On the Marketing page</td><td data-label="Who records">Marketing</td><td data-label="Open">{marketing ? <Link href="/marketing/reconciliation?view=imports">Marketing imports</Link> : 'Marketing access needed'}</td></tr>
            {SETUP_IMPORT_KINDS.map((key) => {
              const last = latest(key)
              const allowed = canImportSetup(profile.role, key)
              return (
                <tr key={key} aria-current={kind === key ? 'true' : undefined}>
                  <th scope="row" data-label="Import">{SETUP_IMPORT_LABELS[key]}</th>
                  <td data-label="Source">{key === 'customer_sap_numbers' ? 'SAP customer list from Finance' : key === 'course_prices' ? 'Approved price list' : 'Trainer qualification records'}</td>
                  <td data-label="Files"><a href={`${PATH}/template?kind=${key}`}>Template</a> · <a href={`${PATH}/template?kind=${key}&sample=1`}>Sample</a></td>
                  <td data-label="Last file">{!allowed ? '—' : last ? <Link href={`${PATH}?kind=${key}&batch=${last.id}`}>{displaySetupBatch(last.batch_number)} · {BATCH_STATUS[last.status].label}</Link> : 'No file read yet'}</td>
                  <td data-label="Who records">{key === 'customer_sap_numbers' ? 'Administrator' : 'Administrator, Operations'}</td>
                  <td data-label="Open">{allowed ? <Link href={`${PATH}?kind=${key}`} scroll={false}>{kind === key ? 'Open below' : 'Open'}</Link> : 'Administrator only'}</td>
                </tr>
              )
            })}
          </tbody>
        </table></div>
      </section>
      {kind && canImportSetup(profile.role, kind) ? (
        <section className="workspace-section" aria-labelledby="kind-title">
          <div className="section-heading"><div><h2 id="kind-title">{SETUP_IMPORT_LABELS[kind]}</h2><p>{SETUP_IMPORT_NOTES[kind]}</p></div></div>
          <p className="muted">Columns: {SETUP_FIELDS[kind].map((field) => `${field.label}${field.required ? '' : ' (optional)'}`).join(', ')}. Dates as YYYY-MM-DD. An empty cell counts as unknown and changes nothing.</p>
          {ready ? (
            <ActionForm name={`setup-import-${kind}`} action={uploadSetupImportAction} className="workflow-form" aria-label={`Read a ${SETUP_IMPORT_LABELS[kind]} file`}>
              <input type="hidden" name="kind" value={kind} />
              <label className="field"><span>CSV file <small>up to 5 MB and {MAX_IMPORT_ROWS.toLocaleString('en')} rows. In Excel choose Save as, CSV UTF-8.</small></span><input name="file" type="file" accept=".csv,text/csv,text/plain" required /></label>
              <SubmitButton pendingLabel="Reading…">Read the file</SubmitButton>
            </ActionForm>
          ) : null}
          <h3 style={{ marginTop: 22 }}>History</h3>
          {history.batches.filter((item) => item.kind === kind).length === 0 ? <EmptyState>No file has been read for this import.</EmptyState> : (
            <SortTable name={`setup-imports-${kind}`} className="stack-table" caption="Files read for this import." columns={[{ label: 'Import', sort: 'import', kind: 'date' }, { label: 'File', sort: 'file' }, { label: 'Rows', sort: 'rows', kind: 'number', className: 'numeric' }, { label: 'Read', sort: 'read', kind: 'date' }, { label: 'State', sort: 'state' }]} usual="import.desc" rows={history.batches.filter((item) => item.kind === kind).map((item) => ({ id: item.id, sort: { import: item.batch_number, file: item.file_name, rows: item.row_count, read: item.created_at, state: BATCH_STATUS[item.status].label }, row: (<tr aria-current={opened?.batch.id === item.id ? 'true' : undefined}>
                  <td data-label="Import"><Link className="cell-title" href={`${PATH}?kind=${kind}&batch=${item.id}`} scroll={false}>{displaySetupBatch(item.batch_number)}</Link></td>
                  <td data-label="File">{item.file_name}</td>
                  <td data-label="Rows" className="numeric">{item.row_count}</td>
                  <td data-label="Read">{moment(item.created_at)}</td>
                  <td data-label="State"><span className={`status ${BATCH_STATUS[item.status].style}`}>{BATCH_STATUS[item.status].label}</span></td>
                </tr>) }))} />
          )}
        </section>
      ) : null}
      {preview}
    </AppShell>
  )
}
