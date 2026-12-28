import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { Campaign, CampaignTouch, CourseProduct, ImportBatch, ImportBatchRow, OpsRequest, Person, RequestActivity, SessionListing } from './opsTypes'

const REQUEST_COLUMNS = 'id, request_number, kind, title, details, needed_by, status, response_note, version, requested_by, session_id, created_at, updated_at, assigned_to, priority, origin, due_agreed, course_id, campaign_id, completion_evidence, completed_at, completed_by, verified_at, verified_by'
const VERIFICATION_COLUMNS = 'last_verified_at, verified_by, verification_method, verification_evidence, discrepancy_status, discrepancy_note, corrective_action, resolved_at, resolved_by'
const RECHECK_MS = 5 * 60_000
let known: boolean | null = null
let checkedAt = 0

/**
 * True when the database holds the Marketing operations update (campaigns, request owners, verification, imports).
 * Until then these views say that the update is waiting, and the earlier Marketing views work as before.
 */
export async function hasMarketingOps(): Promise<boolean> {
  // A switch for tests and for a fast way back: the earlier Marketing views only.
  if (process.env.MARKETING_OPS === 'off') return false
  if (known === true || (known === false && Date.now() - checkedAt < RECHECK_MS)) return known
  const supabase = await createClient()
  // Any failed read counts as "not there". A read with no body carries no error code, so the code alone is no proof.
  const { error } = await supabase.from('campaigns').select('id').limit(1)
  checkedAt = Date.now()
  known = !error
  return known
}

let integrityKnown: boolean | null = null
let integrityCheckedAt = 0

/**
 * True when the database holds the import integrity update: three-state publication, partial verification,
 * row decisions and recording by selection. Without it no file is read or recorded, so that the earlier rules never run.
 */
export async function hasImportIntegrity(): Promise<boolean> {
  if (process.env.MARKETING_OPS === 'off' || process.env.IMPORT_INTEGRITY === 'off') return false
  if (integrityKnown === true || (integrityKnown === false && Date.now() - integrityCheckedAt < RECHECK_MS)) return integrityKnown
  const supabase = await createClient()
  const { error } = await supabase.from('import_batches').select('file_hash').limit(1)
  integrityCheckedAt = Date.now()
  integrityKnown = !error
  return integrityKnown
}

function rows<Row>(result: { data: unknown[] | null; error: unknown }, what: string): Row[] {
  if (result.error) throw new Error(`${what} could not be loaded.`)
  return (result.data ?? []) as Row[]
}

export async function getMarketingPeople(): Promise<Person[]> {
  const supabase = await createClient()
  return rows<Person>(await supabase.rpc('marketing_people'), 'Marketing owners')
}

export async function getNonWorkingDays(): Promise<{ day: string; label: string | null }[]> {
  const supabase = await createClient()
  return rows(await supabase.from('non_working_days').select('day, label').order('day'), 'Non-working days')
}

export interface RequestFilter { search?: string; status?: string[]; assignee?: string | 'none'; priority?: string; kind?: string; origin?: string; dueFrom?: string; dueTo?: string; dueBefore?: string; campaignId?: string }
export interface RequestPage { rows: OpsRequest[]; total: number }

