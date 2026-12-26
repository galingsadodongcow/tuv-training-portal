import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager } from '@/components/ui/ListParts'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { getQualityData } from '@/features/quality/queries'
import { AREA_LABELS, CLASS_LABELS, deriveFindings, filterFindings, matchesRecord, SEVERITY_LABELS, sortFindings, visibleAreas, type Finding, type FindingClass, type QualityArea, type Severity } from '@/features/quality/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows } from '@/lib/listState'
import { canViewDataQuality } from '@/lib/permissions'

export const metadata = { title: 'Data quality' }

const PATH = '/data-quality'
type Query = { area?: string; severity?: string; cls?: string; finding?: string; q?: string; page?: string }

const SEVERITY_CLASS: Record<Severity, string> = { high: 'status-returned', medium: 'status-draft', low: 'status-inactive' }
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })

function Priority({ severity }: { severity: Severity }) {
  return <span className={`status ${SEVERITY_CLASS[severity]}`}>{SEVERITY_LABELS[severity]}</span>
}

export default async function DataQualityPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewDataQuality(profile)) redirect('/')
  const [query, data] = await Promise.all([searchParams, getQualityData()])
  const today = currentManilaDate()
  const areas = visibleAreas(profile.role)
  const all = sortFindings(deriveFindings(data, today).filter((item) => areas.includes(item.area)))
  const area = areas.includes(query.area as QualityArea) ? query.area as QualityArea : undefined
  const severity = query.severity && query.severity in SEVERITY_LABELS ? query.severity as Severity : undefined
  const cls = query.cls && query.cls in CLASS_LABELS ? query.cls as FindingClass : undefined
  const place: Query = { area, severity, cls }
  const findings = filterFindings(all, place)
  const chosen: Finding | undefined = query.finding ? all.find((item) => item.key === query.finding) : undefined
  const records = (item: Finding[]) => item.reduce((sum, finding) => sum + finding.records.length, 0)

  let detail = null
  if (chosen) {
    const matching = chosen.records.filter((record) => matchesRecord(record, query.q ?? ''))
    const page = pageRows(matching, Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1))
    const keep: Query = { ...place, finding: chosen.key, q: query.q }
    const dated = chosen.records.some((record) => record.due)
    detail = (
      <section className="workspace-section" aria-labelledby="finding-title">
        <div className="section-heading"><div><h2 id="finding-title">{chosen.title}</h2><p>{chosen.impact}</p></div><Link className="button button-secondary" href={listHref(PATH, place)}>All findings</Link></div>
        <dl className="detail-grid">
          <div><dt>Priority</dt><dd><Priority severity={chosen.severity} /></dd></div>
          <div><dt>Classification</dt><dd>{CLASS_LABELS[chosen.cls]}</dd></div>
          <div><dt>Responsible</dt><dd>{chosen.department}</dd></div>
          <div><dt>Correction</dt><dd>{chosen.action}</dd></div>
        </dl>
        <AutoFilters path={PATH} keep={{ ...place, finding: chosen.key }} label="Find records">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Reference or name" /></label>
          {query.q ? <Link className="button button-secondary" href={listHref(PATH, { ...place, finding: chosen.key })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>No records match this search.</EmptyState> : (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Records of this finding. The reference opens the place to correct the record.</caption>
            <thead><tr><th scope="col">Reference</th><th scope="col">Record</th><th scope="col">Detail</th>{dated ? <th scope="col">Date</th> : null}<th scope="col">Status</th></tr></thead>
            <tbody>{page.rows.map((record) => (
              <tr key={record.id}>
                <td data-label="Reference"><Link className="cell-title" href={record.href}>{record.ref}</Link></td>
                <td data-label="Record">{record.label || '—'}</td>
                <td data-label="Detail">{record.detail ?? '—'}</td>
                {dated ? <td data-label="Date">{record.due ? <span className={record.due < today ? 'cell-urgent' : undefined}>{day(record.due)}</span> : '—'}</td> : null}
                <td data-label="Status"><span className="status status-draft">Open</span></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Pager path={PATH} query={keep} page={page} noun="records" />
      </section>
    )
  }

  return (
    <AppShell profile={profile} active="data-quality">
      <div className="page-heading">
        <div><h1>Data quality and readiness</h1><p>Read only. Each finding comes from the portal&apos;s own records, as your role reads them. A record leaves its list when the data is corrected. Nothing on this page changes a record.</p></div>
        <a className="button button-secondary" href={`${PATH}/register${listHref('', place)}`}>Download register (CSV)</a>
      </div>
      <nav className="summary-line" aria-label="Findings by area">
        {areas.map((key) => {
          const inArea = all.filter((item) => item.area === key)
          return <Link key={key} href={listHref(PATH, { area: key })} className={`summary-item${inArea.length === 0 ? ' summary-item-empty' : inArea.some((item) => item.severity === 'high') ? ' summary-item-urgent' : ''}`} aria-current={area === key ? 'true' : undefined}><strong>{records(inArea)}</strong> {AREA_LABELS[key]}: {plural(inArea.length, 'finding', 'findings')}</Link>
        })}
      </nav>
      {detail}
      <section className="workspace-section" aria-labelledby="findings-title">
        <div className="section-heading"><div><h2 id="findings-title">Findings</h2><p>{plural(findings.length, 'finding', 'findings')} with {plural(records(findings), 'record', 'records')}. A missing number or link is business information to complete, not a software fault. Possible duplicates need a person to confirm.</p></div></div>
        <AutoFilters path={PATH} label="Filter findings">
          <label className="field"><span>Area</span><select name="area" defaultValue={area ?? ''}><option value="">All areas</option>{areas.map((key) => <option key={key} value={key}>{AREA_LABELS[key]}</option>)}</select></label>
          <label className="field"><span>Priority</span><select name="severity" defaultValue={severity ?? ''}><option value="">All priorities</option>{Object.entries(SEVERITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Classification</span><select name="cls" defaultValue={cls ?? ''}><option value="">All classifications</option>{Object.entries(CLASS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          {area || severity || cls ? <Link className="button button-secondary" href={PATH}>Reset</Link> : null}
        </AutoFilters>
        {findings.length === 0 ? <EmptyState>{all.length === 0 ? 'No finding. Every check on this page passes for the records your role reads.' : 'No finding matches these filters.'}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Findings, highest priority first. The finding opens its records.</caption>
            <thead><tr><th scope="col">Finding</th><th scope="col">Area</th><th scope="col">Priority</th><th scope="col">Classification</th><th scope="col">Responsible</th><th scope="col" className="numeric">Records</th><th scope="col">Correction</th></tr></thead>
            <tbody>{findings.map((finding) => (
              <tr key={finding.key} aria-current={chosen?.key === finding.key ? 'true' : undefined}>
                <td data-label="Finding"><Link className="cell-title" href={listHref(PATH, { ...place, finding: finding.key })}>{finding.title}</Link><span className="cell-subtitle">{finding.impact}</span></td>
                <td data-label="Area">{AREA_LABELS[finding.area]}</td>
                <td data-label="Priority"><Priority severity={finding.severity} /></td>
                <td data-label="Classification">{CLASS_LABELS[finding.cls]}</td>
                <td data-label="Responsible">{finding.department}</td>
                <td data-label="Records" className="numeric">{finding.records.length}</td>
                <td data-label="Correction">{finding.action}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </AppShell>
  )
}
