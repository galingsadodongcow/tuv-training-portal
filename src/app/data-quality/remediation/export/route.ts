import { manilaDateKey } from '@/features/delivery/calendar'
import { toCsv } from '@/features/exports/csv'
import { filterItems, listItems, displayItemNumber, QUEUES, REMEDIATION_STATUS_LABELS, orderItems, SOURCE_CHECK_LABELS, type Queue } from '@/features/quality/remediation'
import { getPeople, getQualityNow, getRemediationItems, hasRemediation } from '@/features/quality/remediationQueries'
import { AREA_LABELS, SEVERITY_LABELS } from '@/features/quality/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewDataQuality } from '@/lib/permissions'

/** The remediation register as a file, with the queue, filters and order of the page. Read only. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewDataQuality(profile)) return new Response('Not permitted.', { status: 403 })
  if (!(await hasRemediation())) return new Response('The register needs a database update that is waiting.', { status: 503 })
  const params = new URL(request.url).searchParams
  const [now, register, people] = await Promise.all([getQualityNow(profile), getRemediationItems(), getPeople()])
  // A file that looks complete after a failed read would mislead, so no file is sent.
  if (register.failed) return new Response('The register could not be read. Try again.', { status: 503 })
  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const name = (id: string | null) => (id ? names.get(id) ?? 'Unknown person' : '')
  const queue = QUEUES.includes(params.get('queue') as Queue) ? params.get('queue') as Queue : 'work'
  const rows = orderItems(filterItems(listItems(register.items.filter((item) => now.areas.includes(item.area)), now.current, now.today), {
    queue, department: params.get('department') ?? undefined, area: params.get('area') ?? undefined, owner: params.get('owner') ?? undefined, severity: params.get('severity') ?? undefined, search: params.get('q') ?? undefined,
  }, profile.id), { sort: params.get('sort') ?? undefined, dir: params.get('dir') ?? undefined }, (id) => names.get(id))
  const csv = toCsv(rows, [
    { header: 'Item', value: (row) => displayItemNumber(row.item.item_number) },
    { header: 'Finding reference', value: (row) => row.item.finding_key },
    { header: 'Source record', value: (row) => row.item.record_ref },
    { header: 'Record', value: (row) => row.item.record_label },
    { header: 'Validation rule', value: (row) => row.item.rule_title },
    { header: 'Module', value: (row) => AREA_LABELS[row.item.area] },
    { header: 'Responsible department', value: (row) => row.item.department },
    { header: 'Assigned owner', value: (row) => name(row.item.owner_id) },
    { header: 'Severity', value: (row) => SEVERITY_LABELS[row.item.severity] },
    { header: 'Business impact', value: (row) => row.item.impact },
    { header: 'Corrective action', value: (row) => row.item.action },
    { header: 'Target date', value: (row) => row.item.target_date },
    { header: 'Overdue', value: (row) => (row.overdue ? 'Yes' : 'No') },
    { header: 'Status', value: (row) => REMEDIATION_STATUS_LABELS[row.standing.status] },
    { header: 'Record state now', value: (row) => SOURCE_CHECK_LABELS[row.standing.check] },
    { header: 'Remarks', value: (row) => row.item.remarks },
    { header: 'Evidence', value: (row) => row.item.evidence },
    { header: 'Exception reason', value: (row) => (row.item.status === 'approved_exception' ? row.item.exception_reason : '') },
    { header: 'Resolved by', value: (row) => name(row.item.resolved_by) },
    { header: 'Resolved on', value: (row) => row.item.resolved_at ? manilaDateKey(row.item.resolved_at) : '' },
    { header: 'Times reopened', value: (row) => row.item.reopen_count },
    { header: 'Last validation', value: (row) => row.item.last_validated_at ? manilaDateKey(row.item.last_validated_at) : '' },
  ])
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="remediation-register-${now.today}.csv"`, 'Cache-Control': 'private, no-store' } })
}
