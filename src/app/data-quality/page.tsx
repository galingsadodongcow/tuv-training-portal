import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager } from '@/components/ui/ListParts'
import { Notice } from '@/components/ui/Notice'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { getQualityData } from '@/features/quality/queries'
import { currentFindings, displayItemNumber, REMEDIATION_STATUS_LABELS, standing, trackedKey, type RemediationItem } from '@/features/quality/remediation'
import { trackFindingAction } from '@/features/quality/remediationActions'
import { getRemediationItems, hasRemediation } from '@/features/quality/remediationQueries'
import { AREA_LABELS, assess, CHECK_STATE_LABELS, CLASS_LABELS, filterFindings, matchesRecord, SEVERITY_LABELS, SOURCE_LABELS, SOURCE_STATE_LABELS, sortFindings, summarizeChecks, visibleAreas, withRoleLimits, type Finding, type SourceKey, type FindingClass, type QualityArea, type Severity } from '@/features/quality/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows } from '@/lib/listState'
import { canManageRemediation, canViewCampaigns, canViewDataQuality, opensPath } from '@/lib/permissions'

export const metadata = { title: 'Data quality' }

const PATH = '/data-quality'
type Query = { area?: string; severity?: string; cls?: string; finding?: string; q?: string; page?: string; message?: string; error?: string }

const SEVERITY_CLASS: Record<Severity, string> = { high: 'status-returned', medium: 'status-draft', low: 'status-inactive' }
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })

function Priority({ severity }: { severity: Severity }) {
  return <span className={`status ${SEVERITY_CLASS[severity]}`}>{SEVERITY_LABELS[severity]}</span>
}