/** One page of requests, filtered, sorted and counted by the database. */
export async function getRequestPage(filter: RequestFilter, sort: { column: string; ascending: boolean }, page: number, size: number): Promise<RequestPage> {
  const supabase = await createClient()
  let query = supabase.from('marketing_requests').select(REQUEST_COLUMNS, { count: 'exact' })
  if (filter.status?.length) query = query.in('status', filter.status)
  if (filter.assignee === 'none') query = query.is('assigned_to', null)
  else if (filter.assignee) query = query.eq('assigned_to', filter.assignee)
  if (filter.priority) query = query.eq('priority', filter.priority)
  if (filter.kind) query = query.eq('kind', filter.kind)
  if (filter.origin) query = query.eq('origin', filter.origin)
  if (filter.campaignId) query = query.eq('campaign_id', filter.campaignId)
  if (filter.dueBefore) query = query.lt('needed_by', filter.dueBefore)
  if (filter.dueFrom) query = query.gte('needed_by', filter.dueFrom)
  if (filter.dueTo) query = query.lte('needed_by', filter.dueTo)
  const search = filter.search?.trim()
  if (search) {
    const number = /^(?:mkt-?)?0*(\d{1,9})$/i.exec(search)?.[1]
    // Commas, brackets and wildcard signs have a meaning in the filter text, so they are taken out of the words.
    const words = search.replace(/[,()%_\\*"]/g, ' ').trim()
    const parts = [number ? `request_number.eq.${number}` : '', words ? `title.ilike.%${words}%` : '', words ? `details.ilike.%${words}%` : ''].filter(Boolean)
    if (parts.length) query = query.or(parts.join(','))
  }
  const from = (page - 1) * size
  // Requests of the same priority or status stand by due date.
  const result = await query.order(sort.column, { ascending: sort.ascending }).order('needed_by').order('id').range(from, from + size - 1)
  // A page past the end is not an error. The caller shows the last page instead.
  if (result.error && (result.error as { code?: string }).code === 'PGRST103') return { rows: [], total: result.count ?? 0 }
  return { rows: rows<OpsRequest>(result, 'Marketing requests'), total: result.count ?? 0 }
}

/** Open requests only, for counts and workload. Open work stays small, closed work is paged. */
export async function getOpenRequests(): Promise<OpsRequest[]> {
  const supabase = await createClient()
  const result = await fetchAll((from, to) => supabase.from('marketing_requests').select(REQUEST_COLUMNS).in('status', ['new', 'in_progress', 'awaiting_info']).order('needed_by').order('id').range(from, to))
  return rows<OpsRequest>(result, 'Open Marketing requests')
}

export async function getRequest(id: string): Promise<{ request: OpsRequest; activity: RequestActivity[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const supabase = await createClient()
  const [request, activity] = await Promise.all([
    supabase.from('marketing_requests').select(REQUEST_COLUMNS).eq('id', id).maybeSingle(),
    supabase.from('marketing_request_activity').select('id, request_id, actor_id, action, from_value, to_value, note, occurred_at').eq('request_id', id).order('occurred_at').order('id').limit(500),
  ])
  if (request.error || !request.data) return null
  return { request: request.data as unknown as OpsRequest, activity: rows<RequestActivity>(activity, 'Request history') }
}

export async function getListings(): Promise<{ sessions: SessionListing[]; courses: CourseProduct[] }> {
  const supabase = await createClient()
  const more = await hasImportIntegrity() ? ', publication_state, verified_fields, unverified_fields' : ''
  const [sessions, courses] = await Promise.all([
    fetchAll((from, to) => supabase.from('session_webshop').select(`session_id, docebo_id, is_live, listed_starts_at, webshop_url, ${VERIFICATION_COLUMNS}${more}`).order('session_id').range(from, to)),
    fetchAll((from, to) => supabase.from('course_webshop').select(`course_id, pimcore_id, is_live, ${VERIFICATION_COLUMNS}${more}`).order('course_id').range(from, to)),
  ])
  return { sessions: rows<SessionListing>(sessions, 'Session listings'), courses: rows<CourseProduct>(courses, 'Course products') }
}

const CAMPAIGN_COLUMNS = 'id, campaign_number, code, name, description, objective, campaign_type, market, business_stream, target_audience, channel, owner_id, starts_on, ends_on, status, planned_budget, actual_spend, currency, landing_url, tracking_url, utm_source, utm_medium, utm_campaign, utm_content, utm_term, eloqua_ref, salesforce_ref, external_ref, remarks, version, created_by, created_at, updated_by, updated_at'

export async function getCampaigns(): Promise<Campaign[]> {
  const supabase = await createClient()
  return rows<Campaign>(await fetchAll((from, to) => supabase.from('campaigns').select(CAMPAIGN_COLUMNS).order('campaign_number', { ascending: false }).range(from, to)), 'Campaigns')
}

export interface CampaignDetail {
  campaign: Campaign
  courseIds: string[]
  sessionIds: string[]
  links: { id: string; label: string; url: string; created_at: string }[]
}

export async function getCampaign(id: string): Promise<CampaignDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const supabase = await createClient()
  const [campaign, courses, sessions, links] = await Promise.all([
    supabase.from('campaigns').select(CAMPAIGN_COLUMNS).eq('id', id).maybeSingle(),
    supabase.from('campaign_courses').select('course_id').eq('campaign_id', id).limit(1000),
    supabase.from('campaign_sessions').select('session_id').eq('campaign_id', id).limit(1000),
    supabase.from('campaign_tracking_links').select('id, label, url, created_at').eq('campaign_id', id).order('created_at', { ascending: false }).limit(200),
  ])
  if (campaign.error || !campaign.data) return null
  return {
    campaign: campaign.data as unknown as Campaign,
    courseIds: rows<{ course_id: string }>(courses, 'Campaign courses').map((item) => item.course_id),
    sessionIds: rows<{ session_id: string }>(sessions, 'Campaign sessions').map((item) => item.session_id),
    links: rows(links, 'Tracking links'),
  }
}

export async function getTouches(campaignId?: string): Promise<CampaignTouch[]> {
  const supabase = await createClient()
  return rows<CampaignTouch>(await fetchAll((from, to) => {
    const query = supabase.from('lead_campaign_touches').select('inquiry_id, campaign_id, touch_type, note, created_at')
    return (campaignId ? query.eq('campaign_id', campaignId) : query).order('created_at').order('id').range(from, to)
  }), 'Campaign contacts')
}

/** The newest leads linked to one campaign, with the count of all links. The page never reads every lead. */
export async function getCampaignLeads(campaignId: string, limit = 100): Promise<{ touches: CampaignTouch[]; total: number; leads: { id: string; inquiry_number: number; status: string }[] }> {
  const supabase = await createClient()
  const found = await supabase.from('lead_campaign_touches').select('inquiry_id, campaign_id, touch_type, note, created_at', { count: 'exact' }).eq('campaign_id', campaignId).order('created_at', { ascending: false }).order('id').range(0, limit - 1)
  if (found.error) throw new Error('Campaign contacts could not be loaded.')
  const touches = (found.data ?? []) as CampaignTouch[]
  if (!touches.length) return { touches, total: found.count ?? 0, leads: [] }
  const leads = await supabase.from('inquiries').select('id, inquiry_number, status').in('id', touches.map((touch) => touch.inquiry_id))
  if (leads.error) throw new Error('Leads could not be loaded.')
  return { touches, total: found.count ?? touches.length, leads: (leads.data ?? []) as { id: string; inquiry_number: number; status: string }[] }
}

export interface CampaignOption { id: string; code: string; name: string; status: string; channel: string }

/** Campaign names for tagging a lead. Empty until the database holds campaigns. */
export async function getCampaignOptions(): Promise<CampaignOption[] | null> {
  if (!await hasMarketingOps()) return null
  const supabase = await createClient()
  const result = await supabase.rpc('campaign_options')
  return result.error ? null : (result.data ?? []) as CampaignOption[]
}

export async function getLeadTouches(inquiryId: string): Promise<CampaignTouch[]> {
  const supabase = await createClient()
  const result = await supabase.from('lead_campaign_touches').select('inquiry_id, campaign_id, touch_type, note, created_at').eq('inquiry_id', inquiryId).order('created_at').limit(100)
  return result.error ? [] : (result.data ?? []) as CampaignTouch[]
}

const BATCH_COLUMNS = 'id, batch_number, kind, file_name, status, total_rows, summary, created_by, created_at, applied_at, reverted_at, file_hash'
const ROW_COLUMNS = 'id, batch_id, row_number, external_id, payload, match_status, course_id, session_id, message, applied, action, flags, changes, verified_fields, unverified_fields, candidates, resolution, resolution_reason, resolved_by, resolved_at, stale, revert_note'

export async function getImportBatches(limit = 30): Promise<ImportBatch[]> {
  const supabase = await createClient()
  const found = rows<ImportBatch & { recorded: { count: number }[] }>(await supabase.from('import_batches').select(`${BATCH_COLUMNS}, recorded:import_rows(count)`).eq('recorded.applied', true).order('created_at', { ascending: false }).limit(limit), 'Imports')
  return found.map((batch) => ({ ...batch, recorded_rows: batch.recorded?.[0]?.count ?? 0 }))
}

/** What is left to do in a read file: rows ready to record, and rows that wait for a person's decision or confirmation. */
export async function getImportProgress(batchId: string): Promise<{ ready: number; waiting: number }> {
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return { ready: 0, waiting: 0 }
  const supabase = await createClient()
  const left = () => supabase.from('import_rows').select('id', { count: 'exact', head: true }).eq('batch_id', batchId).eq('applied', false).eq('stale', false)
  const [ready, decide, confirm] = await Promise.all([
    left().or('match_status.eq.matched,and(match_status.in.(review,ambiguous),resolution.in.(confirm_mapping,select_record))'),
    left().or('match_status.eq.review,and(match_status.eq.ambiguous,candidates.not.is.null)').is('resolution', null),
    left().eq('match_status', 'deactivation'),
  ])
  return { ready: ready.count ?? 0, waiting: (decide.count ?? 0) + (confirm.count ?? 0) }
}

export async function getImportBatch(id: string, status: string | undefined, page: number, size: number, filter: { action?: string; flag?: string } = {}): Promise<{ batch: ImportBatch; rows: ImportBatchRow[]; total: number } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const supabase = await createClient()
  const batch = await supabase.from('import_batches').select(BATCH_COLUMNS).eq('id', id).maybeSingle()
  if (batch.error || !batch.data) return null
  let query = supabase.from('import_rows').select(ROW_COLUMNS, { count: 'exact' }).eq('batch_id', id)
  if (status) query = query.eq('match_status', status)
  if (filter.action) query = query.eq('action', filter.action)
  if (filter.flag) query = query.contains('flags', [filter.flag])
  const from = (page - 1) * size
  const result = await query.order('row_number').range(from, from + size - 1)
  return { batch: batch.data as unknown as ImportBatch, rows: result.error ? [] : (result.data ?? []) as ImportBatchRow[], total: result.count ?? 0 }
}

export async function getImportRow(batchId: string, rowId: number): Promise<ImportBatchRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(batchId) || !Number.isInteger(rowId)) return null
  const supabase = await createClient()
  const result = await supabase.from('import_rows').select(ROW_COLUMNS).eq('batch_id', batchId).eq('id', rowId).maybeSingle()
  return result.error ? null : result.data as ImportBatchRow | null
}

