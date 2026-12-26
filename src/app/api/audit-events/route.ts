import { containsPattern, parseAuditListQuery } from '@/features/audit/listQuery'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewAudit } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'

const noStore = { 'Cache-Control': 'private, no-store' }

/** One page of audit events for the audit list. The database read rules still decide what a profile sees. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return Response.json({ error: 'Authentication required.' }, { status: 401, headers: noStore })
  if (!canViewAudit(profile.role)) return Response.json({ error: 'Not permitted.' }, { status: 403, headers: noStore })

  const query = parseAuditListQuery(new URL(request.url).searchParams)
  const from = (query.page - 1) * query.pageSize
  const supabase = await createClient()
  let events = supabase.from('audit_events')
    .select('id, actor_id, action, entity_type, entity_id, reason, details, occurred_at', { count: 'exact' })
    .order(query.sort, { ascending: query.ascending })
  // Rows with the same action or entity keep one fixed order, so no row shows on two pages.
  if (query.sort !== 'id') events = events.order('id', { ascending: false })
  if (query.action) events = events.ilike('action', containsPattern(query.action))
  if (query.entity) events = events.eq('entity_type', query.entity)

  const { data, count, error, status } = await events.range(from, from + query.pageSize - 1)
  // A page past the last one is an empty page, not a failure. The count comes in a second read.
  if (error && status === 416) {
    let counted = supabase.from('audit_events').select('id', { count: 'exact', head: true })
    if (query.action) counted = counted.ilike('action', containsPattern(query.action))
    if (query.entity) counted = counted.eq('entity_type', query.entity)
    const total = await counted
    if (total.error) return Response.json({ error: 'Audit history could not be loaded.' }, { status: 500, headers: noStore })
    return Response.json({ data: [], total: total.count ?? 0 }, { headers: noStore })
  }
  if (error) return Response.json({ error: 'Audit history could not be loaded.' }, { status: 500, headers: noStore })
  return Response.json({ data: data ?? [], total: count ?? 0 }, { headers: noStore })
}
