/**
 * Reading export files from Pimcore (products) and Docebo (sessions) and matching their rows to portal records.
 * Nothing here writes. A match result is stored as a preview first. Products come before sessions,
 * because a session row is matched through its product.
 */
export type ImportKind = 'pimcore_products' | 'docebo_sessions'
export type MatchStatus = 'matched' | 'unchanged' | 'unmatched' | 'ambiguous' | 'duplicate' | 'invalid'

export const IMPORT_KIND_LABELS: Record<ImportKind, string> = { pimcore_products: 'Pimcore products', docebo_sessions: 'Docebo sessions' }
export const MATCH_LABELS: Record<MatchStatus, string> = {
  matched: 'Matched, will be recorded', unchanged: 'Already on record', unmatched: 'No portal record found', ambiguous: 'More than one portal record fits', duplicate: 'Repeated in the file', invalid: 'Row not usable',
}

export interface ImportField { key: string; label: string; required: boolean; aliases: string[]; example: string }

export const IMPORT_FIELDS: Record<ImportKind, ImportField[]> = {
  pimcore_products: [
    { key: 'product_id', label: 'Pimcore product ID', required: true, aliases: ['product id', 'pimcore id', 'id', 'object id'], example: '31732' },
    { key: 'course_code', label: 'Course code or seminar number', required: true, aliases: ['course code', 'seminar number', 'seminar no', 'sku', 'code', 'product code'], example: 'PH-C00-SAMPLE-AW' },
    { key: 'title', label: 'Title', required: false, aliases: ['title', 'name', 'product name', 'course title'], example: 'Sample Awareness Course' },
    { key: 'published', label: 'Published', required: false, aliases: ['published', 'is published', 'status', 'active', 'live'], example: 'yes' },
    { key: 'price', label: 'Price', required: false, aliases: ['price', 'fee', 'list price', 'net price'], example: '8500' },
    { key: 'currency', label: 'Currency', required: false, aliases: ['currency'], example: 'PHP' },
  ],
  docebo_sessions: [
    { key: 'session_id', label: 'Docebo session ID', required: true, aliases: ['session id', 'docebo id', 'id', 'session code', 'ilt session id'], example: 'D-20001' },
    { key: 'course_code', label: 'Course code, seminar number or Pimcore product ID', required: true, aliases: ['course code', 'seminar number', 'seminar no', 'product id', 'pimcore id', 'sku', 'code'], example: 'PH-C00-SAMPLE-AW' },
    { key: 'start_date', label: 'Start date (YYYY-MM-DD)', required: true, aliases: ['start date', 'date', 'session date', 'starts', 'start'], example: '2027-03-15' },
    { key: 'start_time', label: 'Start time (HH:MM, Philippine time)', required: false, aliases: ['start time', 'time'], example: '09:00' },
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

export function truthy(value: string): boolean | null {
  const text = value.trim().toLowerCase()
  if (!text) return null
  if (['yes', 'y', 'true', '1', 'published', 'active', 'live', 'enabled'].includes(text)) return true
  if (['no', 'n', 'false', '0', 'unpublished', 'inactive', 'draft', 'not live', 'disabled'].includes(text)) return false
  return null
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

export interface ImportRow {
  row_number: number
  external_id: string | null
  payload: Record<string, string | boolean | null>
  match_status: MatchStatus
  course_id: string | null
  session_id: string | null
  message: string | null
}

export interface PortalCourse { id: string; code: string; title: string; pimcore_id: string | null; product_live: boolean; prices: { learning_type: string; unit_price: number; currency: string }[] }
export interface PortalSession { id: string; session_number: number; course_id: string; learning_type: string; date: string; starts_at: string; docebo_id: string | null; listing_live: boolean; open: boolean }

const key = (value: string) => value.trim().toLowerCase()
const at = (cells: string[], columns: Record<string, number>, field: string) => columns[field] === undefined ? '' : cells[columns[field]] ?? ''

export function matchProducts(rows: string[][], columns: Record<string, number>, courses: PortalCourse[]): ImportRow[] {
  const byCode = new Map<string, PortalCourse[]>()
  for (const course of courses) byCode.set(key(course.code), [...(byCode.get(key(course.code)) ?? []), course])
  const seenProduct = new Map<string, number>()
  const seenCourse = new Map<string, number>()
  return rows.map((cells, index) => {
    const row_number = index + 2
    const productId = at(cells, columns, 'product_id')
    const code = at(cells, columns, 'course_code')
    const published = truthy(at(cells, columns, 'published'))
    const price = at(cells, columns, 'price')
    const currency = at(cells, columns, 'currency').toUpperCase()
    const payload = { course_code: code || null, title: at(cells, columns, 'title') || null, published, price: price || null, currency: currency || null }
    const result = (match_status: MatchStatus, message: string | null, course: PortalCourse | null = null): ImportRow => ({ row_number, external_id: productId || null, payload, match_status, course_id: course?.id ?? null, session_id: null, message })
    if (!productId) return result('invalid', 'No product ID in this row.')
    if (productId.length > 80) return result('invalid', 'The product ID is longer than 80 characters.')
    if (!code) return result('invalid', 'No course code in this row.')
    if (seenProduct.has(key(productId))) return result('duplicate', `Product ID ${productId} is also in row ${seenProduct.get(key(productId))}.`)
    seenProduct.set(key(productId), row_number)
    const found = byCode.get(key(code)) ?? []
    if (!found.length) return result('unmatched', `No portal course has the code ${code}.`)
    if (found.length > 1) return result('ambiguous', `${found.length} portal courses share the code ${code}.`)
    const course = found[0]
    if (seenCourse.has(course.id)) return result('duplicate', `Row ${seenCourse.get(course.id)} already names a product for ${course.code}.`, course)
    seenCourse.set(course.id, row_number)
    const notes: string[] = []
    if (published === null && columns.published !== undefined) notes.push('Published value not understood, recorded as not live.')
    const amount = Number(price.replace(/[, ]/g, ''))
    if (price && Number.isFinite(amount)) {
      const comparable = course.prices.filter((item) => !currency || item.currency === currency)
      if (!comparable.length) notes.push(`The portal has no standard price${currency ? ` in ${currency}` : ''} to compare with ${price}.`)
      else if (!comparable.some((item) => Number(item.unit_price) === amount)) notes.push(`Price differs: file ${price}${currency ? ` ${currency}` : ''}, portal ${comparable.map((item) => `${item.unit_price} ${item.currency}`).join(' / ')}.`)
    }
    if (course.pimcore_id && course.pimcore_id !== productId) notes.push(`The portal holds another product ID (${course.pimcore_id}). It will be replaced.`)
    const same = course.pimcore_id === productId && course.product_live === Boolean(published)
    return result(same ? 'unchanged' : 'matched', notes.join(' ') || null, course)
  })
}

export function matchSessions(rows: string[][], columns: Record<string, number>, courses: PortalCourse[], sessions: PortalSession[]): ImportRow[] {
  const courseByKey = new Map<string, PortalCourse[]>()
  const add = (name: string | null, course: PortalCourse) => { if (name) courseByKey.set(key(name), [...(courseByKey.get(key(name)) ?? []).filter((item) => item.id !== course.id), course]) }
  for (const course of courses) { add(course.code, course); add(course.pimcore_id, course) }
  const seenListing = new Map<string, number>()
  const seenSession = new Map<string, number>()
  return rows.map((cells, index) => {
    const row_number = index + 2
    const listingId = at(cells, columns, 'session_id')
    const code = at(cells, columns, 'course_code')
    const date = at(cells, columns, 'start_date')
    const time = at(cells, columns, 'start_time')
    const modeText = at(cells, columns, 'delivery_mode')
    const mode = deliveryMode(modeText)
    const published = truthy(at(cells, columns, 'published'))
    const url = at(cells, columns, 'url')
    const payload: ImportRow['payload'] = { course_code: code || null, start_date: date || null, start_time: time || null, delivery_mode: modeText || null, published, url: /^https:\/\/\S{3,500}$/.test(url) ? url : null, starts_at: null }
    const result = (match_status: MatchStatus, message: string | null, session: PortalSession | null = null, course: PortalCourse | null = null): ImportRow => ({ row_number, external_id: listingId || null, payload, match_status, course_id: course?.id ?? session?.course_id ?? null, session_id: session?.id ?? null, message })
    if (!listingId) return result('invalid', 'No session ID in this row.')
    if (listingId.length > 80) return result('invalid', 'The session ID is longer than 80 characters.')
    if (!code) return result('invalid', 'No course code in this row.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return result('invalid', `Start date "${date}" is not a date as YYYY-MM-DD.`)
    if (time && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) return result('invalid', `Start time "${time}" is not a time as HH:MM.`)
    if (seenListing.has(key(listingId))) return result('duplicate', `Session ID ${listingId} is also in row ${seenListing.get(key(listingId))}.`)
    seenListing.set(key(listingId), row_number)
    const found = courseByKey.get(key(code)) ?? []
    if (!found.length) return result('unmatched', `No portal course has the code or product ID ${code}. Import the Pimcore products first.`)
    if (found.length > 1) return result('ambiguous', `${found.length} portal courses fit ${code}.`)
    const course = found[0]
    let fits = sessions.filter((session) => session.course_id === course.id && session.date === date)
    if (!fits.length) return result('unmatched', `${course.code} has no public session on ${date} in the portal.`, null, course)
    const notes: string[] = []
    if (fits.length > 1 && mode) fits = fits.filter((session) => session.learning_type === mode)
    if (fits.length !== 1) return result('ambiguous', `${course.code} has ${fits.length || 'several'} sessions on ${date}${mode ? ' with this delivery mode' : ''}. Add the delivery mode or match by hand.`, null, course)
    const session = fits[0]
    if (seenSession.has(session.id)) return result('duplicate', `Row ${seenSession.get(session.id)} already names a listing for this session.`, session, course)
    seenSession.set(session.id, row_number)
    if (mode && mode !== session.learning_type) notes.push(`Delivery mode differs: file ${modeText}, portal ${session.learning_type.replace('_', '-')}.`)
    if (time) {
      const listed = new Date(`${date}T${time.padStart(5, '0')}:00+08:00`).toISOString()
      payload.starts_at = listed
      if (Date.parse(listed) !== Date.parse(session.starts_at)) notes.push('Start time differs from the portal.')
    } else {
      // The file gives the date only. The date agrees, so the portal start is kept and the note says what was compared.
      payload.starts_at = session.starts_at
      notes.push('The file has no start time. Only the date was compared.')
    }
    if (!session.open && published) notes.push('The portal session is not on sale. The listing needs removal.')
    if (published === null && columns.published !== undefined) notes.push('Published value not understood, recorded as not live.')
    if (session.docebo_id && session.docebo_id !== listingId) notes.push(`The portal holds another session ID (${session.docebo_id}). It will be replaced.`)
    const same = session.docebo_id === listingId && session.listing_live === Boolean(published) && notes.length === 0
    return result(same ? 'unchanged' : 'matched', notes.join(' ') || null, session, course)
  })
}

export function importSummary(rows: ImportRow[]): Record<MatchStatus, number> {
  const summary: Record<MatchStatus, number> = { matched: 0, unchanged: 0, unmatched: 0, ambiguous: 0, duplicate: 0, invalid: 0 }
  for (const row of rows) summary[row.match_status] += 1
  return summary
}

/** The rows that were not recorded, as a CSV file a person can correct and load again. */
export function rejectedReport(rows: Pick<ImportRow, 'row_number' | 'external_id' | 'match_status' | 'message' | 'payload'>[]): string {
  const lines = [['row', 'external_id', 'result', 'message', 'course_code', 'start_date'].join(',')]
  for (const row of rows) {
    if (row.match_status === 'matched' || row.match_status === 'unchanged') continue
    lines.push([String(row.row_number), row.external_id ?? '', MATCH_LABELS[row.match_status], row.message ?? '', String(row.payload.course_code ?? ''), String(row.payload.start_date ?? '')].map(cell).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}
