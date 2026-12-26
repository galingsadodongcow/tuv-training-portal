import { addCalendarDays, isDateKey } from '@/features/delivery/calendar'
import { createClient } from '@/lib/supabase/server'
import { AUDIT_ENTITIES, AUDIT_MODULES, filterText, numberSearch, type AuditModule } from './catalogue'
import type { AuditEvent, AuditFilters, AuditPage } from './types'

export const AUDIT_PAGE_SIZE = 50

/**
 * One page of the audit trail. The database filters, counts and pages, so the result stays
 * complete however long the trail grows. Read only.
 */
export async function getAuditPage(filters: AuditFilters, page: number): Promise<AuditPage> {
  const supabase = await createClient()
  const search = filterText(filters.q ?? '')
  const byNumber = search ? numberSearch(search) : null
  let numberedId: string | null = null
  if (byNumber) {
    const found = await supabase.from(byNumber.table).select('id').eq(byNumber.column, byNumber.value).limit(1)
    numberedId = (found.data?.[0] as { id: string } | undefined)?.id ?? 'no-such-record'
  }

  const build = () => {
    let query = supabase.from('audit_events').select('id, actor_id, action, entity_type, entity_id, reason, details, occurred_at', { count: 'exact' })
    if (isDateKey(filters.from)) query = query.gte('occurred_at', `${filters.from}T00:00:00+08:00`)
    if (isDateKey(filters.to)) query = query.lt('occurred_at', `${addCalendarDays(filters.to, 1)}T00:00:00+08:00`)
    if (filters.actor === 'system') query = query.is('actor_id', null)
    else if (filters.actor && /^[0-9a-f-]{36}$/i.test(filters.actor)) query = query.eq('actor_id', filters.actor)
    if (filters.module && filters.module in AUDIT_MODULES) query = query.or(AUDIT_MODULES[filters.module as AuditModule].prefixes.map((prefix) => `action.like.${prefix}.*`).join(','))
    if (filters.action && /^[a-z_]+\.[a-z_]+$/.test(filters.action)) query = query.eq('action', filters.action)
    if (filters.entity && AUDIT_ENTITIES.includes(filters.entity)) query = query.eq('entity_type', filters.entity)
    if (numberedId) query = query.or(`entity_id.eq.${numberedId},details->>session_id.eq.${numberedId}`)
    else if (search) query = query.or(`reason.ilike.*${search}*,action.ilike.*${search}*,entity_id.ilike.*${search}*`)
    return query.order('occurred_at', { ascending: false }).order('id', { ascending: false })
  }

  const first = Math.max(0, (page - 1) * AUDIT_PAGE_SIZE)
  let result = await build().range(first, first + AUDIT_PAGE_SIZE - 1)
  // A page number past the end shows the last page. The database answers such a range with an error.
  if (page > 1 && (result.error || (result.data ?? []).length === 0)) {
    const counted = await build().range(0, 0)
    const last = Math.floor((Math.max(1, counted.count ?? 1) - 1) / AUDIT_PAGE_SIZE)
    result = await build().range(last * AUDIT_PAGE_SIZE, last * AUDIT_PAGE_SIZE + AUDIT_PAGE_SIZE - 1)
    page = last + 1
  }
  if (result.error) throw new Error('Audit history could not be loaded.')
  const events = (result.data ?? []) as AuditEvent[]

  // Names and numbers for the records on this page only.
  const ids = (type: string | string[]) => Array.from(new Set(events.filter((event) => (Array.isArray(type) ? type : [type]).includes(event.entity_type)).map((event) => event.entity_id).filter((id) => /^[0-9a-f-]{36}$/i.test(id))))
  const sessionIds = Array.from(new Set([...ids(['session', 'session_pnl', 'session_evaluation']), ...events.map((event) => event.details?.session_id).filter((id): id is string => typeof id === 'string')]))
  const lookup = async (table: string, columns: string, list: string[]) => list.length ? (await supabase.from(table).select(columns).in('id', list)).data ?? [] : []
  const [profiles, sessions, orders, quotations, inquiries, customers] = await Promise.all([
    supabase.from('profiles').select('id, full_name, role').order('full_name'),
    lookup('sessions', 'id, session_number', sessionIds),
    lookup('orders', 'id, order_number', ids('order')),
    lookup('quotations', 'id, quotation_number', ids('quotation')),
    lookup('inquiries', 'id, inquiry_number', ids('inquiry')),
    lookup('customers', 'id, name', ids('customer')),
  ])
  const references: Record<string, string> = {}
  const pad = (prefix: string, value: number) => `${prefix}-${String(value).padStart(5, '0')}`
  for (const row of sessions as unknown as { id: string; session_number: number }[]) references[row.id] = pad('SES', row.session_number)
  for (const row of orders as unknown as { id: string; order_number: number }[]) references[row.id] = pad('ORD', row.order_number)
  for (const row of quotations as unknown as { id: string; quotation_number: number }[]) references[row.id] = pad('Q', row.quotation_number)
  for (const row of inquiries as unknown as { id: string; inquiry_number: number }[]) references[row.id] = pad('INQ', row.inquiry_number)
  for (const row of customers as unknown as { id: string; name: string }[]) references[row.id] = row.name

  const total = result.count ?? events.length
  return {
    events, total, page, pages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)), from: events.length ? (page - 1) * AUDIT_PAGE_SIZE + 1 : 0, to: (page - 1) * AUDIT_PAGE_SIZE + events.length,
    profiles: (profiles.data ?? []) as AuditPage['profiles'], references,
  }
}
