/**
 * Reading export files from PIMCore (products) and Docebo (sessions) and matching their rows to portal records.
 * Nothing here writes. A match result is stored as a preview first. Products come before sessions,
 * because a session row is matched through its product.
 *
 * Three rules hold for every row:
 * 1. A value the file does not hold is unknown. It never counts as "no", and it never switches a live record off.
 * 2. A field counts as checked from outside only when the file holds it. The portal's own value is never put in its place.
 * 3. A row that disagrees with the portal (identifier, time, delivery mode) waits for a person's decision.
 */
export type ImportKind = 'pimcore_products' | 'docebo_sessions'
export type MatchStatus = 'matched' | 'unchanged' | 'unmatched' | 'ambiguous' | 'duplicate' | 'invalid' | 'review' | 'deactivation'

export const IMPORT_KIND_LABELS: Record<ImportKind, string> = { pimcore_products: 'PIMCore products', docebo_sessions: 'Docebo sessions' }
export const MATCH_LABELS: Record<MatchStatus, string> = {
  matched: 'Matched, ready to record', unchanged: 'Already on record', unmatched: 'No portal record found', ambiguous: 'More than one portal record fits', duplicate: 'Repeated in the file', invalid: 'Row not usable',
  review: 'Differs from the portal, needs a decision', deactivation: 'Would switch a live record off',
}

export interface ImportField { key: string; label: string; required: boolean; aliases: string[]; example: string }

export const IMPORT_FIELDS: Record<ImportKind, ImportField[]> = {
  pimcore_products: [
    { key: 'product_id', label: 'PIMCore product ID', required: true, aliases: ['product id', 'pimcore id', 'id', 'object id'], example: '31732' },
    { key: 'course_code', label: 'Course code or seminar number', required: true, aliases: ['course code', 'seminar number', 'seminar no', 'sku', 'code', 'product code'], example: 'PH-C00-SAMPLE-AW' },
    { key: 'title', label: 'Title', required: false, aliases: ['title', 'name', 'product name', 'course title'], example: 'Sample Awareness Course' },
    { key: 'published', label: 'Published', required: false, aliases: ['published', 'is published', 'status', 'active', 'live'], example: 'yes' },
    { key: 'price', label: 'Price', required: false, aliases: ['price', 'fee', 'list price', 'net price'], example: '8500' },
    { key: 'currency', label: 'Currency', required: false, aliases: ['currency'], example: 'PHP' },
  ],
  docebo_sessions: [
    { key: 'session_id', label: 'Docebo session ID', required: true, aliases: ['session id', 'docebo id', 'id', 'session code', 'ilt session id'], example: 'D-20001' },
    { key: 'course_code', label: 'Course code, seminar number or PIMCore product ID', required: true, aliases: ['course code', 'seminar number', 'seminar no', 'product id', 'pimcore id', 'sku', 'code'], example: 'PH-C00-SAMPLE-AW' },
    { key: 'start_date', label: 'Start date (YYYY-MM-DD)', required: true, aliases: ['start date', 'date', 'session date', 'starts', 'start'], example: '2027-03-15' },
    { key: 'start_time', label: 'Start time (HH:MM, Philippine time)', required: false, aliases: ['start time', 'time'], example: '09:00' },
    { key: 'end_time', label: 'End time (HH:MM, Philippine time)', required: false, aliases: ['end time', 'finish time', 'ends'], example: '17:00' },
    { key: 'delivery_mode', label: 'Delivery mode', required: false, aliases: ['delivery mode', 'mode', 'type', 'delivery', 'format'], example: 'Online' },
    { key: 'published', label: 'Published', required: false, aliases: ['published', 'is published', 'status', 'active', 'live'], example: 'yes' },
    { key: 'url', label: 'Webshop address', required: false, aliases: ['url', 'webshop url', 'link', 'webshop address'], example: 'https://academy.example.com/sample' },
  ],
}

