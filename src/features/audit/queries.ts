import { addCalendarDays, isDateKey } from '@/features/delivery/calendar'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import { AUDIT_ENTITIES, AUDIT_MODULES, filterText, numberSearch, type AuditModule } from './catalogue'
import type { AuditEvent, AuditFilters, AuditPage } from './types'

export const AUDIT_PAGE_SIZE = 50

type Supabase = Awaited<ReturnType<typeof createClient>>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const pad = (prefix: string, value: number) => `${prefix}-${String(value).padStart(5, '0')}`

/** The entries of a view in the address, in the order it names, newest first by default. The page on screen and its export use the same filters. */
async function auditQuery(supabase: Supabase, filters: AuditFilters) {
  const search = filterText(filters.q ?? '')
  const byNumber = search ? numberSearch(search) : null
  let numberedId: string | null = null
  if (byNumber) {
    const found = await supabase.from(byNumber.table).select('id').eq(byNumber.column, byNumber.value).limit(1)
    numberedId = (found.data?.[0] as { id: string } | undefined)?.id ?? null
    // The Auditor reads no import batch. The database answers the number alone.
    if (!numberedId && byNumber.table === 'setup_import_batches') {
      const named = await supabase.rpc('audit_references', { p_ids: [], p_setup_number: byNumber.value })
      numberedId = (named.data as { id: string }[] | null)?.[0]?.id ?? null
    }
    numberedId ??= 'no-such-record'
  }
  return (count: boolean) => {
    let query = supabase.from('audit_events').select('id, actor_id, action, entity_type, entity_id, reason, details, occurred_at', count ? { count: 'exact' } : undefined)
    if (isDateKey(filters.from)) query = query.gte('occurred_at', `${filters.from}T00:00:00+08:00`)
    if (isDateKey(filters.to)) query = query.lt('occurred_at', `${addCalendarDays(filters.to, 1)}T00:00:00+08:00`)
    if (filters.actor === 'system') query = query.is('actor_id', null)
    else if (filters.actor && /^[0-9a-f-]{36}$/i.test(filters.actor)) query = query.eq('actor_id', filters.actor)
    if (filters.module && filters.module in AUDIT_MODULES) query = query.or(AUDIT_MODULES[filters.module as AuditModule].prefixes.map((prefix) => `action.like.${prefix}.*`).join(','))
    if (filters.action && /^[a-z_]+\.[a-z_]+$/.test(filters.action)) query = query.eq('action', filters.action)
    if (filters.entity && AUDIT_ENTITIES.includes(filters.entity)) query = query.eq('entity_type', filters.entity)
    if (numberedId) query = query.or(`entity_id.eq.${numberedId},details->>session_id.eq.${numberedId}`)
    else if (search) query = query.or(`reason.ilike.*${search}*,action.ilike.*${search}*,entity_id.ilike.*${search}*`)
    const ascending = filters.dir === 'asc'
    return query.order('occurred_at', { ascending }).order('id', { ascending })
  }
}

/** Ids in the recorded details that name another record, by the word in the field name. */
const DETAIL_TYPES: [RegExp, string][] = [
  [/^session/, 'session'], [/^course/, 'course'], [/^trainer/, 'trainer'], [/^venue/, 'venue'], [/^customer/, 'customer'], [/^(category|parent)/, 'category'], [/^order_(id|before|after)/, 'order'], [/^inquiry/, 'inquiry'], [/^quotation/, 'quotation'],
]

