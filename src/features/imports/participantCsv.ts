import { tidyName } from '../../lib/text'

export const PARTICIPANT_IMPORT_HEADERS = ['full_name', 'email', 'phone', 'employee_reference'] as const

export interface ParticipantImportRow {
  line: number
  full_name: string
  email: string
  phone: string
  employee_reference: string
  errors: string[]
}

/** Excel writes commas, semicolons (regional setting) or tabs (copy and paste). The header row decides. */
function delimiterOf(csv: string): string {
  const header = csv.split(/\r?\n/).find((line) => line.trim()) ?? ''
  const count = (mark: string) => header.split(mark).length - 1
  return count('\t') > count(',') ? '\t' : count(';') > count(',') ? ';' : ','
}

/** Rows that hold a value, each with its line number in the file. */
function parseRows(csv: string): { line: number; cells: string[] }[] {
  const delimiter = delimiterOf(csv)
  const rows: { line: number; cells: string[] }[] = []
  let row: string[] = []
  let line = 1
  let startedAt = 1
  let cell = ''
  let quoted = false
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]
    if (quoted) {
      if (character === '"' && csv[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (character === '"') quoted = false
      else {
        if (character === '\n') line += 1
        cell += character
      }
    } else if (character === '"' && cell.length === 0) quoted = true
    else if (character === delimiter) {
      row.push(cell)
      cell = ''
    } else if (character === '\n') {
      row.push(cell.replace(/\r$/, ''))
      rows.push({ line: startedAt, cells: row })
      line += 1
      startedAt = line
      row = []
      cell = ''
    } else cell += character
  }
  if (quoted) throw new Error('A quoted CSV field was not closed.')
  if (cell.length || row.length) {
    row.push(cell.replace(/\r$/, ''))
    rows.push({ line: startedAt, cells: row })
  }
  return rows.filter((item) => item.cells.some((value) => value.trim()))
}

function normalized(value: string): string {
  return value.trim().toLowerCase()
}

export function parseParticipantCsv(csv: string): { rows: ParticipantImportRow[]; fileErrors: string[] } {
  if (new TextEncoder().encode(csv).length > 250_000) return { rows: [], fileErrors: ['CSV data must be 250 KB or smaller.'] }
  // The browser puts this mark where a letter was not readable. The name would reach the certificate damaged.
  if (csv.includes('\uFFFD')) return { rows: [], fileErrors: ['Some letters, such as ñ, were not readable. In Excel choose Save As, "CSV UTF-8", and use that file.'] }
  let source: { line: number; cells: string[] }[]
  try {
    source = parseRows(csv.replace(/^\uFEFF/, ''))
  } catch (error) {
    return { rows: [], fileErrors: [error instanceof Error ? error.message : 'The CSV could not be read.'] }
  }
  if (!source.length) return { rows: [], fileErrors: ['Paste or choose a CSV file with a header row.'] }
  const headers = source[0].cells.map(normalized)
  if (!headers.includes('full_name')) return { rows: [], fileErrors: ['The header row must contain full_name.'] }
  const unknown = headers.filter((header) => header && !PARTICIPANT_IMPORT_HEADERS.includes(header as typeof PARTICIPANT_IMPORT_HEADERS[number]))
  if (unknown.length) return { rows: [], fileErrors: [`Unsupported columns: ${unknown.join(', ')}.`] }
  const repeated = headers.filter((header, index) => header && headers.indexOf(header) !== index)
  if (repeated.length) return { rows: [], fileErrors: [`Columns that appear twice: ${[...new Set(repeated)].join(', ')}.`] }
  if (source.length === 1) return { rows: [], fileErrors: ['The file has a header row and no participants.'] }
  if (source.length - 1 > 200) return { rows: [], fileErrors: ['Import a maximum of 200 participants at a time.'] }
  const index = (name: string) => headers.indexOf(name)
  const rows = source.slice(1).map(({ line, cells }): ParticipantImportRow => {
    const get = (name: string) => index(name) < 0 ? '' : (cells[index(name)] ?? '').trim()
    const row: ParticipantImportRow = {
      line,
      full_name: tidyName(get('full_name')),
      email: get('email'),
      phone: get('phone'),
      employee_reference: get('employee_reference'),
      errors: [],
    }
    if (cells.slice(headers.length).some((value) => value.trim())) row.errors.push('This row has more values than columns. Put a name with a comma in quotes.')
    if (row.full_name.length < 2 || row.full_name.length > 160) row.errors.push('Full name must be 2–160 characters.')
    if (row.email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) || row.email.length > 254)) row.errors.push('Enter a valid email address.')
    if (row.phone && (row.phone.length < 5 || row.phone.length > 40)) row.errors.push('Phone must be 5–40 characters.')
    if (row.employee_reference.length > 80) row.errors.push('Employee reference must be 80 characters or fewer.')
    return row
  })
  const duplicate = (field: 'email' | 'employee_reference', label: string) => {
    const seen = new Set<string>()
    for (const row of rows) {
      const key = normalized(row[field])
      if (!key) continue
      if (seen.has(key)) row.errors.push(`Duplicate ${label} in this CSV.`)
      seen.add(key)
    }
  }
  duplicate('email', 'email')
  duplicate('employee_reference', 'employee reference')
  return { rows, fileErrors: [] }
}