const clean = (value: string) => value.replace(/^\uFEFF/, '').trim()
const norm = (value: string) => clean(value).toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ')
const cell = (value: string) => /[",;\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value

/** A CSV file with the column names the import knows, and one sample row made of example values. */
export function importTemplate(kind: ImportKind): string {
  const fields = IMPORT_FIELDS[kind]
  return `${fields.map((field) => cell(field.key)).join(',')}\r\n${fields.map((field) => cell(field.example)).join(',')}\r\n`
}

export interface ParsedFile { headers: string[]; rows: string[][]; errors: string[] }

export const MAX_IMPORT_ROWS = 5000

/** Reads CSV text: comma or semicolon, quoted cells, quotes doubled inside a cell, any line ending, an optional byte order mark. */
export function parseCsv(text: string): ParsedFile {
  const source = text.replace(/^\uFEFF/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const count = (mark: string) => { let total = 0; let quoted = false; for (const char of firstLine) { if (char === '"') quoted = !quoted; else if (char === mark && !quoted) total += 1 } return total }
  const delimiter = count(';') > count(',') ? ';' : count('\t') > count(',') ? '\t' : ','
  const records: string[][] = []
  let record: string[] = []
  let value = ''
  let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { value += '"'; index += 1 }
      else if (char === '"') quoted = false
      else value += char
    } else if (char === '"' && value === '') quoted = true
    else if (char === delimiter) { record.push(value); value = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1
      record.push(value); value = ''
      records.push(record); record = []
    } else value += char
  }
  if (value !== '' || record.length) { record.push(value); records.push(record) }
  const errors: string[] = []
  if (quoted) errors.push('A quoted cell is not closed. Check the file.')
  const filled = records.filter((cells) => cells.some((item) => item.trim() !== ''))
  if (!filled.length) return { headers: [], rows: [], errors: ['The file is empty.'] }
  const headers = filled[0].map(clean)
  const rows = filled.slice(1).map((cells) => headers.map((_, index) => (cells[index] ?? '').trim()))
  if (!rows.length) errors.push('The file has column names and no rows.')
  if (rows.length > MAX_IMPORT_ROWS) errors.push(`The file holds ${rows.length} rows. The limit is ${MAX_IMPORT_ROWS}.`)
  if (new Set(headers.map(norm)).size !== headers.length) errors.push('Two columns share one name.')
  return { headers, rows, errors }
}

export interface ColumnMapping { columns: Record<string, number>; missing: ImportField[] }

/** Finds each field's column: by the name the user gave for it, else by the field key or one of its known names. */
export function mapColumns(kind: ImportKind, headers: string[], chosen: Record<string, string> = {}): ColumnMapping {
  const names = headers.map(norm)
  const columns: Record<string, number> = {}
  const missing: ImportField[] = []
  const taken = new Set<number>()
  for (const field of IMPORT_FIELDS[kind]) {
    const wanted = chosen[field.key] ? [norm(chosen[field.key])] : [norm(field.key), ...field.aliases.map(norm)]
    const index = wanted.map((name) => names.findIndex((header, at) => header === name && !taken.has(at))).find((at) => at >= 0)
    if (index === undefined) { if (field.required || chosen[field.key]) missing.push(field) } else { columns[field.key] = index; taken.add(index) }
  }
  return { columns, missing }
}

export type Publication = 'published' | 'unpublished' | 'unknown' | 'invalid'

/** Reads a publication cell. An empty cell is unknown, never "not published". A word outside the known ones is invalid. */
export function publication(value: string): Publication {
  const text = value.trim().toLowerCase()
  if (!text) return 'unknown'
  if (['yes', 'y', 'true', '1', 'published', 'active', 'live', 'enabled'].includes(text)) return 'published'
  if (['no', 'n', 'false', '0', 'unpublished', 'inactive', 'draft', 'not live', 'disabled'].includes(text)) return 'unpublished'
  return 'invalid'
}

export function truthy(value: string): boolean | null {
  const state = publication(value)
  return state === 'published' ? true : state === 'unpublished' ? false : null
}

/** True for a day that exists, written as YYYY-MM-DD. 2027-02-30 is refused. */
export function isCalendarDate(value: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!parts) return false
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  if (year < 2000 || year > 2100) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** Reads an amount such as 8500, 8,500 or 8 500.50. Anything else, and a negative amount, gives null. */
export function parseAmount(value: string): number | null {
  const text = value.trim().replace(/[ \u00A0]/g, '')
  if (!/^\d{1,3}(,\d{3})*(\.\d+)?$/.test(text) && !/^\d+(\.\d+)?$/.test(text)) return null
  const amount = Number(text.replaceAll(',', ''))
  return Number.isFinite(amount) ? amount : null
}

export function deliveryMode(value: string): 'classroom' | 'virtual' | 'onsite' | 'e_learning' | null {
  const text = norm(value)
  if (!text) return null
  if (/(e ?learning|self ?paced|wbt)/.test(text)) return 'e_learning'
  if (/(online|virtual|vilt|webinar|remote)/.test(text)) return 'virtual'
  if (/(on ?site|in ?house|client)/.test(text)) return 'onsite'
  if (/(classroom|face to face|f2f|ilt|public)/.test(text)) return 'classroom'
  return null
}

