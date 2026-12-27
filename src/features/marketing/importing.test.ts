import { describe, expect, it } from 'vitest'
import { importSummary, importTemplate, isCalendarDate, mapColumns, matchProducts, matchSessions, parseAmount, parseCsv, publication, rejectedReport, REQUIRED_FIELDS, type PortalCourse, type PortalSession } from './importing'

// Synthetic records only. No real Pimcore or Docebo export is used.
const courses: PortalCourse[] = [
  { id: 'c1', code: 'PH-T01-ALPHA', title: 'Alpha', pimcore_id: null, product_live: false, prices: [{ learning_type: 'virtual', unit_price: 8500, currency: 'PHP' }] },
  { id: 'c2', code: 'PH-T02-BETA', title: 'Beta', pimcore_id: '900', product_live: true, prices: [] },
  { id: 'c3', code: 'PH-T03-TWIN', title: 'Twin A', pimcore_id: null, product_live: false, prices: [] },
  { id: 'c4', code: 'ph-t03-twin', title: 'Twin B', pimcore_id: null, product_live: false, prices: [] },
]
const sessions: PortalSession[] = [
  { id: 's1', session_number: 1, course_id: 'c1', learning_type: 'virtual', date: '2027-03-15', starts_at: '2027-03-15T01:00:00.000Z', ends_at: '2027-03-15T09:00:00.000Z', docebo_id: null, listing_live: false, open: true },
  { id: 's2', session_number: 2, course_id: 'c1', learning_type: 'classroom', date: '2027-03-15', starts_at: '2027-03-15T01:00:00.000Z', docebo_id: null, listing_live: false, open: true },
  { id: 's3', session_number: 3, course_id: 'c2', learning_type: 'virtual', date: '2027-04-01', starts_at: '2027-04-01T01:00:00.000Z', docebo_id: 'D-3', listing_live: true, listed_starts_at: '2027-04-01T01:00:00.000Z', open: true },
]

describe('reading a CSV file', () => {
  it('reads quotes, semicolons, a byte order mark and blank lines', () => {
    const file = parseCsv('\uFEFFproduct_id;course_code;title\r\n1;PH-T01-ALPHA;"Alpha; the ""first"""\r\n\r\n2;PH-T02-BETA;Beta\n')
    expect(file.headers).toEqual(['product_id', 'course_code', 'title'])
    expect(file.rows).toEqual([['1', 'PH-T01-ALPHA', 'Alpha; the "first"'], ['2', 'PH-T02-BETA', 'Beta']])
    expect(file.errors).toEqual([])
  })

  it('reports an empty file, a file without rows and an open quote', () => {
    expect(parseCsv('').errors).toEqual(['The file is empty.'])
    expect(parseCsv('a,b\n').errors).toEqual(['The file has column names and no rows.'])
    expect(parseCsv('a,b\n"1,2\n').errors).toContain('A quoted cell is not closed. Check the file.')
  })

  it('reads its own template', () => {
    const file = parseCsv(importTemplate('docebo_sessions'))
    expect(mapColumns('docebo_sessions', file.headers).missing).toEqual([])
    expect(file.rows).toHaveLength(1)
  })
})

describe('column mapping', () => {
  it('finds columns by known names and by the names the user gives', () => {
    expect(mapColumns('pimcore_products', ['Object ID', 'SKU', 'Name']).columns).toEqual({ product_id: 0, course_code: 1, title: 2 })
    expect(mapColumns('pimcore_products', ['Nummer', 'Kurs'], { product_id: 'Nummer', course_code: 'kurs' }).columns).toEqual({ product_id: 0, course_code: 1 })
    expect(mapColumns('pimcore_products', ['Name']).missing.map((field) => field.key)).toEqual(['product_id', 'course_code'])
  })
})