/** Sessions and courses that an unrecorded import row still waits on a person's decision for. */
export async function getPendingImportDecisions(): Promise<{ sessions: Set<string>; courses: Set<string> }> {
  const empty = { sessions: new Set<string>(), courses: new Set<string>() }
  if (!await hasImportIntegrity()) return empty
  const supabase = await createClient()
  const result = await supabase.from('import_rows').select('course_id, session_id, import_batches!inner(kind, status)').in('match_status', ['review', 'deactivation']).eq('applied', false).is('resolution', null).neq('import_batches.status', 'reverted').limit(5000)
  if (result.error) return empty
  for (const item of (result.data ?? []) as unknown as { course_id: string | null; session_id: string | null; import_batches: { kind: string } }[]) {
    if (item.import_batches.kind === 'docebo_sessions' && item.session_id) empty.sessions.add(item.session_id)
    else if (item.import_batches.kind === 'pimcore_products' && item.course_id) empty.courses.add(item.course_id)
  }
  return empty
}

/** An earlier import of the same file content, if any. */
export async function findImportByHash(kind: string, hash: string): Promise<ImportBatch | null> {
  const supabase = await createClient()
  const result = await supabase.from('import_batches').select(BATCH_COLUMNS).eq('kind', kind).eq('file_hash', hash).neq('status', 'reverted').order('created_at', { ascending: false }).limit(1).maybeSingle()
  return result.error ? null : result.data as unknown as ImportBatch | null
}