// What a check covers -------------------------------------------------------------------------------------

export type VerificationField = 'course_identity' | 'external_product_id' | 'external_session_id' | 'training_date' | 'start_time' | 'end_time' | 'delivery_mode' | 'publication_status' | 'venue' | 'price' | 'webshop_url'

export const VERIFICATION_FIELD_LABELS: Record<VerificationField, string> = {
  course_identity: 'Course', external_product_id: 'PIMCore product ID', external_session_id: 'Docebo session ID', training_date: 'Training date', start_time: 'Start time', end_time: 'End time',
  delivery_mode: 'Delivery mode', publication_status: 'Publication status', venue: 'Venue', price: 'Price', webshop_url: 'Webshop address',
}

/** Every field a file of this kind is able to confirm. */
export const VERIFICATION_FIELDS: Record<ImportKind, VerificationField[]> = {
  pimcore_products: ['course_identity', 'external_product_id', 'publication_status', 'price'],
  docebo_sessions: ['course_identity', 'external_session_id', 'training_date', 'start_time', 'end_time', 'delivery_mode', 'publication_status', 'venue', 'price', 'webshop_url'],
}

/** The fields that must all be confirmed by the file before a record counts as externally verified. The database keeps the same lists. */
export const REQUIRED_FIELDS: Record<ImportKind, VerificationField[]> = {
  pimcore_products: ['course_identity', 'external_product_id', 'publication_status'],
  docebo_sessions: ['course_identity', 'external_session_id', 'training_date', 'start_time', 'delivery_mode', 'publication_status'],
}

export type RowAction = 'create' | 'update' | 'deactivate' | 'none'
export type RowFlag = 'missing_info' | 'invalid_value' | 'conflict_identifier' | 'conflict_time' | 'conflict_mode' | 'conflict_status' | 'price_differs'
export const FLAG_LABELS: Record<RowFlag, string> = {
  missing_info: 'Missing information', invalid_value: 'Invalid value', conflict_identifier: 'Conflicting identifier', conflict_time: 'Time differs', conflict_mode: 'Delivery mode differs',
  conflict_status: 'Status differs', price_differs: 'Price differs',
}
const CONFLICTS: RowFlag[] = ['conflict_identifier', 'conflict_time', 'conflict_mode', 'conflict_status']

export interface FieldChange {
  field: VerificationField
  existing: string | null
  imported: string | null
  /** What recording the row does to this field. */
  action: 'record' | 'replace' | 'keep' | 'switch_off' | 'compare'
  result: 'ok' | 'missing' | 'invalid' | 'conflict'
  risk: 'low' | 'medium' | 'high'
}
export const CHANGE_ACTION_LABELS: Record<FieldChange['action'], string> = { record: 'Record the file value', replace: 'Replace the portal value', keep: 'Keep the portal value', switch_off: 'Switch the live record off', compare: 'Compare only' }
export const CHANGE_RESULT_LABELS: Record<FieldChange['result'], string> = { ok: 'Agrees or usable', missing: 'Not in the file, stays unverified', invalid: 'Not understood, stays unverified', conflict: 'Differs from the portal' }

export interface Candidate { id: string; label: string }

export interface ImportRow {
  row_number: number
  external_id: string | null
  payload: Record<string, string | boolean | null>
  match_status: MatchStatus
  course_id: string | null
  session_id: string | null
  message: string | null
  action: RowAction
  flags: RowFlag[]
  changes: FieldChange[]
  verified_fields: VerificationField[]
  unverified_fields: VerificationField[]
  expected: Record<string, string | boolean | null> | null
  candidates: Candidate[] | null
}

export interface PortalCourse { id: string; code: string; title: string; pimcore_id: string | null; product_live: boolean; prices: { learning_type: string; unit_price: number; currency: string }[] }
export interface PortalSession { id: string; session_number: number; course_id: string; learning_type: string; date: string; starts_at: string; ends_at?: string; docebo_id: string | null; listing_live: boolean; listed_starts_at?: string | null; webshop_url?: string | null; venue?: string | null; open: boolean }

const key = (value: string) => value.trim().toLowerCase()
const at = (cells: string[], columns: Record<string, number>, field: string) => columns[field] === undefined ? '' : cells[columns[field]] ?? ''
const manilaClock = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(11, 16)
const sessionLabel = (value: number) => `SES-${String(value).padStart(5, '0')}`

