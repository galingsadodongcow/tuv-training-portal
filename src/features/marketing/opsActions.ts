'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isDateKey } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs, canRequestMarketing } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUSES, campaignCode } from './campaigns'
import { IMPORT_FIELDS, importSummary, mapColumns, matchProducts, matchSessions, MAX_IMPORT_ROWS, parseCsv, type ImportKind, type PortalCourse, type PortalSession } from './importing'
import { PRIORITY_ORDER } from './sla'
import { buildTrackingUrl, UTM_KEYS } from './tracking'
import { manilaDateKey } from '@/features/delivery/calendar'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { findImportByHash, getImportProgress, hasImportIntegrity } from './opsQueries'
import { displayBatchNumber } from './opsTypes'

const HOME = '/marketing'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A save returns to the page it came from, inside the portal's Marketing and lead pages only. */
function returnPath(raw: string, fallback = HOME): string {
  return /^\/(marketing|leads)(\/[A-Za-z0-9-]+)*(\?[^#\s]*)?$/.test(raw) ? raw : fallback
}

function finish(kind: 'message' | 'error', message: string, back: string, ...close: string[]): never {
  const [path, query = ''] = returnPath(back).split('?')
  const params = new URLSearchParams(query)
  params.delete('message')
  params.delete('error')
  if (kind === 'message') for (const key of close) params.delete(key)
  params.set(kind, message)
  redirect(`${path}?${params}`)
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()
const optional = (formData: FormData, key: string) => text(formData, key) || null

function databaseMessage(error: { code?: string; message: string }): string {
  if (error.code === '23505') return 'That code or link is already in use. Choose another.'
  if (error.message.includes('violates check constraint')) return 'Check the values and their length, then try again.'
  if (['23514', 'P0002', '22023'].includes(error.code ?? '')) return error.message.split('\n')[0]
  if (error.code === '42501') return 'Your access does not allow this action.'
  if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')) return 'This needs a database update that is waiting for approval.'
  return 'The change could not be saved.'
}

async function marketer(back: string): Promise<Profile> {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageMarketingAs(profile)) finish('error', 'Marketing access is needed for this action.', back)
  return profile as Profile
}

function saved(error: { code?: string; message: string } | null, message: string, back: string, ...close: string[]): never {
  if (error) finish('error', databaseMessage(error), back)
  revalidatePath(HOME, 'layout')
  revalidatePath('/my-work')
  finish('message', message, back, ...close)
}

// Requests ------------------------------------------------------------------------------------------------

export async function openRequestAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !(canRequestMarketing(profile.role) || canManageMarketingAs(profile))) finish('error', 'Your role does not allow this action.', back)
  const neededBy = text(formData, 'needed_by')
  if (neededBy && !isDateKey(neededBy)) finish('error', 'Enter the date as a calendar date.', back)
  const priority = text(formData, 'priority') || 'normal'
  if (!PRIORITY_ORDER.includes(priority as never)) finish('error', 'Choose a priority.', back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('open_marketing_request', {
    p_kind: text(formData, 'kind'), p_title: text(formData, 'title'), p_details: optional(formData, 'details'), p_priority: priority, p_needed_by: neededBy || null,
    p_course_id: UUID.test(text(formData, 'course_id')) ? text(formData, 'course_id') : null, p_campaign_id: UUID.test(text(formData, 'campaign_id')) ? text(formData, 'campaign_id') : null,
  })
  saved(error, 'Request sent to Marketing.', back, 'new')
}

export async function planRequestAction(formData: FormData) {
  const back = text(formData, 'return_to')
  await marketer(back)
  const neededBy = text(formData, 'needed_by')
  if (neededBy && !isDateKey(neededBy)) finish('error', 'Enter the due date as a calendar date.', back)
  const assignee = text(formData, 'assignee')
  const supabase = await createClient()
  const { error } = await supabase.rpc('plan_marketing_request', {
    p_request_id: text(formData, 'request_id'), p_version: Number(text(formData, 'version')), p_assignee: UUID.test(assignee) ? assignee : null,
    p_priority: text(formData, 'priority') || 'normal', p_needed_by: neededBy || null,
  })
  saved(error, 'Owner, priority and due date saved.', back, 'plan')
}

const STEP_MESSAGES: Record<string, string> = {
  start: 'Request started.', await: 'Request is waiting for information.', complete: 'Request completed.', decline: 'Request declined.',
  verify: 'Completion verified.', reopen: 'Request reopened.', cancel: 'Request cancelled.',
}

export async function stepRequestAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await getCurrentProfile()
  if (!profile?.is_active) finish('error', 'Sign in again.', back)
  // The button names the step, the request and the version the person saw: "start|<id>|<version>". A form may send them apart.
  const [step, requestId, version] = (text(formData, 'step').includes('|') ? text(formData, 'step') : `${text(formData, 'step')}|${text(formData, 'request_id')}|${text(formData, 'version')}`).split('|')
  if (!(step in STEP_MESSAGES) || !UUID.test(requestId)) finish('error', 'Choose a step for one request.', back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('step_marketing_request', { p_request_id: requestId, p_step: step, p_version: Number(version), p_note: optional(formData, 'note'), p_evidence: optional(formData, 'evidence') })
  saved(error, STEP_MESSAGES[step], back, 'step')
}

/** The person who asked answers the question of Marketing. The database checks that the request is theirs and waits. */
export async function answerRequestAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await getCurrentProfile()
  if (!profile?.is_active) finish('error', 'Sign in again.', back)
  const requestId = text(formData, 'request_id')
  const answer = text(formData, 'answer')
  if (!UUID.test(requestId)) finish('error', 'Request not found.', back)
  if (answer.length < 5) finish('error', 'Write the answer first.', back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('answer_marketing_request', { p_request_id: requestId, p_version: Number(text(formData, 'version')), p_answer: answer })
  saved(error, 'Answer sent. Marketing continues the work.', back)
}

export async function saveNonWorkingDayAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await getCurrentProfile()
  if (!profile?.is_active || profile.role !== 'administrator') finish('error', 'Only an administrator changes the non-working days.', back)
  const day = text(formData, 'day')
  if (!isDateKey(day)) finish('error', 'Choose a day.', back)
  const supabase = await createClient()
  const { error } = text(formData, 'remove') === 'yes'
    ? await supabase.from('non_working_days').delete().eq('day', day)
    : await supabase.from('non_working_days').insert({ day, label: optional(formData, 'label'), created_by: (profile as Profile).id })
  if (error?.code === '23505') finish('error', 'This day is already on the list.', back)
  saved(error, text(formData, 'remove') === 'yes' ? 'Day removed. Due dates already set stay as they are.' : 'Non-working day added. New due dates skip it.', back)
}

