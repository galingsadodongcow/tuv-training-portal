import { deliveryMode, isCalendarDate, parseAmount } from '../marketing/importing'

// Setup imports: trainer qualifications, course prices and customer SAP numbers from a CSV file. This file holds the
// columns, the templates and the matching of file rows to portal records. It writes nothing.

export const SETUP_IMPORT_KINDS = ['trainer_qualifications', 'course_prices', 'customer_sap_numbers'] as const
export type SetupImportKind = (typeof SETUP_IMPORT_KINDS)[number]

export const SETUP_IMPORT_LABELS: Record<SetupImportKind, string> = {
  trainer_qualifications: 'Trainer qualification mapping',
  course_prices: 'Course pricing',
  customer_sap_numbers: 'Customer SAP numbers',
}

export const SETUP_IMPORT_NOTES: Record<SetupImportKind, string> = {
  trainer_qualifications: 'Adds a qualification or changes its end date. A file never switches a qualification off, and no row is recorded before a person chose it.',
  course_prices: 'A new price ends the active price of the same course, delivery type and currency. The earlier price stays as history. A price with a later start date is recorded on that day, not before.',
  customer_sap_numbers: 'Fills the SAP number of a customer without one. A different number on file is never replaced. It is shown for review.',
}

export interface SetupField { key: string; label: string; required: boolean; aliases: string[]; example: string }

export const SETUP_FIELDS: Record<SetupImportKind, SetupField[]> = {
  trainer_qualifications: [
    { key: 'trainer_name', label: 'Trainer name', required: true, aliases: ['trainer', 'instructor', 'name'], example: 'Sample Trainer One' },
    { key: 'course_code', label: 'Course code', required: true, aliases: ['code', 'course', 'seminar number'], example: 'SAMPLE-COURSE-01' },
    { key: 'qualified_until', label: 'Qualified until', required: false, aliases: ['valid until', 'expiry', 'expiry date', 'until'], example: '2028-12-31' },
  ],
  course_prices: [
    { key: 'course_code', label: 'Course code', required: true, aliases: ['code', 'course', 'seminar number'], example: 'SAMPLE-COURSE-01' },
    { key: 'delivery_type', label: 'Delivery type', required: true, aliases: ['delivery mode', 'learning type', 'mode', 'type'], example: 'classroom' },
    { key: 'amount', label: 'Price', required: true, aliases: ['price', 'unit price', 'net price'], example: '18500.00' },
    { key: 'currency', label: 'Currency', required: false, aliases: ['ccy'], example: 'PHP' },
    { key: 'effective_from', label: 'Effective from', required: false, aliases: ['valid from', 'from', 'start date'], example: '2026-01-01' },
  ],
  customer_sap_numbers: [
    { key: 'customer_name', label: 'Customer name', required: true, aliases: ['customer', 'company', 'name', 'account name'], example: 'Sample Customer Corporation' },
    { key: 'sap_customer_number', label: 'SAP customer number', required: true, aliases: ['sap number', 'sap no', 'sap', 'debtor', 'customer number'], example: '1234567' },
  ],
}

/** Rows made of invented values, to try the import with. None of them names a real trainer, course or customer. */
const SAMPLE_ROWS: Record<SetupImportKind, string[][]> = {
  trainer_qualifications: [['Sample Trainer One', 'SAMPLE-COURSE-01', '2028-12-31'], ['Sample Trainer One', 'SAMPLE-COURSE-02', ''], ['Sample Trainer Two', 'SAMPLE-COURSE-01', '2027-06-30']],
  course_prices: [['SAMPLE-COURSE-01', 'classroom', '18500.00', 'PHP', '2026-01-01'], ['SAMPLE-COURSE-01', 'virtual', '15500.00', 'PHP', '2026-01-01'], ['SAMPLE-COURSE-02', 'e_learning', '4500.00', 'PHP', '']],
  customer_sap_numbers: [['Sample Customer Corporation', '1234567'], ['Sample Trading Inc', '2345678']],
}