/** Collects the field by field result of one row and turns it into the row's lists. */
class RowReview {
  changes: FieldChange[] = []
  flags = new Set<RowFlag>()
  notes: string[] = []
  add(change: FieldChange, flag?: RowFlag, note?: string) { this.changes.push(change); if (flag) this.flags.add(flag); if (note) this.notes.push(note) }
  /** The publication cell against the live flag on record. Returns true when recording would switch a live record off. */
  publication(text: string, state: Publication, existingLive: boolean, hasRecord: boolean): boolean {
    const existing = existingLive ? 'Live' : hasRecord ? 'Not live' : null
    if (state === 'unknown') { this.add({ field: 'publication_status', existing, imported: null, action: 'keep', result: 'missing', risk: 'low' }, 'missing_info', hasRecord ? 'The file has no publication value. The status on record stays.' : 'The file has no publication value. The status is recorded as unknown.'); return false }
    if (state === 'invalid') { this.add({ field: 'publication_status', existing, imported: text, action: 'keep', result: 'invalid', risk: 'medium' }, 'invalid_value', `Publication value "${text.slice(0, 40)}" is not understood. The status on record stays. Check it by hand.`); return false }
    if (state === 'published') { this.add({ field: 'publication_status', existing, imported: text, action: existingLive ? 'keep' : 'record', result: 'ok', risk: 'low' }); return false }
    if (existingLive) { this.add({ field: 'publication_status', existing, imported: text, action: 'switch_off', result: 'ok', risk: 'high' }, undefined, 'The file shows this live record as not published. Recording it switches the record off and needs your confirmation.'); return true }
    this.add({ field: 'publication_status', existing, imported: text, action: hasRecord ? 'keep' : 'record', result: 'ok', risk: 'low' })
    return false
  }
  lists(kind: ImportKind): { verified_fields: VerificationField[]; unverified_fields: VerificationField[] } {
    const verified = VERIFICATION_FIELDS[kind].filter((field) => this.changes.some((change) => change.field === field && change.result === 'ok' && change.imported !== null))
    return { verified_fields: verified, unverified_fields: VERIFICATION_FIELDS[kind].filter((field) => !verified.includes(field)) }
  }
  get conflict() { return CONFLICTS.some((flag) => this.flags.has(flag)) }
}

const emptyLists = (kind: ImportKind, verified: VerificationField[] = []) => ({ verified_fields: verified, unverified_fields: VERIFICATION_FIELDS[kind].filter((field) => !verified.includes(field)) })