// Campaigns -----------------------------------------------------------------------------------------------

const money = (raw: string): number | null | undefined => {
  if (!raw) return null
  const value = Number(raw.replace(/[, ]/g, ''))
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : undefined
}

export async function saveCampaignAction(formData: FormData) {
  const back = text(formData, 'return_to')
  await marketer(back)
  const id = text(formData, 'campaign_id')
  const code = campaignCode(text(formData, 'code'))
  const channel = text(formData, 'channel')
  const status = text(formData, 'status') || 'draft'
  const budget = money(text(formData, 'planned_budget'))
  const spend = money(text(formData, 'actual_spend'))
  const startsOn = text(formData, 'starts_on')
  const endsOn = text(formData, 'ends_on')
  const landing = text(formData, 'landing_url')
  if (code.length < 3) finish('error', 'Give a campaign code of at least three letters or digits.', back)
  if (!(channel in CAMPAIGN_CHANNELS)) finish('error', 'Choose a channel.', back)
  if (!CAMPAIGN_STATUSES.includes(status as never)) finish('error', 'Choose a status.', back)
  if (budget === undefined || spend === undefined) finish('error', 'Enter budget and spend as amounts, zero or more.', back)
  if ((startsOn && !isDateKey(startsOn)) || (endsOn && !isDateKey(endsOn))) finish('error', 'Enter the dates as calendar dates.', back)
  if (startsOn && endsOn && endsOn < startsOn) finish('error', 'The end date is before the start date.', back)
  if (landing && !/^https:\/\/\S{3,500}$/.test(landing)) finish('error', 'The landing page address must start with https://.', back)
  const utm = Object.fromEntries(UTM_KEYS.map((key) => [key, text(formData, key)]))
  let trackingUrl: string | null = null
  if (landing && utm.utm_source && utm.utm_medium && utm.utm_campaign) {
    const built = buildTrackingUrl(landing, utm)
    if (built.errors.length) finish('error', built.errors[0], back)
    trackingUrl = built.url
    Object.assign(utm, { utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '' }, built.values)
  }
  const owner = text(formData, 'owner_id')
  const record = {
    code, name: text(formData, 'name'), description: optional(formData, 'description'), objective: optional(formData, 'objective'), campaign_type: optional(formData, 'campaign_type'),
    market: optional(formData, 'market'), business_stream: optional(formData, 'business_stream'), target_audience: optional(formData, 'target_audience'), channel,
    owner_id: UUID.test(owner) ? owner : null, starts_on: startsOn || null, ends_on: endsOn || null, status, planned_budget: budget, actual_spend: spend,
    currency: (text(formData, 'currency') || 'PHP').toUpperCase(), landing_url: landing || null, tracking_url: trackingUrl,
    ...Object.fromEntries(UTM_KEYS.map((key) => [key, utm[key] || null])),
    eloqua_ref: optional(formData, 'eloqua_ref'), salesforce_ref: optional(formData, 'salesforce_ref'), external_ref: optional(formData, 'external_ref'), remarks: optional(formData, 'remarks'),
  }
  const supabase = await createClient()
  if (!id) {
    const { data, error } = await supabase.from('campaigns').insert(record).select('id').single()
    if (error || !data) finish('error', databaseMessage(error ?? { message: '' }), back)
    revalidatePath(HOME, 'layout')
    redirect(`/marketing/campaigns/${(data as { id: string }).id}?message=${encodeURIComponent('Campaign created.')}`)
  }
  if (!UUID.test(id)) finish('error', 'Campaign not found.', back)
  // The version in the form is the one the person saw. A colleague's later save makes this one find no row.
  const { data, error } = await supabase.from('campaigns').update(record).eq('id', id).eq('version', Number(text(formData, 'version'))).select('id')
  if (!error && !data?.length) finish('error', 'This campaign changed after you opened the page. Review it again.', back)
  saved(error, 'Campaign saved.', back, 'edit')
}

