import { describe, expect, it } from 'vitest'
import { importSummary, importTemplate, mapColumns, matchProducts, matchSessions, parseCsv, rejectedReport, type PortalCourse, type PortalSession } from './importing'

// Synthetic records only. No real Pimcore or Docebo export is used.
const courses: PortalCourse[] = [
  { id: 'c1', code: 'PH-T01-ALPHA', title: 'Alpha', pimcore_id: null, product_live: false, prices: [{ learning_type: 'virtual', unit_price: 8500, currency: 'PHP' }] },
  { id: 'c2', code: 'PH-T02-BETA', title: 'Beta', pimcore_id: '900', product_live: true, prices: [] },
  { id: 'c3', code: 'PH-T03-TWIN', title: 'Twin A', pimcore_id: null, product_live: false, prices: [] },
  { id: 'c4', code: 'ph-t03-twin', title: 'Twin B', pimcore_id: null, product_live: false, prices: [] },
]
const sessions: PortalSession[] = [
  { id: 's1', session_number: 1, course_id: 'c1', learning_type: 'virtual', date: '2027-03-15', starts_at: '2027-03-15T01:00:00.000Z', docebo_id: null, listing_live: false, open: true },
  { id: 's2', session_number: 2, course_id: 'c1', learning_type: 'classroom', date: '2027-03-15', starts_at: '2027-03-15T01:00:00.000Z', docebo_id: null, listing_live: false, open: true },
  { id: 's3', session_number: 3, course_id: 'c2', learning_type: 'virtual', date: '2027-04-01', starts_at: '2027-04-01T01:00:00.000Z', docebo_id: 'D-3', listing_live: true, open: true },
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

  it('gives each row one result', () => {
    expect(result.map((row) => row.match_status)).toEqual(['matched', 'unchanged', 'unmatched', 'ambiguous', 'duplicate', 'invalid', 'duplicate'])
    expect(result[0]).toMatchObject({ row_number: 2, external_id: '100', course_id: 'c1', message: null })
    expect(importSummary(result)).toEqual({ matched: 1, unchanged: 1, unmatched: 1, ambiguous: 1, duplicate: 2, invalid: 1 })
  })

  it('names a price that differs from the standard price', () => {
    expect(matchProducts([['100', 'PH-T01-ALPHA', 'yes', '9,000', 'PHP']], columns, courses)[0].message).toBe('Price differs: file 9,000 PHP, portal 8500 PHP.')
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
  const columns = { session_id: 0, course_code: 1, start_date: 2, start_time: 3, delivery_mode: 4, published: 5 }
  it('matches through the course code or the product ID, the date and the delivery mode', () => {
    const result = matchSessions([
      ['D-1', 'PH-T01-ALPHA', '2027-03-15', '09:00', 'Online', 'yes'],
      ['D-2', 'PH-T01-ALPHA', '2027-03-15', '', '', 'yes'],
      ['D-3', '900', '2027-04-01', '09:00', 'Online', 'yes'],
      ['D-4', 'PH-T02-BETA', '2027-05-01', '09:00', '', 'yes'],
      ['D-5', 'PH-T01-ALPHA', '15/03/2027', '', '', 'yes'],
      ['D-6', 'PH-T01-ALPHA', '2027-03-15', '10:00', 'Classroom', 'yes'],
    ], columns, courses, sessions)
    expect(result.map((row) => row.match_status)).toEqual(['matched', 'ambiguous', 'unchanged', 'unmatched', 'invalid', 'matched'])
    expect(result[0]).toMatchObject({ session_id: 's1', course_id: 'c1', message: null })
    expect(result[0].payload.starts_at).toBe('2027-03-15T01:00:00.000Z')
    expect(result[5]).toMatchObject({ session_id: 's2', message: 'Start time differs from the portal.' })
  })

  it('says so when the file has no start time', () => {
    const result = matchSessions([['D-9', 'PH-T02-BETA', '2027-04-01', '', '', 'yes']], columns, courses, sessions)
    expect(result[0].message).toContain('Only the date was compared.')
  })
})