export default async function DataQualityPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewDataQuality(profile)) redirect('/?refused=1')
  const [query, read, tracking] = await Promise.all([searchParams, getQualityData(), hasRemediation()])
  // The register is optional here. Without it, or when its read fails, the findings show as before and nothing is offered.
  const register = tracking ? await getRemediationItems() : null
  const tracked = new Map<string, RemediationItem>((register?.items ?? []).map((item) => [trackedKey(item), item]))
  const mayTrack = Boolean(register && !register.failed) && canManageRemediation(profile)
  const today = currentManilaDate()
  const areas = visibleAreas(profile.role)
  const sources = withRoleLimits(read.sources, profile.role, canViewCampaigns(profile))
  const assessed = assess(read.data, today, sources)
  const all = sortFindings(assessed.findings.filter((item) => areas.includes(item.area)))
  const checks = assessed.checks.filter((item) => areas.includes(item.area))
  const summary = summarizeChecks(checks)
  const open = checks.filter((item) => item.state !== 'evaluated')
  const troubled = (Object.keys(sources) as SourceKey[]).filter((key) => sources[key] !== 'loaded' && sources[key] !== 'empty' && open.some((item) => item.reason?.includes(SOURCE_LABELS[key])))
  // A source the role does not read is a rule, not a fault. Loading again never helps there.
  const refused = troubled.filter((key) => sources[key] === 'denied')
  const failed = troubled.filter((key) => sources[key] !== 'denied')
  const area = areas.includes(query.area as QualityArea) ? query.area as QualityArea : undefined
  const severity = query.severity && query.severity in SEVERITY_LABELS ? query.severity as Severity : undefined
  const cls = query.cls && query.cls in CLASS_LABELS ? query.cls as FindingClass : undefined
  const place: Query = { area, severity, cls }
  const findings = filterFindings(all, place)
  const chosen: Finding | undefined = query.finding ? all.find((item) => item.key === query.finding) : undefined
  const current = currentFindings(all, checks, profile.role)
  const records = (item: Finding[]) => item.reduce((sum, finding) => sum + finding.records.length, 0)

  let detail = null
  if (chosen) {
    const matching = chosen.records.filter((record) => matchesRecord(record, query.q ?? ''))
    const page = pageRows(matching, Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1))
    const keep: Query = { ...place, finding: chosen.key, q: query.q }
    const dated = chosen.records.some((record) => record.due)
    const untracked = chosen.records.filter((record) => !tracked.has(`${chosen.key}|${record.id}`)).length
    const back = listHref(PATH, { ...keep, page: query.page })
    detail = (
      <section className="workspace-section" aria-labelledby="finding-title">
        <div className="section-heading"><div><h2 id="finding-title">{chosen.title}</h2><p>{chosen.impact}</p></div><Link className="button button-secondary" href={listHref(PATH, place)}>All findings</Link></div>
        <dl className="detail-grid">
          <div><dt>Priority</dt><dd><Priority severity={chosen.severity} /></dd></div>
          <div><dt>Classification</dt><dd>{CLASS_LABELS[chosen.cls]}</dd></div>
          <div><dt>Responsible</dt><dd>{chosen.department}</dd></div>
          <div><dt>Correction</dt><dd>{chosen.action}</dd></div>
        </dl>
        {mayTrack && untracked > 0 ? (
          <ActionForm name="quality-track" action={trackFindingAction} aria-label="Put on the register">
            <input type="hidden" name="return_to" value={back} /><input type="hidden" name="finding" value={chosen.key} />
            <SubmitButton className="button-secondary">Put {untracked === chosen.records.length ? plural(untracked, 'record', 'records') : `the ${plural(untracked, 'record', 'records')} not yet tracked`} on the remediation register</SubmitButton>
          </ActionForm>
        ) : null}
        {chosen.partial ? <p role="status"><strong>Partially available. The records are complete. Some names are missing because a linked source did not load.</strong></p> : null}
        <AutoFilters path={PATH} keep={{ ...place, finding: chosen.key }} label="Find records">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Reference or name" /></label>
          {query.q ? <Link className="button button-secondary" href={listHref(PATH, { ...place, finding: chosen.key })}>Reset</Link> : null}
        </AutoFilters>
        {chosen.records.some((record) => !opensPath(profile, record.href)) ? <p className="muted">Your role does not open the page of these records. {chosen.department} corrects them.</p> : null}
        {page.total === 0 ? <EmptyState>No records match this search.</EmptyState> : (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Records of this finding. The reference opens the place to correct the record.</caption>
            <thead><tr><th scope="col">Reference</th><th scope="col">Record</th><th scope="col">Detail</th>{dated ? <th scope="col">Date</th> : null}<th scope="col">Remediation</th></tr></thead>
            <tbody>{page.rows.map((record) => {
              const item = tracked.get(`${chosen.key}|${record.id}`)
              return (
              <tr key={record.id}>
                <td data-label="Reference">{opensPath(profile, record.href) ? <Link className="cell-title" href={record.href}>{record.ref}</Link> : <span className="cell-title">{record.ref}</span>}</td>
                <td data-label="Record">{record.label || '—'}</td>
                <td data-label="Detail">{record.detail ?? '—'}</td>
                {dated ? <td data-label="Date">{record.due ? <span className={record.due < today ? 'cell-urgent' : undefined}>{day(record.due)}</span> : '—'}</td> : null}
                <td data-label="Remediation">{item
                  ? <Link href={`${PATH}/remediation?queue=all&item=${item.id}`}>{displayItemNumber(item.item_number)} · {REMEDIATION_STATUS_LABELS[standing(item, current).status]}</Link>
                  : mayTrack
                    ? <ActionForm name={`quality-track-${record.id}`} action={trackFindingAction} aria-label={`Track ${record.ref}`}><input type="hidden" name="return_to" value={back} /><input type="hidden" name="finding" value={chosen.key} /><input type="hidden" name="record" value={record.id} /><SubmitButton className="button-secondary button-small" pendingLabel="Adding…">Track</SubmitButton></ActionForm>
                    : <span className="status status-draft">{register && !register.failed ? 'Not tracked' : 'Open'}</span>}</td>
              </tr>
              )
            })}</tbody>
          </table></div>
        )}
        <Pager path={PATH} query={keep} page={page} noun="records" />
      </section>
    )
  }

  return (
    <AppShell profile={profile} active="data-quality">
      <Notice message={query.message} error={query.error} />
      <div className="page-heading">
        <div><h1>Data quality and readiness</h1><p>Read only. Each finding comes from the portal&apos;s own records, as your role reads them. A record leaves its list when the data is corrected. Nothing on this page changes a record.</p></div>
        <div className="button-row">
          <Link className="button button-secondary" href={`${PATH}/workspace`}>Data to complete</Link>
          {tracking ? <Link className="button button-secondary" href={`${PATH}/remediation`}>Remediation register{register && !register.failed ? ` (${register.items.filter((item) => areas.includes(item.area)).length})` : ''}</Link> : null}
          <a className="button button-secondary" href={`${PATH}/register${listHref('', place)}`}>Download findings (CSV)</a>
        </div>
      </div>
      <nav className="summary-line" aria-label="Findings by area">
        {areas.map((key) => {
          const inArea = all.filter((item) => item.area === key)
          return <Link key={key} href={listHref(PATH, { area: key })} className={`summary-item${inArea.length === 0 ? ' summary-item-empty' : inArea.some((item) => item.severity === 'high') ? ' summary-item-urgent' : ''}`} aria-current={area === key ? 'true' : undefined}><strong>{records(inArea)}</strong> {AREA_LABELS[key]}: {plural(inArea.length, 'finding', 'findings')}</Link>
        })}
      </nav>
      <section className="workspace-section" aria-labelledby="checks-title">
        <div className="section-heading"><div><h2 id="checks-title">Check status</h2>
          <p>{summary.assessed} of {plural(summary.total, 'check', 'checks')} evaluated: {summary.clear} without a finding, {summary.withFindings} with findings.{summary.unable ? ` ${plural(summary.unable, 'check has', 'checks have')} no answer and ${summary.unable === 1 ? 'is' : 'are'} left out of every count and share.` : ''}{summary.clearShare === null ? '' : ` Share of evaluated checks without a finding: ${Math.round(summary.clearShare * 100)}%.`}</p></div></div>
        {failed.length ? <p role="alert"><strong className="cell-urgent">Some records did not load. A check without its records is not evaluated. The portal does not read a failed load as &quot;no records&quot;. Load the page again. If the state stays, tell the administrator.</strong></p> : null}
        {refused.length ? <p>Your role does not read {refused.map((key) => SOURCE_LABELS[key].toLowerCase()).join(' and ')}. The checks on them show under the Administrator.</p> : null}
        {failed.length ? <ul className="plain-list">{failed.map((key) => <li key={key}><strong>{SOURCE_LABELS[key]}</strong>: {SOURCE_STATE_LABELS[sources[key]]}</li>)}</ul> : null}
        {open.length ? (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Checks that were not fully evaluated, with the reason.</caption>
            <thead><tr><th scope="col">Check</th><th scope="col">Area</th><th scope="col">State</th><th scope="col">Reason</th><th scope="col" className="numeric">Records</th></tr></thead>
            <tbody>{open.map((item) => (
              <tr key={item.key}>
                <td data-label="Check">{item.title}</td>
                <td data-label="Area">{AREA_LABELS[item.area]}</td>
                <td data-label="State"><span className={`status ${item.state === 'unable' ? 'status-returned' : 'status-draft'}`}>{CHECK_STATE_LABELS[item.state]}</span></td>
                <td data-label="Reason">{item.reason}</td>
                <td data-label="Records" className="numeric">{item.records === null ? 'Unknown' : item.records}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : null}
      </section>
      {detail}
      <section className="workspace-section" aria-labelledby="findings-title">
        <div className="section-heading"><div><h2 id="findings-title">Findings</h2><p>{plural(findings.length, 'finding', 'findings')} with {plural(records(findings), 'record', 'records')}. A missing number or link is business information to complete, not a software fault. Possible duplicates need a person to confirm.</p></div></div>
        <AutoFilters path={PATH} label="Filter findings">
          <label className="field"><span>Area</span><select name="area" defaultValue={area ?? ''}><option value="">All areas</option>{areas.map((key) => <option key={key} value={key}>{AREA_LABELS[key]}</option>)}</select></label>
          <label className="field"><span>Priority</span><select name="severity" defaultValue={severity ?? ''}><option value="">All priorities</option>{Object.entries(SEVERITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Classification</span><select name="cls" defaultValue={cls ?? ''}><option value="">All classifications</option>{Object.entries(CLASS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          {area || severity || cls ? <Link className="button button-secondary" href={PATH}>Reset</Link> : null}
        </AutoFilters>
        {findings.length === 0 ? <EmptyState>{all.length > 0 ? 'No finding matches these filters.' : summary.unable ? `No finding among the ${summary.assessed} checks that ran. ${plural(summary.unable, 'check was', 'checks were')} not evaluated.` : 'No finding. Every check on this page passes for the records your role reads.'}</EmptyState> : (
          <div className="table-wrap"><table className="stack-table">
            <caption className="sr-only">Findings, highest priority first. The finding opens its records.</caption>
            <thead><tr><th scope="col">Finding</th><th scope="col">Area</th><th scope="col">Priority</th><th scope="col">Classification</th><th scope="col">Responsible</th><th scope="col" className="numeric">Records</th><th scope="col">Correction</th></tr></thead>
            <tbody>{findings.map((finding) => (
              <tr key={finding.key} aria-current={chosen?.key === finding.key ? 'true' : undefined}>
                <td data-label="Finding"><Link className="cell-title table-link" href={listHref(PATH, { ...place, finding: finding.key })}>{finding.title}</Link><span className="cell-subtitle">{finding.impact}</span></td>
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