/** Replaces the courses or the sessions of a campaign with the ticked ones. */
export async function saveCampaignScopeAction(formData: FormData) {
  const back = text(formData, 'return_to')
  await marketer(back)
  const campaignId = text(formData, 'campaign_id')
  const scope = text(formData, 'scope') === 'sessions' ? 'sessions' : 'courses'
  if (!UUID.test(campaignId)) finish('error', 'Campaign not found.', back)
  const column = scope === 'sessions' ? 'session_id' : 'course_id'
  const table = scope === 'sessions' ? 'campaign_sessions' : 'campaign_courses'
  const wanted = new Set(formData.getAll('ids').map(String).filter((value) => UUID.test(value)))
  if (wanted.size > 500) finish('error', 'Choose at most 500 records.', back)
  const supabase = await createClient()
  const current = await supabase.from(table).select(column).eq('campaign_id', campaignId).limit(1000)
  if (current.error) finish('error', databaseMessage(current.error), back)
  const have = new Set((current.data ?? []).map((item) => (item as unknown as Record<string, string>)[column]))
  const add = [...wanted].filter((value) => !have.has(value))
  const remove = [...have].filter((value) => !wanted.has(value))
  if (remove.length) {
    const { error } = await supabase.from(table).delete().eq('campaign_id', campaignId).in(column, remove)
    if (error) finish('error', databaseMessage(error), back)
  }
  if (add.length) {
    const { error } = await supabase.from(table).insert(add.map((value) => ({ campaign_id: campaignId, [column]: value })))
    if (error) finish('error', databaseMessage(error), back)
  }
  saved(null, scope === 'sessions' ? 'Sessions of the campaign saved.' : 'Courses of the campaign saved.', back, 'scope')
}