export function matchProducts(rows: string[][], columns: Record<string, number>, courses: PortalCourse[]): ImportRow[] {
  const kind: ImportKind = 'pimcore_products'
  const byCode = new Map<string, PortalCourse[]>()
  const byProduct = new Map<string, PortalCourse>()
  for (const course of courses) { byCode.set(key(course.code), [...(byCode.get(key(course.code)) ?? []), course]); if (course.pimcore_id) byProduct.set(key(course.pimcore_id), course) }
  const seenProduct = new Map<string, number>()
  const seenCourse = new Map<string, number>()
  return rows.map((cells, index) => {
    const row_number = index + 2
    const productId = at(cells, columns, 'product_id')
    const code = at(cells, columns, 'course_code')
    const publishedText = at(cells, columns, 'published')
    const state = publication(publishedText)
    const price = at(cells, columns, 'price')
    const currency = at(cells, columns, 'currency').toUpperCase()
    const payload: ImportRow['payload'] = { course_code: code || null, title: at(cells, columns, 'title') || null, published: state === 'published' ? true : state === 'unpublished' ? false : null, published_text: publishedText || null, price: price || null, currency: currency || null }
    const plain = (match_status: MatchStatus, message: string | null, course: PortalCourse | null = null, more: Partial<ImportRow> = {}): ImportRow => ({
      row_number, external_id: productId || null, payload, match_status, course_id: course?.id ?? null, session_id: null, message, action: 'none', flags: [], changes: [], ...emptyLists(kind), expected: null, candidates: null, ...more,
    })
    if (!productId) return plain('invalid', 'No product ID in this row.')
    if (productId.length > 80) return plain('invalid', 'The product ID is longer than 80 characters.')
    if (!code) return plain('invalid', 'No course code in this row.')
    if (seenProduct.has(key(productId))) return plain('duplicate', `Product ID ${productId} is also in row ${seenProduct.get(key(productId))}.`)
    seenProduct.set(key(productId), row_number)
    const found = byCode.get(key(code)) ?? []
    if (!found.length) return plain('unmatched', `No portal course has the code ${code}.`)
    if (found.length > 1) return plain('ambiguous', `${found.length} portal courses share the code ${code}. Choose the course by hand.`, null, { candidates: found.map((course) => ({ id: course.id, label: `${course.code} · ${course.title}` })), ...emptyLists(kind, ['external_product_id']) })
    const course = found[0]
    if (seenCourse.has(course.id)) return plain('duplicate', `Row ${seenCourse.get(course.id)} already names a product for ${course.code}.`, course)
    seenCourse.set(course.id, row_number)

    const review = new RowReview()
    review.add({ field: 'course_identity', existing: course.code, imported: code, action: 'compare', result: 'ok', risk: 'low' })
    const holder = byProduct.get(key(productId))
    if (course.pimcore_id && key(course.pimcore_id) !== key(productId)) {
      review.add({ field: 'external_product_id', existing: course.pimcore_id, imported: productId, action: 'replace', result: 'conflict', risk: 'high' }, 'conflict_identifier', `The portal holds another product ID (${course.pimcore_id}). It stays until you decide.`)
    } else if (holder && holder.id !== course.id) {
      review.add({ field: 'external_product_id', existing: null, imported: productId, action: 'record', result: 'conflict', risk: 'high' }, 'conflict_identifier', `Product ID ${productId} is on record for ${holder.code}.`)
    } else review.add({ field: 'external_product_id', existing: course.pimcore_id, imported: productId, action: course.pimcore_id ? 'keep' : 'record', result: 'ok', risk: 'low' })
    const switchOff = review.publication(publishedText, state, course.product_live, Boolean(course.pimcore_id))
    if (!price) review.add({ field: 'price', existing: course.prices.map((item) => `${item.unit_price} ${item.currency}`).join(' / ') || null, imported: null, action: 'compare', result: 'missing', risk: 'low' })
    else {
      const amount = parseAmount(price)
      const comparable = course.prices.filter((item) => !currency || item.currency === currency)
      const existing = comparable.map((item) => `${item.unit_price} ${item.currency}`).join(' / ') || null
      const imported = `${price}${currency ? ` ${currency}` : ''}`
      if (amount === null) review.add({ field: 'price', existing, imported, action: 'compare', result: 'invalid', risk: 'medium' }, 'invalid_value', `Price "${price.slice(0, 30)}" is not a number.`)
      else if (currency && !/^[A-Z]{3}$/.test(currency)) review.add({ field: 'price', existing, imported, action: 'compare', result: 'invalid', risk: 'medium' }, 'invalid_value', `Currency "${currency.slice(0, 10)}" is not a three-letter code.`)
      else if (!comparable.length) review.add({ field: 'price', existing: null, imported, action: 'compare', result: 'missing', risk: 'low' }, undefined, `The portal has no standard price${currency ? ` in ${currency}` : ''} to compare with ${price}.`)
      else if (!comparable.some((item) => Number(item.unit_price) === amount)) review.add({ field: 'price', existing, imported, action: 'compare', result: 'conflict', risk: 'medium' }, 'price_differs', `Price differs: file ${imported}, portal ${existing}. The import does not change prices.`)
      else review.add({ field: 'price', existing, imported, action: 'compare', result: 'ok', risk: 'low' })
    }
    const same = course.pimcore_id !== null && key(course.pimcore_id) === key(productId) && (payload.published === null || payload.published === course.product_live)
    const match_status: MatchStatus = review.conflict ? 'review' : switchOff ? 'deactivation' : same ? 'unchanged' : 'matched'
    const action: RowAction = match_status === 'unchanged' ? 'none' : switchOff ? 'deactivate' : course.pimcore_id ? 'update' : 'create'
    return plain(match_status, review.notes.join(' ').slice(0, 500) || null, course, { action, flags: [...review.flags], changes: review.changes, ...review.lists(kind), expected: { external_id: course.pimcore_id, is_live: course.product_live } })
  })
}

