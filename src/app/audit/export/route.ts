import { actionLabel, AUDIT_MODULES, describeDetails, entityLabel, moduleOf } from '@/features/audit/catalogue'
import { getAuditExport } from '@/features/audit/queries'
import { currentManilaDate } from '@/features/delivery/calendar'
import { toCsv } from '@/features/exports/csv'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewAudit } from '@/lib/permissions'

const when = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Manila' })

/** The audit entries of the view in the address as a file. Read only. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewAudit(profile.role)) return new Response('Not permitted.', { status: 403 })
  const params = new URL(request.url).searchParams
  const text = (key: string) => params.get(key) ?? undefined
  const { events, profiles, references } = await getAuditExport({ q: text('q'), from: text('from'), to: text('to'), actor: text('actor'), module: text('module'), action: text('action'), entity: text('entity'), dir: text('dir') })
  const people = new Map(profiles.map((item) => [item.id, item]))
  const csv = toCsv(events, [
    { header: 'Entry', value: (row) => row.id },
    { header: 'When (Manila time)', value: (row) => when.format(new Date(row.occurred_at)) },
    { header: 'Who', value: (row) => row.actor_id ? people.get(row.actor_id)?.full_name ?? 'Former user' : 'System' },
    { header: 'Role today', value: (row) => row.actor_id ? people.get(row.actor_id)?.role : null },
    { header: 'Area', value: (row) => { const area = moduleOf(row.action); return area ? AUDIT_MODULES[area].label : null } },
    { header: 'Action', value: (row) => actionLabel(row.action) },
    { header: 'Record type', value: (row) => entityLabel(row.entity_type) },
    { header: 'Record', value: (row) => references[row.entity_id] },
    { header: 'Record id', value: (row) => row.entity_id },
    { header: 'Reason', value: (row) => row.reason },
    { header: 'Changes', value: (row) => describeDetails(row.details ?? {}, references).changes.map((item) => `${item.field}: ${item.before} to ${item.after}`).join(' | ') },
    { header: 'Other details', value: (row) => describeDetails(row.details ?? {}, references).facts.map((item) => `${item.field}: ${item.value}`).join(' | ') },
  ])
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="audit-trail-${currentManilaDate()}.csv"`, 'Cache-Control': 'private, no-store' } })
}