/** Readable numbers and names for the records of these entries. */
async function auditReferences(supabase: Supabase, events: AuditEvent[], profiles: AuditPage['profiles']): Promise<Record<string, string>> {
  const wanted = new Map<string, Set<string>>()
  const want = (type: string, id: unknown) => { if (typeof id === 'string' && UUID.test(id)) wanted.set(type, (wanted.get(type) ?? new Set()).add(id)) }
  for (const event of events) {
    want(event.entity_type === 'session_pnl' || event.entity_type === 'session_evaluation' ? 'session' : event.entity_type, event.entity_id)
    for (const [key, value] of Object.entries(event.details ?? {})) {
      const type = DETAIL_TYPES.find(([pattern]) => pattern.test(key))?.[1]
      if (type) want(type, value)
    }
  }
  const read = async (type: string, table: string, columns: string): Promise<Record<string, unknown>[]> => {
    const ids = [...(wanted.get(type) ?? [])]
    const rows: Record<string, unknown>[] = []
    // A long list of ids does not fit one address, so the names are read in parts.
    for (let from = 0; from < ids.length; from += 100) rows.push(...((await supabase.from(table).select(columns).in('id', ids.slice(from, from + 100))).data ?? []) as unknown as Record<string, unknown>[])
    return rows
  }
  const closed = [...(wanted.get('participant') ?? []), ...(wanted.get('setup_import') ?? [])]
  const [sessions, orders, quotations, inquiries, customers, courses, trainers, venues, categories, contacts, bids, requests, corrections, batches, campaigns, qualifications, prices, rooms, ...named] = await Promise.all([
    read('session', 'sessions', 'id, session_number'), read('order', 'orders', 'id, order_number'), read('quotation', 'quotations', 'id, quotation_number'), read('inquiry', 'inquiries', 'id, inquiry_number'),
    read('customer', 'customers', 'id, name'), read('course', 'courses', 'id, code'), read('trainer', 'trainers', 'id, name'), read('venue', 'venues', 'id, name'), read('category', 'categories', 'id, name'),
    read('contact', 'contacts', 'id, full_name'), read('bid_request', 'bid_requests', 'id, request_number'), read('marketing_request', 'marketing_requests', 'id, request_number'),
    read('remediation', 'remediation_items', 'id, item_number'), read('import_batch', 'import_batches', 'id, batch_number'), read('campaign', 'campaigns', 'id, name'),
    read('trainer_qualification', 'trainer_courses', 'id, trainers(name), courses(code)'), read('course_price', 'course_prices', 'id, learning_type, courses(code)'), read('venue_rooms', 'venue_rooms', 'id, name'),
    // Participants and Setup imports are closed to direct reads here. The database gives their number and name.
    ...Array.from({ length: Math.ceil(closed.length / 500) }, async (_, index) => ((await supabase.rpc('audit_references', { p_ids: closed.slice(index * 500, (index + 1) * 500) })).data ?? []) as Record<string, unknown>[]),
  ])
  const references: Record<string, string> = Object.fromEntries(profiles.map((item) => [item.id, item.full_name]))
  const name = (rows: Record<string, unknown>[], word: (row: Record<string, unknown>) => string) => { for (const row of rows) references[String(row.id)] = word(row) }
  const part = (value: unknown, key: string) => String((value as Record<string, unknown> | null)?.[key] ?? 'unknown')
  name(sessions, (row) => pad('SES', Number(row.session_number)))
  name(orders, (row) => pad('ORD', Number(row.order_number)))
  name(quotations, (row) => pad('Q', Number(row.quotation_number)))
  name(inquiries, (row) => pad('INQ', Number(row.inquiry_number)))
  name(bids, (row) => pad('RFQ', Number(row.request_number)))
  name(requests, (row) => pad('MKT', Number(row.request_number)))
  name(corrections, (row) => pad('REM', Number(row.item_number)))
  name(batches, (row) => pad('IMP', Number(row.batch_number)))
  for (const rows of [customers, trainers, venues, categories, campaigns, rooms]) name(rows, (row) => String(row.name))
  name(courses, (row) => String(row.code))
  name(contacts, (row) => String(row.full_name))
  name(qualifications, (row) => `${part(row.trainers, 'name')} for ${part(row.courses, 'code')}`)
  name(prices, (row) => `${part(row.courses, 'code')}, ${String(row.learning_type).replaceAll('_', ' ')}`)
  for (const rows of named) name(rows, (row) => String(row.reference))
  for (const event of events) {
    const { owner_id: owner, delegate_id: delegate } = event.details ?? {}
    if (event.entity_type === 'delegation' && typeof owner === 'string') references[event.entity_id] = `of ${references[owner] ?? 'a colleague'} by ${references[String(delegate)] ?? 'a colleague'}`
  }
  return references
}

const readProfiles = async (supabase: Supabase) => ((await supabase.from('profiles').select('id, full_name, role').order('full_name')).data ?? []) as AuditPage['profiles']

/** Every entry of a view, for the download. A failed read is an error, never a short file. */
export async function getAuditExport(filters: AuditFilters): Promise<{ events: AuditEvent[]; profiles: AuditPage['profiles']; references: Record<string, string> }> {
  const supabase = await createClient()
  const build = await auditQuery(supabase, filters)
  const [read, profiles] = await Promise.all([fetchAll<AuditEvent>((from, to) => build(false).range(from, to) as unknown as PromiseLike<{ data: AuditEvent[] | null; error: unknown }>), readProfiles(supabase)])
  if (read.error) throw new Error('Audit history could not be loaded.')
  // An entry written while the file is made moves the pages. Each entry counts once.
  const events = [...new Map(read.data.map((event) => [event.id, event])).values()]
  return { events, profiles, references: await auditReferences(supabase, events, profiles) }
}

/**
 * One page of the audit trail. The database filters, counts and pages, so the result stays
 * complete however long the trail grows. Read only.
 */
export async function getAuditPage(filters: AuditFilters, page: number): Promise<AuditPage> {
  const supabase = await createClient()
  const query = await auditQuery(supabase, filters)
  const build = () => query(true)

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
  const profiles = await readProfiles(supabase)
  const references = await auditReferences(supabase, events, profiles)

  const total = result.count ?? events.length
  return {
    events, total, page, pages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)), from: events.length ? (page - 1) * AUDIT_PAGE_SIZE + 1 : 0, to: (page - 1) * AUDIT_PAGE_SIZE + events.length,
    profiles, references,
  }
}