describe('reading single values', () => {
  it('keeps an empty publication cell apart from "no"', () => {
    expect(publication('')).toBe('unknown')
    expect(publication('  ')).toBe('unknown')
    expect(publication('Yes')).toBe('published')
    expect(publication('draft')).toBe('unpublished')
    expect(publication('maybe')).toBe('invalid')
  })

  it('refuses a day that does not exist', () => {
    expect(isCalendarDate('2027-02-28')).toBe(true)
    expect(isCalendarDate('2028-02-29')).toBe(true)
    expect(isCalendarDate('2027-02-30')).toBe(false)
    expect(isCalendarDate('2027-13-01')).toBe(false)
    expect(isCalendarDate('15/03/2027')).toBe(false)
    expect(isCalendarDate('1899-01-01')).toBe(false)
  })

  it('reads amounts and refuses text and negative figures', () => {
    expect(parseAmount('8500')).toBe(8500)
    expect(parseAmount('8,500.50')).toBe(8500.5)
    expect(parseAmount('8 500')).toBe(8500)
    expect(parseAmount('-5')).toBeNull()
    expect(parseAmount('12abc')).toBeNull()
    expect(parseAmount('1,2,3')).toBeNull()
  })
})

describe('matching Pimcore products', () => {
  const columns = { product_id: 0, course_code: 1, published: 2, price: 3, currency: 4 }
  const rows = [
    ['100', 'PH-T01-ALPHA', 'yes', '8500', 'PHP'],
    ['900', 'ph-t02-beta', 'yes', '', ''],
    ['101', 'PH-T99-NONE', 'yes', '', ''],
    ['102', 'PH-T03-TWIN', 'yes', '', ''],
    ['100', 'PH-T02-BETA', 'yes', '', ''],
    ['', 'PH-T01-ALPHA', 'yes', '', ''],
    ['103', 'PH-T01-ALPHA', 'no', '9000', 'PHP'],
  ]
  const result = matchProducts(rows, columns, courses)
  const one = (cells: string[], list = courses) => matchProducts([cells], columns, list)[0]

  it('gives each row one result', () => {
    expect(result.map((row) => row.match_status)).toEqual(['matched', 'unchanged', 'unmatched', 'ambiguous', 'duplicate', 'invalid', 'duplicate'])
    expect(result[0]).toMatchObject({ row_number: 2, external_id: '100', course_id: 'c1', message: null, action: 'create' })
    expect(importSummary(result)).toMatchObject({ matched: 1, unchanged: 1, unmatched: 1, ambiguous: 1, duplicate: 2, invalid: 1, review: 0, deactivation: 0, total: 7, valid: 6, new: 1, blocked: 4, manual_review: 1 })
  })

  it('lists the candidate courses of an ambiguous code for a choice by hand', () => {
    expect(result[3].candidates).toEqual([{ id: 'c3', label: 'PH-T03-TWIN · Twin A' }, { id: 'c4', label: 'ph-t03-twin · Twin B' }])
  })

  // Publication has three states (existing record, missing or invalid value).
  it('keeps a live record live when the file has no publication value', () => {
    const row = one(['900', 'PH-T02-BETA', '', '', ''])
    expect(row.match_status).toBe('unchanged')
    expect(row.payload.published).toBeNull()
    expect(row.flags).toContain('missing_info')
    expect(row.unverified_fields).toContain('publication_status')
    expect(row.changes.find((change) => change.field === 'publication_status')).toMatchObject({ existing: 'Live', imported: null, action: 'keep', result: 'missing' })
  })

  it('keeps a live record live and flags the row when the publication value is not understood', () => {
    const row = one(['900', 'PH-T02-BETA', 'maybe', '', ''])
    expect(row.match_status).toBe('unchanged')
    expect(row.payload.published).toBeNull()
    expect(row.flags).toContain('invalid_value')
    expect(row.message).toContain('is not understood. The status on record stays.')
    expect(importSummary([row]).invalid_values).toBe(1)
  })

  it('keeps an inactive record inactive when the file has no publication value', () => {
    const inactive = courses.map((course) => course.id === 'c2' ? { ...course, product_live: false } : course)
    const row = one(['900', 'PH-T02-BETA', '', '', ''], inactive)
    expect(row.match_status).toBe('unchanged')
    expect(row.payload.published).toBeNull()
  })

  it('proposes a deactivation, apart from ordinary rows, when the file says a live record is not published', () => {
    const row = one(['900', 'PH-T02-BETA', 'no', '', ''])
    expect(row).toMatchObject({ match_status: 'deactivation', action: 'deactivate' })
    expect(row.changes.find((change) => change.field === 'publication_status')).toMatchObject({ action: 'switch_off', risk: 'high' })
    expect(importSummary([row])).toMatchObject({ deactivations: 1, matched: 0 })
  })

  it('records a new record without a publication value as unknown, never as "not published"', () => {
    const row = one(['100', 'PH-T01-ALPHA', '', '', ''])
    expect(row).toMatchObject({ match_status: 'matched', action: 'create' })
    expect(row.payload.published).toBeNull()
    expect(row.message).toContain('recorded as unknown')
    expect(row.verified_fields).toEqual(['course_identity', 'external_product_id'])
  })

  // Identifiers are never replaced without a decision.
  it('holds a row for a decision when the portal holds another product ID', () => {
    const row = one(['901', 'PH-T02-BETA', 'yes', '', ''])
    expect(row.match_status).toBe('review')
    expect(row.flags).toEqual(['conflict_identifier'])
    expect(row.message).toContain('It stays until you decide.')
    expect(row.changes.find((change) => change.field === 'external_product_id')).toMatchObject({ existing: '900', imported: '901', result: 'conflict', risk: 'high' })
    expect(importSummary([row])).toMatchObject({ conflicting_identifiers: 1, manual_review: 1, matched: 0 })
  })

  it('holds a row when its product ID is on record for another course', () => {
    const row = one(['900', 'PH-T01-ALPHA', 'yes', '', ''])
    expect(row.match_status).toBe('review')
    expect(row.message).toContain('is on record for PH-T02-BETA')
  })

  it('names a price that differs and never treats it as verified', () => {
    const row = one(['100', 'PH-T01-ALPHA', 'yes', '9,000', 'PHP'])
    expect(row.message).toBe('Price differs: file 9,000 PHP, portal 8500 PHP. The import does not change prices.')
    expect(row.flags).toEqual(['price_differs'])
    expect(row.unverified_fields).toContain('price')
    expect(row.match_status).toBe('matched')
  })

  it('flags a price that is not a number and a currency that is not a code', () => {
    expect(one(['100', 'PH-T01-ALPHA', 'yes', 'eight', 'PHP']).flags).toContain('invalid_value')
    expect(one(['100', 'PH-T01-ALPHA', 'yes', '8500', 'PESOS']).flags).toContain('invalid_value')
  })

  it('counts every required field as verified only when the file holds it', () => {
    const full = one(['100', 'PH-T01-ALPHA', 'yes', '8500', 'PHP'])
    expect(REQUIRED_FIELDS.pimcore_products.every((field) => full.verified_fields.includes(field))).toBe(true)
    expect(full.unverified_fields).toEqual([])
  })

  it('gives the same result when the same file is read again after it was recorded', () => {
    const recorded = courses.map((course) => course.id === 'c1' ? { ...course, pimcore_id: '100', product_live: true } : course)
    expect(matchProducts(rows.slice(0, 1), columns, recorded)[0].match_status).toBe('unchanged')
  })

  it('lists rejected rows for correction', () => {
    expect(rejectedReport(result).split('\r\n')).toHaveLength(7)
  })
})

