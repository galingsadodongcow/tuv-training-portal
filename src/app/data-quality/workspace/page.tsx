import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager } from '@/components/ui/ListParts'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { dataGaps, gapTable, missingSources, PRIORITIES, PRIORITY_KEYS, SESSION_GAPS, WORK_FILE_INFO, workFileRows, workFilesFor, type Priority, type SessionGapKind } from '@/features/quality/gaps'
import { getQualityData } from '@/features/quality/queries'
import { SOURCE_LABELS } from '@/features/quality/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows } from '@/lib/listState'
import { canViewDataQuality } from '@/lib/permissions'

export const metadata = { title: 'Data to complete' }

const PATH = '/data-quality/workspace'
type Query = { priority?: string; gap?: string; page?: string }
const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })
const KINDS = Object.keys(SESSION_GAPS) as SessionGapKind[]

export default async function DataWorkspacePage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewDataQuality(profile)) redirect('/?refused=1')
  const [query, read] = await Promise.all([searchParams, getQualityData()])
  const today = currentManilaDate()
  const gaps = dataGaps(read.data, today)
  const files = workFilesFor(profile.role)
  const customers = files.includes('sap_numbers')
  const failed = [...new Set(files.flatMap((file) => missingSources(WORK_FILE_INFO[file].needs, read.sources)))]
  const priority = PRIORITY_KEYS.find((key) => String(key) === query.priority) as Priority | undefined
  const gap = KINDS.find((key) => key === query.gap)
  const listed = gaps.sessions.filter((item) => (!priority || item.priority === priority) && (gap ? item[gap] : KINDS.some((key) => item[key])))
  const page = pageRows(listed, Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1))
  const place: Query = { priority: priority ? String(priority) : undefined, gap }

  return (
    <AppShell profile={profile} active="data-quality">
      <div className="page-heading">
        <div><h1>Data to complete</h1><p>Business information the portal does not hold yet, the soonest training first. Counted on {day(today)}, Philippine date. The portal never fills these values by itself.</p></div>
        <div className="button-row"><Link className="button button-secondary" href="/data-quality">Data quality</Link></div>
      </div>
      {failed.length ? <p role="alert"><strong className="cell-urgent">These records did not load: {failed.map((key) => SOURCE_LABELS[key]).join(', ')}. The numbers below are not complete. Load the page again.</strong></p> : null}
      <section className="workspace-section" aria-labelledby="periods-title">
        <div className="section-heading"><div><h2 id="periods-title">Upcoming sessions by priority</h2><p>A number opens its sessions.</p></div></div>
        <div className="table-wrap"><table className="stack-table">
          <caption className="sr-only">Upcoming sessions with missing information, by priority.</caption>
          <thead><tr><th scope="col">Priority</th><th scope="col" className="numeric">Sessions</th>{KINDS.map((key) => <th key={key} scope="col" className="numeric">{SESSION_GAPS[key].label}</th>)}</tr></thead>
          <tbody>{gapTable(gaps).map((row) => (
            <tr key={row.priority} aria-current={priority === row.priority ? 'true' : undefined}>
              <th scope="row" data-label="Priority">{PRIORITIES[row.priority].label}<span className="cell-subtitle">{PRIORITIES[row.priority].period}</span></th>
              <td data-label="Sessions" className="numeric">{row.sessions}</td>
              {KINDS.map((key) => <td key={key} data-label={SESSION_GAPS[key].label} className="numeric">{row.counts[key] ? <Link href={listHref(PATH, { priority: String(row.priority), gap: key })} scroll={false} aria-label={`${row.counts[key]} sessions, ${PRIORITIES[row.priority].label}, ${SESSION_GAPS[key].label}`}>{row.counts[key]}</Link> : 0}</td>)}
            </tr>
          ))}</tbody>
        </table></div>
      </section>
      <section className="workspace-section" aria-labelledby="files-title">
        <div className="section-heading"><div><h2 id="files-title">Work files</h2><p>Each file lists the records that miss a value. Fill the empty columns from the source system, then bring the file back where the last column says. Nothing is recorded before a person checks the preview.</p></div></div>
        <div className="table-wrap"><table className="stack-table" aria-label="Work files">
          <thead><tr><th scope="col">File</th><th scope="col" className="numeric">Records</th><th scope="col">To fill in</th><th scope="col">Who</th><th scope="col">Goes back to</th></tr></thead>
          <tbody>{files.map((file) => {
            const info = WORK_FILE_INFO[file]
            const broken = missingSources(info.needs, read.sources).length > 0
            return <tr key={file}>
              <td data-label="File">{broken ? <>{info.label}<span className="cell-subtitle">Not available, records did not load</span></> : <a className="cell-title" href={`${PATH}/file?kind=${file}`}>{info.label}</a>}</td>
              <td data-label="Records" className="numeric">{broken ? 'Unknown' : file === 'non_working_days' ? 'Empty form' : workFileRows(file, gaps)}</td>
              <td data-label="To fill in">{info.fill}</td>
              <td data-label="Who">{info.owner}</td>
              <td data-label="Goes back to">{info.returns}</td>
            </tr>
          })}</tbody>
        </table></div>
      </section>
      <section className="workspace-section" aria-labelledby="sessions-title">
        <div className="section-heading"><div><h2 id="sessions-title">Sessions{gap ? `: ${SESSION_GAPS[gap].label.toLowerCase()}` : ' with a gap'}</h2><p>{listed.length} {listed.length === 1 ? 'session' : 'sessions'}{priority ? `, ${PRIORITIES[priority].period.toLowerCase()}` : ''}.</p></div>{priority || gap ? <Link className="button button-secondary" href={PATH} scroll={false}>Show all</Link> : null}</div>
        {page.total === 0 ? <EmptyState>No session misses this information.</EmptyState> : (
          <div className="table-wrap"><table className="stack-table" aria-label="Sessions with a gap">
            <thead><tr><th scope="col">Session</th><th scope="col">Days</th><th scope="col">Priority</th><th scope="col">Missing</th></tr></thead>
            <tbody>{page.rows.map((row) => (
              <tr key={row.id}>
                <td data-label="Session"><Link className="cell-title" href={`/training/sessions/${row.id}`}>{row.number}</Link><span className="cell-subtitle">{row.code} · {row.title}</span></td>
                <td data-label="Days">{day(row.starts_on)}{row.ends_on !== row.starts_on ? ` to ${day(row.ends_on)}` : ''}</td>
                <td data-label="Priority">{PRIORITIES[row.priority].label}</td>
                <td data-label="Missing"><ul className="plain-list">{KINDS.filter((key) => row[key]).map((key) => <li key={key}>{SESSION_GAPS[key].label}</li>)}</ul></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Pager path={PATH} query={place} page={page} noun="sessions" />
      </section>
      {customers ? (
        <section className="workspace-section" aria-labelledby="customers-title">
          <div className="section-heading"><div><h2 id="customers-title">Customers without a SAP number</h2><p>{gaps.customers.length} of {gaps.activeCustomers} active customers. An order does not go to Operations without the number.</p></div></div>
          {gaps.customers.length === 0 ? <EmptyState>Every active customer has a SAP number.</EmptyState> : (
            <div className="table-wrap"><table className="stack-table" aria-label="Customers without a SAP number">
              <thead><tr><th scope="col">Customer</th><th scope="col">Record</th><th scope="col" className="numeric">Open orders</th></tr></thead>
              <tbody>{gaps.customers.slice(0, 50).map((row) => <tr key={row.id}><td data-label="Customer"><Link className="cell-title" href={`/customers/${row.id}`}>{row.name}</Link></td><td data-label="Record">{row.sample ? 'Sample, no number needed' : 'Business record'}</td><td data-label="Open orders" className="numeric">{row.openOrders}</td></tr>)}</tbody>
            </table></div>
          )}
          {gaps.customers.length > 50 ? <p>The first 50. The work file holds all {gaps.customers.length}.</p> : null}
        </section>
      ) : null}
    </AppShell>
  )
}