export function matchSessions(rows: string[][], columns: Record<string, number>, courses: PortalCourse[], sessions: PortalSession[]): ImportRow[] {
  const kind: ImportKind = 'docebo_sessions'
  const courseByKey = new Map<string, PortalCourse[]>()
  const add = (name: string | null, course: PortalCourse) => { if (name) courseByKey.set(key(name), [...(courseByKey.get(key(name)) ?? []).filter((item) => item.id !== course.id), course]) }
  for (const course of courses) { add(course.code, course); add(course.pimcore_id, course) }
  const byListing = new Map<string, PortalSession>()
  for (const session of sessions) if (session.docebo_id) byListing.set(key(session.docebo_id), session)
  const seenListing = new Map<string, number>()
  const seenSession = new Map<string, number>()
  const clock = /^([01]?\d|2[0-3]):[0-5]\d$/
  return rows.map((cells, index) => {
    const row_number = index + 2
    const listingId = at(cells, columns, 'session_id')
    const code = at(cells, columns, 'course_code')
    const date = at(cells, columns, 'start_date')
    const time = at(cells, columns, 'start_time')
    const endTime = at(cells, columns, 'end_time')
    const modeText = at(cells, columns, 'delivery_mode')
    const mode = deliveryMode(modeText)
    const publishedText = at(cells, columns, 'published')
    const state = publication(publishedText)
    const url = at(cells, columns, 'url')
    const goodUrl = /^https:\/\/\S{3,500}$/.test(url)
    const payload: ImportRow['payload'] = { course_code: code || null, start_date: date || null, start_time: time || null, end_time: endTime || null, delivery_mode: modeText || null, published: state === 'published' ? true : state === 'unpublished' ? false : null, published_text: publishedText || null, url: goodUrl ? url : null, starts_at: null }
    const plain = (match_status: MatchStatus, message: string | null, session: PortalSession | null = null, course: PortalCourse | null = null, more: Partial<ImportRow> = {}): ImportRow => ({
      row_number, external_id: listingId || null, payload, match_status, course_id: course?.id ?? session?.course_id ?? null, session_id: session?.id ?? null, message, action: 'none', flags: [], changes: [], ...emptyLists(kind), expected: null, candidates: null, ...more,
    })
    if (!listingId) return plain('invalid', 'No session ID in this row.')
    if (listingId.length > 80) return plain('invalid', 'The session ID is longer than 80 characters.')
    if (!code) return plain('invalid', 'No course code in this row.')
    if (!isCalendarDate(date)) return plain('invalid', `Start date "${date.slice(0, 30)}" is not a day of the calendar as YYYY-MM-DD.`)
    if (time && !clock.test(time)) return plain('invalid', `Start time "${time.slice(0, 20)}" is not a time as HH:MM.`)
    if (endTime && !clock.test(endTime)) return plain('invalid', `End time "${endTime.slice(0, 20)}" is not a time as HH:MM.`)
    if (seenListing.has(key(listingId))) return plain('duplicate', `Session ID ${listingId} is also in row ${seenListing.get(key(listingId))}.`)
    seenListing.set(key(listingId), row_number)
    const found = courseByKey.get(key(code)) ?? []
    if (!found.length) return plain('unmatched', `No portal course has the code or product ID ${code}. Import the PIMCore products first.`)
    if (found.length > 1) return plain('ambiguous', `${found.length} portal courses fit ${code}. Correct the code in the file.`)
    const course = found[0]
    const onDate = sessions.filter((session) => session.course_id === course.id && session.date === date)
    if (!onDate.length) return plain('unmatched', `${course.code} has no public session on ${date} in the portal.`, null, course)
    const fits = onDate.length > 1 && mode ? onDate.filter((session) => session.learning_type === mode) : onDate
    if (fits.length !== 1) return plain('ambiguous', `${course.code} has ${onDate.length} sessions on ${date}${mode && fits.length !== onDate.length ? `, ${fits.length} with this delivery mode` : ''}. Choose the session by hand.`, null, course, {
      candidates: onDate.map((session) => ({ id: session.id, label: `${sessionLabel(session.session_number)} · ${session.learning_type.replace('_', '-')} · ${manilaClock(session.starts_at)}` })), ...emptyLists(kind, ['external_session_id']),
    })
    const session = fits[0]
    if (seenSession.has(session.id)) return plain('duplicate', `Row ${seenSession.get(session.id)} already names a listing for this session.`, session, course)
    seenSession.set(session.id, row_number)

    const review = new RowReview()
    review.add({ field: 'course_identity', existing: course.code, imported: code, action: 'compare', result: 'ok', risk: 'low' })
    const holder = byListing.get(key(listingId))
    if (session.docebo_id && key(session.docebo_id) !== key(listingId)) {
      review.add({ field: 'external_session_id', existing: session.docebo_id, imported: listingId, action: 'replace', result: 'conflict', risk: 'high' }, 'conflict_identifier', `The portal holds another session ID (${session.docebo_id}). It stays until you decide.`)
    } else if (holder && holder.id !== session.id) {
      review.add({ field: 'external_session_id', existing: null, imported: listingId, action: 'record', result: 'conflict', risk: 'high' }, 'conflict_identifier', `Session ID ${listingId} is on record for ${sessionLabel(holder.session_number)}.`)
    } else review.add({ field: 'external_session_id', existing: session.docebo_id, imported: listingId, action: session.docebo_id ? 'keep' : 'record', result: 'ok', risk: 'low' })
    review.add({ field: 'training_date', existing: session.date, imported: date, action: 'compare', result: 'ok', risk: 'low' })
    const portalStart = manilaClock(session.starts_at)
    let listed: string | null = null
    const onRecord = (iso: string) => Boolean(session.listed_starts_at) && Date.parse(session.listed_starts_at as string) === Date.parse(iso)
    if (!time) review.add({ field: 'start_time', existing: portalStart, imported: null, action: 'keep', result: 'missing', risk: 'low' }, 'missing_info', 'The file has no start time. The start time stays unverified.')
    else {
      listed = new Date(`${date}T${time.padStart(5, '0')}:00+08:00`).toISOString()
      payload.starts_at = listed
      if (Date.parse(listed) !== Date.parse(session.starts_at)) review.add({ field: 'start_time', existing: portalStart, imported: time.padStart(5, '0'), action: 'record', result: 'conflict', risk: 'high' }, 'conflict_time', `Start time differs: file ${time.padStart(5, '0')}, portal ${portalStart}.`)
      else review.add({ field: 'start_time', existing: portalStart, imported: time.padStart(5, '0'), action: onRecord(listed) ? 'keep' : 'record', result: 'ok', risk: 'low' })
    }
    const portalEnd = session.ends_at ? manilaClock(session.ends_at) : null
    if (!endTime) review.add({ field: 'end_time', existing: portalEnd, imported: null, action: 'compare', result: 'missing', risk: 'low' })
    else if (portalEnd && portalEnd !== endTime.padStart(5, '0')) review.add({ field: 'end_time', existing: portalEnd, imported: endTime.padStart(5, '0'), action: 'compare', result: 'conflict', risk: 'medium' }, 'conflict_time', `End time differs: file ${endTime.padStart(5, '0')}, portal ${portalEnd}.`)
    else review.add({ field: 'end_time', existing: portalEnd, imported: endTime.padStart(5, '0'), action: 'compare', result: portalEnd ? 'ok' : 'missing', risk: 'low' })
    const portalMode = session.learning_type.replace('_', '-')
    if (!modeText) review.add({ field: 'delivery_mode', existing: portalMode, imported: null, action: 'compare', result: 'missing', risk: 'low' })
    else if (!mode) review.add({ field: 'delivery_mode', existing: portalMode, imported: modeText, action: 'compare', result: 'invalid', risk: 'medium' }, 'invalid_value', `Delivery mode "${modeText.slice(0, 30)}" is not understood.`)
    else if (mode !== session.learning_type) review.add({ field: 'delivery_mode', existing: portalMode, imported: modeText, action: 'compare', result: 'conflict', risk: 'high' }, 'conflict_mode', `Delivery mode differs: file ${modeText}, portal ${portalMode}.`)
    else review.add({ field: 'delivery_mode', existing: portalMode, imported: modeText, action: 'compare', result: 'ok', risk: 'low' })
    const switchOff = review.publication(publishedText, state, session.listing_live, Boolean(session.docebo_id))
    if (!session.open && state === 'published') { review.flags.add('conflict_status'); review.notes.push('The portal session is not on sale and the file shows it published. The listing needs removal.') }
    review.add({ field: 'venue', existing: session.venue ?? null, imported: null, action: 'compare', result: 'missing', risk: 'low' })
    review.add({ field: 'price', existing: null, imported: null, action: 'compare', result: 'missing', risk: 'low' })
    if (!url) review.add({ field: 'webshop_url', existing: session.webshop_url ?? null, imported: null, action: 'keep', result: 'missing', risk: 'low' })
    else if (!goodUrl) review.add({ field: 'webshop_url', existing: session.webshop_url ?? null, imported: url.slice(0, 80), action: 'keep', result: 'invalid', risk: 'low' }, 'invalid_value', 'The webshop address does not start with https://. It is left out.')
    else review.add({ field: 'webshop_url', existing: session.webshop_url ?? null, imported: url, action: session.webshop_url === url ? 'keep' : session.webshop_url ? 'replace' : 'record', result: 'ok', risk: 'low' })
    if (state === 'published' && !listed && !session.listing_live && !review.conflict) review.notes.push('Without a start time the listing is recorded and not marked live.')

    const sameTime = !listed || (session.listed_starts_at ? Date.parse(session.listed_starts_at) === Date.parse(listed) : false)
    // A webshop address that is new to the portal is a change to record, so the row is not "already on record".
    const sameUrl = !goodUrl || session.webshop_url === undefined || session.webshop_url === url
    const same = session.docebo_id !== null && key(session.docebo_id) === key(listingId) && (payload.published === null || payload.published === session.listing_live) && sameTime && sameUrl
    const match_status: MatchStatus = review.conflict ? 'review' : switchOff ? 'deactivation' : same ? 'unchanged' : 'matched'
    const action: RowAction = match_status === 'unchanged' ? 'none' : switchOff ? 'deactivate' : session.docebo_id ? 'update' : 'create'
    return plain(match_status, review.notes.join(' ').slice(0, 500) || null, session, course, { action, flags: [...review.flags], changes: review.changes, ...review.lists(kind), expected: { external_id: session.docebo_id, is_live: session.listing_live, starts_at: session.starts_at } })
  })
}

