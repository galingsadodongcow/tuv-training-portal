import { currentManilaDate } from '@/features/delivery/calendar'
import { safeCsvCell, toCsv } from '@/features/exports/csv'
import { getQualityData } from '@/features/quality/queries'
import { currentFindings, REMEDIATION_STATUS_LABELS, standing, trackedKey } from '@/features/quality/remediation'
import { getRemediationItems, hasRemediation } from '@/features/quality/remediationQueries'
import { AREA_LABELS, assess, CHECK_STATE_LABELS, CLASS_LABELS, filterFindings, registerRows, SEVERITY_LABELS, sortFindings, visibleAreas, withRoleLimits } from '@/features/quality/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewCampaigns, canViewDataQuality } from '@/lib/permissions'

/** The findings the signed-in role reads, one row per record, with the status on the remediation register. Read only. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewDataQuality(profile)) return new Response('Not permitted.', { status: 403 })
  const params = new URL(request.url).searchParams
  const today = currentManilaDate()
  const areas = visibleAreas(profile.role)
  const read = await getQualityData()
  const assessed = assess(read.data, today, withRoleLimits(read.sources, profile.role, canViewCampaigns(profile)))
  const unable = assessed.checks.filter((item) => areas.includes(item.area) && item.state === 'unable')
  const findings = filterFindings(sortFindings(assessed.findings.filter((item) => areas.includes(item.area))), { area: params.get('area') ?? undefined, severity: params.get('severity') ?? undefined, cls: params.get('cls') ?? undefined })
  // The status a person gave the record on the remediation register, as the register page shows it.
  const register = await hasRemediation() ? await getRemediationItems() : null
  const items = new Map((register?.items ?? []).map((item) => [trackedKey(item), item]))
  const current = currentFindings(assessed.findings, assessed.checks, profile.role)
  const status = (key: string, record: string) => {
    if (register?.failed) return 'Unknown, the register did not load'
    const item = items.get(`${key}|${record}`)
    return item ? REMEDIATION_STATUS_LABELS[standing(item, current).status] : 'Not on the register'
  }
  const csv = toCsv(registerRows(findings), [
    { header: 'Record reference', value: (row) => row.record.ref },
    { header: 'Record', value: (row) => row.record.label },
    { header: 'Module', value: (row) => AREA_LABELS[row.finding.area] },
    { header: 'Finding', value: (row) => row.finding.title },
    { header: 'Current value', value: (row) => row.record.detail ?? '' },
    { header: 'Business impact', value: (row) => row.finding.impact },
    { header: 'Recommended correction', value: (row) => row.finding.action },
    { header: 'Responsible', value: (row) => row.finding.department },
    { header: 'Priority', value: (row) => SEVERITY_LABELS[row.finding.severity] },
    { header: 'Classification', value: (row) => CLASS_LABELS[row.finding.cls] },
    { header: 'Date', value: (row) => row.record.due ?? '' },
    { header: 'Resolution status', value: (row) => status(row.finding.key, row.record.id) },
    { header: 'Assessment', value: (row) => (row.finding.partial ? CHECK_STATE_LABELS.partial : CHECK_STATE_LABELS.evaluated) },
  ])
  // Checks with no answer follow the records, so the file never reads as complete when it is not.
  const notes = unable.map((item) => ['', '', AREA_LABELS[item.area], item.title, 'Unknown', '', '', item.department, SEVERITY_LABELS[item.severity], '', '', '', `${CHECK_STATE_LABELS.unable}: ${item.reason ?? ''}`].map(safeCsvCell).join(',')).join('\r\n')
  return new Response(notes ? `${csv}${notes}\r\n` : csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="data-quality-findings-${today}.csv"`, 'Cache-Control': 'private, no-store' } })
}