/** Rows of every import that found no portal record, for the reconciliation classes. */
export async function getUnmatchedImportCourses(): Promise<Set<string>> {
  const supabase = await createClient()
  const result = await supabase.from('import_rows').select('course_id, import_batches!inner(kind, status)').eq('match_status', 'unmatched').not('course_id', 'is', null).eq('import_batches.kind', 'docebo_sessions').neq('import_batches.status', 'reverted').limit(5000)
  return new Set(result.error ? [] : (result.data ?? []).map((item) => (item as { course_id: string }).course_id))
}

export async function getRejectedRows(batchId: string): Promise<ImportBatchRow[]> {
  const supabase = await createClient()
  return rows<ImportBatchRow>(await fetchAll((from, to) => supabase.from('import_rows').select(ROW_COLUMNS).eq('batch_id', batchId).in('match_status', ['unmatched', 'ambiguous', 'duplicate', 'invalid']).order('row_number').range(from, to)), 'Rejected rows')
}

export interface AttributionData {
  leads: { id: string; inquiry_number: number; status: string; channel: string | null; customer_id: string; created_at: string }[]
  quotations: { id: string; inquiry_id: string; status: string }[]
  orders: { id: string; order_number: number; inquiry_id: string; status: string }[]
  lines: { order_id: string; participant_count: number; unit_price: number; currency: string }[]
}

/** The commercial records a campaign result is counted from. Each person gets the records their role already shows them. */
export async function getAttributionData(): Promise<AttributionData> {
  const supabase = await createClient()
  const [leads, quotations, orders, lines] = await Promise.all([
    fetchAll((from, to) => supabase.from('inquiries').select('id, inquiry_number, status, channel, customer_id, created_at').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('quotations').select('id, inquiry_id, status').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('orders').select('id, order_number, inquiry_id, status').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('order_lines').select('order_id, participant_count, unit_price, currency').order('id').range(from, to)),
  ])
  return { leads: rows(leads, 'Leads'), quotations: rows(quotations, 'Quotations'), orders: rows(orders, 'Orders'), lines: rows(lines, 'Order lines') }
}