export const SUMMARY_KEYS = ['total', 'valid', 'new', 'unchanged', 'updates', 'deactivations', 'missing_info', 'invalid_values', 'duplicates', 'ambiguous', 'conflicting_identifiers', 'blocked', 'manual_review'] as const
export type SummaryKey = (typeof SUMMARY_KEYS)[number]
export const SUMMARY_LABELS: Record<SummaryKey, string> = {
  total: 'Rows in the file', valid: 'Usable rows', new: 'New records', unchanged: 'Unchanged', updates: 'Proposed updates', deactivations: 'Proposed deactivations', missing_info: 'Rows with missing information',
  invalid_values: 'Rows with an invalid value', duplicates: 'Duplicates', ambiguous: 'Ambiguous matches', conflicting_identifiers: 'Conflicting identifiers', blocked: 'Blocked rows', manual_review: 'Rows for manual review',
}
export type ImportSummary = Record<MatchStatus, number> & Record<SummaryKey, number>

/** Counts for the preview. "Blocked" rows are never recorded. "Manual review" rows wait for a person's decision. */
export function importSummary(rows: Pick<ImportRow, 'match_status' | 'action' | 'flags'>[]): ImportSummary {
  const summary: ImportSummary = { matched: 0, unchanged: 0, unmatched: 0, ambiguous: 0, duplicate: 0, invalid: 0, review: 0, deactivation: 0, total: rows.length, valid: 0, new: 0, updates: 0, deactivations: 0, missing_info: 0, invalid_values: 0, duplicates: 0, conflicting_identifiers: 0, blocked: 0, manual_review: 0 }
  for (const row of rows) {
    const status = row.match_status
    if (status === 'unchanged') summary.unchanged += 1
    else summary[status] += 1
    if (status === 'ambiguous') summary.manual_review += 1
    if (status !== 'invalid') summary.valid += 1
    if (status === 'matched' && row.action === 'create') summary.new += 1
    if (status === 'matched' && row.action === 'update') summary.updates += 1
    if (status === 'deactivation') summary.deactivations += 1
    if (status === 'review') summary.manual_review += 1
    if (status === 'duplicate') summary.duplicates += 1
    if (status === 'unmatched' || status === 'duplicate' || status === 'invalid') summary.blocked += 1
    if (row.flags.includes('missing_info')) summary.missing_info += 1
    if (row.flags.includes('invalid_value') || status === 'invalid') summary.invalid_values += 1
    if (row.flags.includes('conflict_identifier')) summary.conflicting_identifiers += 1
  }
  return summary
}

/** The rows that were not recorded, as a CSV file a person can correct and load again. */
export function rejectedReport(rows: Pick<ImportRow, 'row_number' | 'external_id' | 'match_status' | 'message' | 'payload'>[]): string {
  const lines = [['row', 'external_id', 'result', 'message', 'course_code', 'start_date'].join(',')]
  for (const row of rows) {
    if (!['unmatched', 'ambiguous', 'duplicate', 'invalid'].includes(row.match_status)) continue
    lines.push([String(row.row_number), row.external_id ?? '', MATCH_LABELS[row.match_status], row.message ?? '', String(row.payload.course_code ?? ''), String(row.payload.start_date ?? '')].map(cell).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}