const cell = (value: string) => (/[",;\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
const line = (values: string[]) => values.map(cell).join(',')

/** The header row only. */
export function setupTemplate(kind: SetupImportKind): string {
  return `\uFEFF${line(SETUP_FIELDS[kind].map((field) => field.key))}\r\n`
}

/** The header row with invented sample rows. */
export function setupSample(kind: SetupImportKind): string {
  return `\uFEFF${[SETUP_FIELDS[kind].map((field) => field.key), ...SAMPLE_ROWS[kind]].map(line).join('\r\n')}\r\n`
}

const norm = (value: string) => value.trim().toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ')
const same = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

export function mapSetupColumns(kind: SetupImportKind, headers: string[]): { columns: Record<string, number>; missing: SetupField[] } {
  const names = headers.map(norm)
  const columns: Record<string, number> = {}
  const missing: SetupField[] = []
  const taken = new Set<number>()
  for (const field of SETUP_FIELDS[kind]) {
    const index = [norm(field.key), norm(field.label), ...field.aliases.map(norm)].map((name) => names.findIndex((header, at) => header === name && !taken.has(at))).find((at) => at >= 0)
    if (index === undefined) { if (field.required) missing.push(field) } else { columns[field.key] = index; taken.add(index) }
  }
  return { columns, missing }
}

export type SetupRowStatus = 'new' | 'change' | 'unchanged' | 'review' | 'invalid' | 'duplicate' | 'unmatched'
export const SETUP_STATUS_LABELS: Record<SetupRowStatus, string> = {
  new: 'New', change: 'Changes the portal', unchanged: 'Already in the portal', review: 'Needs review', invalid: 'Not usable', duplicate: 'Repeated in the file', unmatched: 'No portal record',
}
/** Only these are ever recorded, and only when a person chose the row. */
export const RECORDABLE: SetupRowStatus[] = ['new', 'change']

export interface SetupRow {
  row_number: number
  status: SetupRowStatus
  target: Record<string, string>
  value: Record<string, string | number | null>
  /** The cells of the file, for the preview. */
  source: Record<string, string>
  message: string
}

type Cells = (key: string) => string
function eachRow(kind: SetupImportKind, rows: string[][], columns: Record<string, number>, build: (get: Cells, source: Record<string, string>) => Omit<SetupRow, 'row_number' | 'source'>): SetupRow[] {
  return rows.map((cells, index) => {
    const get: Cells = (key) => (columns[key] === undefined ? '' : (cells[columns[key]] ?? '').trim())
    const source = Object.fromEntries(SETUP_FIELDS[kind].map((field) => [field.key, get(field.key)]))
    // Row 1 of the file is the header.
    return { row_number: index + 2, source, ...build(get, source) }
  })
}
const none = { target: {}, value: {} }

export interface PortalTrainer { id: string; name: string; is_active: boolean }
export interface PortalCourseRef { id: string; code: string; title: string }
export interface PortalQualification { trainer_id: string; course_id: string; qualified_until: string | null; is_active: boolean }

export function matchQualifications(rows: string[][], columns: Record<string, number>, trainers: PortalTrainer[], courses: PortalCourseRef[], existing: PortalQualification[], today: string): SetupRow[] {
  const byName = Map.groupBy(trainers, (item) => same(item.name))
  const byCode = new Map(courses.map((item) => [same(item.code), item]))
  const held = new Map(existing.map((item) => [`${item.trainer_id}|${item.course_id}`, item]))
  const seen = new Set<string>()
  return eachRow('trainer_qualifications', rows, columns, (get) => {
    const name = get('trainer_name')
    const code = get('course_code')
    const until = get('qualified_until')
    if (!name || !code) return { ...none, status: 'invalid', message: 'Trainer name and course code are both needed.' }
    if (until && !isCalendarDate(until)) return { ...none, status: 'invalid', message: `"${until}" is not a date. Write the date as YYYY-MM-DD.` }
    if (until && until < today) return { ...none, status: 'invalid', message: `The qualification ended on ${until}. An ended qualification is not recorded.` }
    const people = byName.get(same(name)) ?? []
    if (people.length === 0) return { ...none, status: 'unmatched', message: `No trainer named "${name}". Add the trainer in Setup first. The import creates no trainer.` }
    if (people.length > 1) return { ...none, status: 'review', message: `${people.length} trainers share the name "${name}". Record this one by hand.` }
    const course = byCode.get(same(code))
    if (!course) return { ...none, status: 'unmatched', message: `No course with the code "${code}".` }
    const trainer = people[0]
    const target = { trainer_id: trainer.id, course_id: course.id }
    const value = { qualified_until: until || null }
    const key = `${trainer.id}|${course.id}`
    if (seen.has(key)) return { target, value, status: 'duplicate', message: 'The same trainer and course are in an earlier row.' }
    seen.add(key)
    if (!trainer.is_active) return { target, value, status: 'review', message: 'The trainer is switched off in the portal. Switch the trainer on first.' }
    const now = held.get(key)
    if (!now) return { target, value, status: 'new', message: until ? `New qualification, valid until ${until}.` : 'New qualification without an end date.' }
    if (now.is_active && (now.qualified_until ?? '') === until) return { target, value, status: 'unchanged', message: 'The portal holds this qualification with the same end date.' }
    if (!now.is_active) return { target, value, status: 'change', message: 'The qualification is switched off in the portal. Recording switches it on.' }
    return { target, value, status: 'change', message: `End date ${now.qualified_until ?? 'none'} in the portal, ${until || 'none'} in the file.` }
  })
}

export interface PortalPrice { course_id: string; learning_type: string; currency: string; amount: number; effective_from: string | null }

export function matchPrices(rows: string[][], columns: Record<string, number>, courses: PortalCourseRef[], prices: PortalPrice[], today: string): SetupRow[] {
  const byCode = new Map(courses.map((item) => [same(item.code), item]))
  const held = new Map(prices.map((item) => [`${item.course_id}|${item.learning_type}|${item.currency}`, item]))
  const seen = new Set<string>()
  const money = (amount: number) => amount.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return eachRow('course_prices', rows, columns, (get) => {
    const code = get('course_code')
    const mode = deliveryMode(get('delivery_type'))
    const amount = parseAmount(get('amount'))
    const currency = (get('currency') || 'PHP').toUpperCase()
    const from = get('effective_from')
    if (!code) return { ...none, status: 'invalid', message: 'The course code is missing.' }
    if (!mode) return { ...none, status: 'invalid', message: `Delivery type "${get('delivery_type')}" is not known. Use classroom, virtual, onsite or e_learning.` }
    if (amount === null) return { ...none, status: 'invalid', message: `"${get('amount')}" is not an amount.` }
    if (amount === 0) return { ...none, status: 'review', message: 'A price of zero is not recorded from a file. Enter a free course by hand.' }
    if (Math.round(amount * 100) !== amount * 100 && Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) return { ...none, status: 'invalid', message: 'The amount has more than two decimal places.' }
    if (!/^[A-Z]{3}$/.test(currency)) return { ...none, status: 'invalid', message: `"${currency}" is not a currency code.` }
    if (from && !isCalendarDate(from)) return { ...none, status: 'invalid', message: `"${from}" is not a date. Write the date as YYYY-MM-DD.` }
    const course = byCode.get(same(code))
    if (!course) return { ...none, status: 'unmatched', message: `No course with the code "${code}".` }
    const target = { course_id: course.id, learning_type: mode, currency }
    const value = { amount, effective_from: from || null }
    const key = `${course.id}|${mode}|${currency}`
    if (seen.has(key)) return { target, value, status: 'duplicate', message: 'The same course, delivery type and currency are in an earlier row.' }
    seen.add(key)
    const now = held.get(key)
    // The portal holds one active price and no price that waits for a date. Recording a later price now would replace today's price at once.
    if (from > today && Number(now?.amount) !== amount) return { target, value, status: 'review', message: `This price starts on ${from}. A recorded price counts at once, so the row is not recorded today. Load the file again on that day.` }
    if (!now) return { target, value, status: 'new', message: `New price ${currency} ${money(amount)}.` }
    if (Number(now.amount) === amount) return { target, value, status: 'unchanged', message: `The portal holds ${currency} ${money(amount)}.` }
    return { target, value, status: 'change', message: `${currency} ${money(Number(now.amount))} in the portal, ${money(amount)} in the file. The earlier price stays as history.` }
  })
}

export interface PortalCustomer { id: string; name: string; sap_customer_number: string | null }

export function matchSapNumbers(rows: string[][], columns: Record<string, number>, customers: PortalCustomer[]): SetupRow[] {
  const byName = new Map(customers.map((item) => [same(item.name), item]))
  const byNumber = new Map(customers.filter((item) => item.sap_customer_number).map((item) => [item.sap_customer_number as string, item]))
  const seenCustomer = new Set<string>()
  const seenNumber = new Set<string>()
  return eachRow('customer_sap_numbers', rows, columns, (get) => {
    const name = get('customer_name')
    const number = get('sap_customer_number').replace(/\s+/g, '')
    if (!name) return { ...none, status: 'invalid', message: 'The customer name is missing.' }
    // An empty number says nothing. It is not a statement that the customer has no number.
    if (!number) return { ...none, status: 'invalid', message: 'The row has no SAP number. Nothing is recorded and nothing is removed.' }
    if (!/^[0-9]{5,10}$/.test(number)) return { ...none, status: 'invalid', message: `"${number}" is not a SAP customer number. The number has 5 to 10 digits.` }
    const customer = byName.get(same(name))
    if (!customer) return { ...none, status: 'unmatched', message: `No customer named "${name}". The import creates no customer.` }
    const target = { customer_id: customer.id }
    const value = { sap_customer_number: number }
    if (seenCustomer.has(customer.id)) return { target, value, status: 'duplicate', message: 'The same customer is in an earlier row.' }
    seenCustomer.add(customer.id)
    if (customer.sap_customer_number === number) { seenNumber.add(number); return { target, value, status: 'unchanged', message: 'The portal holds this number.' } }
    if (customer.sap_customer_number) return { target, value, status: 'review', message: `The portal holds ${customer.sap_customer_number}, the file says ${number}. Nothing is replaced. Check with Finance and correct the number by hand.` }
    const other = byNumber.get(number)
    if (other) return { target, value, status: 'review', message: `The number ${number} belongs to ${other.name} in the portal. Possible duplicate customer.` }
    if (seenNumber.has(number)) return { target, value, status: 'review', message: `The number ${number} is in an earlier row for another customer.` }
    seenNumber.add(number)
    return { target, value, status: 'new', message: `Records ${number} for a customer without a number.` }
  })
}

export function setupSummary(rows: Pick<SetupRow, 'status'>[]): Record<SetupRowStatus, number> & { total: number; recordable: number } {
  const counts = { new: 0, change: 0, unchanged: 0, review: 0, invalid: 0, duplicate: 0, unmatched: 0 }
  for (const row of rows) counts[row.status] += 1
  return { ...counts, total: rows.length, recordable: counts.new + counts.change }
}