describe('matching Docebo sessions', () => {
  const columns = { session_id: 0, course_code: 1, start_date: 2, start_time: 3, delivery_mode: 4, published: 5, end_time: 6, url: 7 }
  const one = (cells: string[], list = sessions) => matchSessions([cells], columns, courses, list)[0]

  it('matches through the course code or the product ID, the date and the delivery mode', () => {
    const result = matchSessions([
      ['D-1', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes'],
      ['D-2', 'PH-T01-ALPHA', '2027-03-15', '', '', 'yes'],
      ['D-3', '900', '2027-04-01', '09:00', 'Online', 'yes'],
      ['D-4', 'PH-T02-BETA', '2027-05-01', '09:00', '', 'yes'],
      ['D-5', 'PH-T01-ALPHA', '15/03/2027', '', '', 'yes'],
      ['D-6', 'PH-T01-ALPHA', '2027-03-15', '10:00', 'Classroom', 'yes'],
      ['D-7', 'PH-T01-ALPHA', '2027-02-30', '09:00', 'Online', 'yes'],
    ], columns, courses, sessions)
    expect(result.map((row) => row.match_status)).toEqual(['matched', 'ambiguous', 'unchanged', 'unmatched', 'invalid', 'review', 'invalid'])
    expect(result[0]).toMatchObject({ session_id: 's1', course_id: 'c1', message: null, action: 'create' })
    expect(result[0].payload.starts_at).toBe('2027-03-15T01:00:00.000Z')
    expect(result[1].candidates?.map((item) => item.id)).toEqual(['s1', 's2'])
    expect(result[5]).toMatchObject({ session_id: 's2', message: 'Start time differs: file 10:00, portal 09:00.', flags: ['conflict_time'] })
    expect(result[6].message).toContain('is not a day of the calendar')
  })

  // The defect this wave removes: a date without a time took the portal's start time and counted as verified from outside.
  it('never takes the portal start time when the file has none', () => {
    const row = one(['D-9', 'PH-T02-BETA', '2027-04-01', '', 'Online', 'yes'], sessions.map((session) => session.id === 's3' ? { ...session, docebo_id: null, listing_live: false, listed_starts_at: null } : session))
    expect(row.match_status).toBe('matched')
    expect(row.payload.starts_at).toBeNull()
    expect(row.payload.start_time).toBeNull()
    expect(row.unverified_fields).toContain('start_time')
    expect(row.verified_fields).not.toContain('start_time')
    expect(row.message).toContain('The start time stays unverified.')
    expect(row.message).toContain('not marked live')
    expect(REQUIRED_FIELDS.docebo_sessions.every((field) => row.verified_fields.includes(field))).toBe(false)
  })

  it('counts every required field as verified only when the file holds each one', () => {
    const row = one(['D-1', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes', '17:00', 'https://academy.example.com/s1'])
    expect(REQUIRED_FIELDS.docebo_sessions.every((field) => row.verified_fields.includes(field))).toBe(true)
    expect(row.verified_fields).toEqual(['course_identity', 'external_session_id', 'training_date', 'start_time', 'end_time', 'delivery_mode', 'publication_status', 'webshop_url'])
    expect(row.unverified_fields).toEqual(['venue', 'price'])
  })

  it('holds a row for a decision when the delivery mode, the end time or the session ID differs', () => {
    expect(one(['D-3', '900', '2027-04-01', '09:00', 'Classroom', 'yes'])).toMatchObject({ match_status: 'review', flags: ['conflict_mode'] })
    expect(one(['D-1', 'PH-T02-BETA', '2027-04-01', '09:00', 'Online', 'yes', '16:00']).flags).toContain('conflict_identifier')
    const ends = sessions.map((session) => session.id === 's3' ? { ...session, ends_at: '2027-04-01T09:00:00.000Z' } : session)
    expect(one(['D-3', '900', '2027-04-01', '09:00', 'Online', 'yes', '16:00'], ends)).toMatchObject({ match_status: 'review', flags: ['conflict_time'] })
  })

  it('holds a row whose session ID is on record for another session', () => {
    const row = one(['D-3', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes'])
    expect(row.match_status).toBe('review')
    expect(row.message).toContain('is on record for SES-00003')
  })

  it('keeps a live listing live without a publication value, and proposes a deactivation only on an explicit "no"', () => {
    expect(one(['D-3', '900', '2027-04-01', '09:00', 'Online', ''])).toMatchObject({ match_status: 'unchanged', flags: ['missing_info'] })
    expect(one(['D-3', '900', '2027-04-01', '09:00', 'Online', '??'])).toMatchObject({ match_status: 'unchanged', flags: ['invalid_value'] })
    expect(one(['D-3', '900', '2027-04-01', '09:00', 'Online', 'no'])).toMatchObject({ match_status: 'deactivation', action: 'deactivate' })
  })

  it('holds a published row for a session that is not on sale', () => {
    const closed = sessions.map((session) => session.id === 's1' ? { ...session, open: false } : session)
    expect(one(['D-1', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes'], closed)).toMatchObject({ match_status: 'review', flags: ['conflict_status'] })
  })

  it('leaves out a webshop address that is not https and says so', () => {
    const row = one(['D-1', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes', '', 'http://plain.example.com'])
    expect(row.payload.url).toBeNull()
    expect(row.flags).toContain('invalid_value')
  })

  it('carries what the preview saw, so that a later change of the portal record is noticed', () => {
    expect(one(['D-1', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes']).expected).toEqual({ external_id: null, is_live: false, starts_at: '2027-03-15T01:00:00.000Z' })
  })
})