export async function saveTrackingLinkAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await marketer(back)
  const campaignId = text(formData, 'campaign_id')
  if (!UUID.test(campaignId)) finish('error', 'Campaign not found.', back)
  const supabase = await createClient()
  if (text(formData, 'remove')) {
    const { error } = await supabase.from('campaign_tracking_links').delete().eq('id', text(formData, 'remove')).eq('campaign_id', campaignId)
    saved(error, 'Tracking link removed.', back)
  }
  const built = buildTrackingUrl(text(formData, 'base_url'), Object.fromEntries(UTM_KEYS.map((key) => [key, text(formData, key)])))
  if (!built.url) finish('error', built.errors[0], back)
  const { error } = await supabase.from('campaign_tracking_links').insert({ campaign_id: campaignId, label: text(formData, 'label'), url: built.url, created_by: profile.id })
  saved(error, 'Tracking link saved. Nothing was published.', back, 'link')
}

export async function setLeadCampaignAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await getCurrentProfile()
  if (!profile?.is_active) finish('error', 'Sign in again.', back)
  const inquiryId = text(formData, 'inquiry_id')
  const campaignId = text(formData, 'campaign_id')
  if (!UUID.test(inquiryId) || !UUID.test(campaignId)) finish('error', 'Choose a campaign.', back)
  const supabase = await createClient()
  const { error } = text(formData, 'remove') === 'yes'
    ? await supabase.rpc('remove_lead_campaign', { p_inquiry_id: inquiryId, p_campaign_id: campaignId })
    : await supabase.rpc('set_lead_campaign', { p_inquiry_id: inquiryId, p_campaign_id: campaignId, p_primary: text(formData, 'primary') === 'yes', p_note: optional(formData, 'note') })
  if (!error) revalidatePath('/leads', 'layout')
  saved(error, text(formData, 'remove') === 'yes' ? 'Campaign removed from the lead.' : 'Campaign recorded on the lead. The lead source is unchanged.', back, 'campaign')
}

// Publication verification ------------------------------------------------------------------------------------

export async function verifyListingsAction(formData: FormData) {
  const back = text(formData, 'return_to')
  await marketer(back)
  const kind = text(formData, 'kind') === 'course' ? 'course' : 'session'
  const ids = [...new Set(formData.getAll('ids').map(String).filter((value) => UUID.test(value)))]
  if (!ids.length) finish('error', 'Tick at least one record.', back)
  const result = text(formData, 'result') === 'discrepancy' ? 'discrepancy' : 'ok'
  const url = text(formData, 'webshop_url')
  if (url && !/^https:\/\/\S{3,500}$/.test(url)) finish('error', 'The webshop address must start with https://.', back)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('record_webshop_verification', {
    p_kind: kind, p_ids: ids, p_result: result, p_evidence: text(formData, 'evidence'), p_note: optional(formData, 'note'), p_corrective_action: optional(formData, 'corrective_action'), p_webshop_url: url || null,
  })
  const count = Number(data ?? 0)
  saved(error, result === 'ok' ? `Check recorded for ${count} ${count === 1 ? 'record' : 'records'}.` : `Discrepancy recorded for ${count} ${count === 1 ? 'record' : 'records'}.`, back, 'check')
}

export async function resolveDiscrepancyAction(formData: FormData) {
  const back = text(formData, 'return_to')
  await marketer(back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('resolve_webshop_discrepancy', { p_kind: text(formData, 'kind') === 'course' ? 'course' : 'session', p_id: text(formData, 'id'), p_note: text(formData, 'note') })
  saved(error, 'Discrepancy resolved.', back, 'resolve')
}

// Imports ---------------------------------------------------------------------------------------------------

const MAX_FILE_BYTES = 5 * 1024 * 1024

export async function uploadImportAction(formData: FormData) {
  const back = text(formData, 'return_to') || '/marketing/reconciliation'
  await marketer(back)
  if (!await hasImportIntegrity()) finish('error', 'Reading files is switched off until the database update for import checks is in place.', back)
  const kind = text(formData, 'kind') as ImportKind
  if (!(kind in IMPORT_FIELDS)) finish('error', 'Choose what the file holds.', back)
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) finish('error', 'Choose a CSV file.', back)
  const upload = file as File
  if (upload.size > MAX_FILE_BYTES) finish('error', 'The file is larger than 5 MB.', back)
  if (/\.(xlsx|xls|xlsm)$/i.test(upload.name)) finish('error', 'Save the sheet as CSV in Excel, then load the CSV file.', back)
  const bytes = new Uint8Array(await upload.arrayBuffer())
  if (bytes.includes(0)) finish('error', 'This is not a text file. Save the sheet as CSV, then load the CSV file.', back)
  // A file in another encoding is refused. Reading it anyway would turn names and codes into wrong characters without a sign.
  let content = ''
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { finish('error', 'The file is not saved as UTF-8. In Excel choose Save as, CSV UTF-8, then load the file again.', back) }
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const parsed = parseCsv(content)
  if (parsed.errors.length) finish('error', parsed.errors[0], back)
  if (parsed.rows.length > MAX_IMPORT_ROWS) finish('error', `The file holds more than ${MAX_IMPORT_ROWS} rows.`, back)
  const chosen = Object.fromEntries(IMPORT_FIELDS[kind].map((field) => [field.key, text(formData, `column_${field.key}`)]).filter(([, value]) => value))
  const mapping = mapColumns(kind, parsed.headers, chosen)
  if (mapping.missing.length) finish('error', `Column not found: ${mapping.missing.map((field) => field.label).join(', ')}. The file has: ${parsed.headers.join(', ').slice(0, 300)}. Name your columns under "My file uses other column names".`, back)

  const supabase = await createClient()
  const [courses, products, prices, sessions, listings] = await Promise.all([
    fetchAll((from, to) => supabase.from('courses').select('id, code, title').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('course_webshop').select('course_id, pimcore_id, is_live').order('course_id').range(from, to)),
    fetchAll((from, to) => supabase.from('course_prices').select('course_id, learning_type, unit_price:amount, currency').eq('is_active', true).order('id').range(from, to)),
    kind === 'docebo_sessions' ? fetchAll((from, to) => supabase.from('sessions').select('id, session_number, course_id, learning_type, starts_at, ends_at, status, publication_status, offering_type, venues(name)').eq('offering_type', 'public').order('id').range(from, to)) : Promise.resolve({ data: [], error: null }),
    kind === 'docebo_sessions' ? fetchAll((from, to) => supabase.from('session_webshop').select('session_id, docebo_id, is_live, listed_starts_at, webshop_url').order('session_id').range(from, to)) : Promise.resolve({ data: [], error: null }),
  ])
  if (courses.error || products.error || prices.error || sessions.error || listings.error) finish('error', 'The portal records could not be read. Try again.', back)
  const productBy = new Map((products.data ?? []).map((item) => [(item as { course_id: string }).course_id, item as { pimcore_id: string | null; is_live: boolean }]))
  const portalCourses: PortalCourse[] = ((courses.data ?? []) as { id: string; code: string; title: string }[]).map((course) => ({
    ...course, pimcore_id: productBy.get(course.id)?.pimcore_id ?? null, product_live: Boolean(productBy.get(course.id)?.is_live),
    prices: ((prices.data ?? []) as { course_id: string; learning_type: string; unit_price: number; currency: string }[]).filter((price) => price.course_id === course.id),
  }))
  const listingBy = new Map((listings.data ?? []).map((item) => [(item as { session_id: string }).session_id, item as { docebo_id: string | null; is_live: boolean; listed_starts_at: string | null; webshop_url: string | null }]))
  const now = Date.now()
  const portalSessions: PortalSession[] = ((sessions.data ?? []) as unknown as { id: string; session_number: number; course_id: string; learning_type: string; starts_at: string; ends_at: string; status: string; publication_status: string; venues: { name: string } | null }[]).map((session) => ({
    id: session.id, session_number: session.session_number, course_id: session.course_id, learning_type: session.learning_type, date: manilaDateKey(session.starts_at), starts_at: session.starts_at, ends_at: session.ends_at, listed_starts_at: listingBy.get(session.id)?.listed_starts_at ?? null, webshop_url: listingBy.get(session.id)?.webshop_url ?? null, venue: session.venues?.name ?? null,
    docebo_id: listingBy.get(session.id)?.docebo_id ?? null, listing_live: Boolean(listingBy.get(session.id)?.is_live),
    open: session.publication_status === 'published' && ['scheduled', 'open'].includes(session.status) && Date.parse(session.starts_at) > now,
  }))
  const matched = kind === 'pimcore_products' ? matchProducts(parsed.rows, mapping.columns, portalCourses) : matchSessions(parsed.rows, mapping.columns, portalCourses, portalSessions)
  const earlier = await findImportByHash(kind, hash)
  const { data, error } = await supabase.rpc('create_import_preview', { p_kind: kind, p_file_name: upload.name.slice(0, 200) || 'import.csv', p_file_hash: hash, p_rows: matched, p_summary: importSummary(matched) })
  if (error || !data) finish('error', databaseMessage(error ?? { message: '' }), back)
  revalidatePath(HOME, 'layout')
  const note = earlier ? `This file was read before as ${displayBatchNumber(earlier.batch_number)}${earlier.status === 'applied' ? ' and recorded' : ''}. Rows already on record are skipped. ` : ''
  redirect(`/marketing/reconciliation?batch=${data}&message=${encodeURIComponent(`${note}File read. Nothing is recorded yet. Review the rows, then record the ones you choose.`)}`)
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Records rows of a read file (all ready rows, or the ticked ones), or rolls a recorded file back. */
export async function importBatchAction(formData: FormData) {
  const back = text(formData, 'return_to') || '/marketing/reconciliation'
  await marketer(back)
  const batchId = text(formData, 'batch_id')
  const step = text(formData, 'step')
  if (!UUID.test(batchId)) finish('error', 'Import not found.', back)
  if (!await hasImportIntegrity()) finish('error', 'Recording is switched off until the database update for import checks is in place.', back)
  const supabase = await createClient()
  if (step === 'revert') {
    const { data, error } = await supabase.rpc('revert_import_batch', { p_batch_id: batchId })
    saved(error, `Import rolled back for ${plural(Number(data ?? 0), 'record', 'records')}. A record that changed after the import stays as it is.`, back)
  }
  const ticked = formData.getAll('row').map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
  if (step === 'apply_ticked' && !ticked.length) finish('error', 'Tick at least one row.', back)
  const { data, error } = await supabase.rpc('apply_import_rows', { p_batch_id: batchId, p_row_ids: step === 'apply_ticked' ? ticked : null, p_confirm_deactivations: formData.get('confirm_deactivations') === 'yes' })
  const result = (data ?? {}) as { applied?: number; stale?: number }
  const parts = [`${plural(result.applied ?? 0, 'record', 'records')} recorded from the file.`]
  if (result.stale) parts.push(`${plural(result.stale, 'row was', 'rows were')} left out: the portal record changed after the file was read. Read the file again.`)
  // The database also counts rows that never wait, such as rows already on record. Only rows a person still decides on are named.
  const waiting = error ? 0 : (await getImportProgress(batchId)).waiting
  if (waiting) parts.push(`${plural(waiting, 'row waits', 'rows wait')} for a decision or a confirmation.`)
  saved(error, parts.join(' '), back)
}

const RESOLUTIONS = ['confirm_mapping', 'select_record', 'keep_portal', 'reject_match']

/** A person's decision on a row that disagrees with the portal or fits several records. */
export async function resolveImportRowAction(formData: FormData) {
  const back = text(formData, 'return_to') || '/marketing/reconciliation'
  await marketer(back)
  const rowId = Number(text(formData, 'row_id'))
  const resolution = text(formData, 'resolution')
  const reason = text(formData, 'reason')
  const target = text(formData, 'target')
  if (!Number.isInteger(rowId) || rowId <= 0) finish('error', 'Row not found.', back)
  if (!RESOLUTIONS.includes(resolution)) finish('error', 'Choose a decision.', back)
  if (reason.length < 3) finish('error', 'Give the reason for this decision.', back)
  if (resolution === 'select_record' && !UUID.test(target)) finish('error', 'Choose one of the listed portal records.', back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('resolve_import_row', { p_row_id: rowId, p_resolution: resolution, p_reason: reason.slice(0, 500), p_target: resolution === 'select_record' ? target : null })
  saved(error, resolution === 'confirm_mapping' || resolution === 'select_record' ? 'Decision recorded. The row is ready to record.' : 'Decision recorded. The portal record stays as it is.', back, 'row')
}
