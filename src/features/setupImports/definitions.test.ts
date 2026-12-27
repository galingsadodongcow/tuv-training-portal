import { describe, expect, it } from 'vitest'
import { parseCsv } from '../marketing/importing'
import { mapSetupColumns, matchPrices, matchQualifications, matchSapNumbers, SETUP_FIELDS, SETUP_IMPORT_KINDS, setupSample, setupSummary, setupTemplate } from './definitions'

const trainers = [{ id: 't1', name: 'Ana Reyes', is_active: true }, { id: 't2', name: 'Ben Cruz', is_active: false }, { id: 't3', name: 'Twin Name', is_active: true }, { id: 't4', name: 'twin  name', is_active: true }]
const courses = [{ id: 'c1', code: 'ISO-9001-IA', title: 'Internal auditor' }, { id: 'c2', code: 'ISO-14001-LA', title: 'Lead auditor' }]
const read = (kind: (typeof SETUP_IMPORT_KINDS)[number], text: string) => {
  const parsed = parseCsv(text)
  return { rows: parsed.rows, columns: mapSetupColumns(kind, parsed.headers) }
}

describe('setup import files', () => {
  it('gives each kind a template and a sample the import reads back', () => {
    for (const kind of SETUP_IMPORT_KINDS) {
      const template = parseCsv(setupTemplate(kind))
      expect(template.headers).toEqual(SETUP_FIELDS[kind].map((field) => field.key))
      expect(template.rows).toHaveLength(0)
      const sample = parseCsv(setupSample(kind))
      expect(sample.errors).toEqual([])
      expect(sample.rows.length).toBeGreaterThan(1)
      expect(mapSetupColumns(kind, sample.headers).missing).toEqual([])
    }
  })

  it('finds columns by other names and reports a missing one', () => {
    expect(mapSetupColumns('trainer_qualifications', ['Instructor', 'Seminar Number', 'Expiry Date']).columns).toEqual({ trainer_name: 0, course_code: 1, qualified_until: 2 })
    expect(mapSetupColumns('course_prices', ['Course code', 'Price']).missing.map((field) => field.key)).toEqual(['delivery_type'])
  })
})

describe('trainer qualification file', () => {
  const existing = [{ trainer_id: 't1', course_id: 'c2', qualified_until: '2027-06-30', is_active: true }]
  const file = ['trainer_name,course_code,qualified_until',
    'ana reyes,iso-9001-ia,2028-01-31', 'Ana Reyes,ISO-14001-LA,2027-06-30', 'Ana Reyes,ISO-14001-LA,2029-01-01', 'Nobody Here,ISO-9001-IA,', 'Ana Reyes,NO-CODE,',
    'Twin Name,ISO-9001-IA,', 'Ben Cruz,ISO-9001-IA,', 'Ana Reyes,ISO-9001-IA,31/01/2028', ',ISO-9001-IA,', 'Ben Cruz,ISO-14001-LA,2026-01-01'].join('\n')
  const { rows, columns } = read('trainer_qualifications', file)
  const result = matchQualifications(rows, columns.columns, trainers, courses, existing, '2027-01-04')

  it('classes every row and never invents a trainer or a course', () => {
    expect(result.map((row) => row.status)).toEqual(['new', 'unchanged', 'duplicate', 'unmatched', 'unmatched', 'review', 'review', 'invalid', 'invalid', 'invalid'])
    expect(result[0]).toMatchObject({ row_number: 2, target: { trainer_id: 't1', course_id: 'c1' }, value: { qualified_until: '2028-01-31' } })
    expect(result[3].message).toContain('creates no trainer')
    expect(result[5].message).toContain('2 trainers share the name')
    expect(result[9].message).toContain('ended on 2026-01-01')
    expect(setupSummary(result)).toMatchObject({ total: 10, recordable: 1, new: 1, unmatched: 2 })
  })

  it('sees a changed end date and a qualification that is switched off', () => {
    const changed = matchQualifications([['Ana Reyes', 'ISO-14001-LA', '2028-06-30']], columns.columns, trainers, courses, existing, '2027-01-04')
    expect(changed[0]).toMatchObject({ status: 'change', message: 'End date 2027-06-30 in the portal, 2028-06-30 in the file.' })
    const off = matchQualifications([['Ana Reyes', 'ISO-14001-LA', '2027-06-30']], columns.columns, trainers, courses, [{ ...existing[0], is_active: false }], '2027-01-04')
    expect(off[0].status).toBe('change')
  })
})

describe('course price file', () => {
  const prices = [{ course_id: 'c1', learning_type: 'classroom', currency: 'PHP', amount: 18000, effective_from: '2026-01-01' }]
  const file = ['course_code,delivery_type,amount,currency,effective_from',
    'ISO-9001-IA,classroom,"18,500.00",PHP,2027-01-01', 'ISO-9001-IA,Classroom,18000,,', 'ISO-9001-IA,online,15500,php,', 'ISO-9001-IA,virtual,15000,PHP,', 'ISO-14001-LA,hybrid,100,PHP,',
    'ISO-14001-LA,onsite,abc,PHP,', 'ISO-14001-LA,onsite,0,PHP,', 'UNKNOWN,onsite,100,PHP,', 'ISO-14001-LA,onsite,100,PESO,', 'ISO-14001-LA,onsite,100,PHP,2027-13-01'].join('\n')
  const { rows, columns } = read('course_prices', file)
  const result = matchPrices(rows, columns.columns, courses, prices, '2027-01-04')

  it('classes every row and keeps a doubtful amount out', () => {
    expect(result.map((row) => row.status)).toEqual(['change', 'duplicate', 'new', 'duplicate', 'invalid', 'invalid', 'review', 'unmatched', 'invalid', 'invalid'])
    expect(result[0]).toMatchObject({ target: { course_id: 'c1', learning_type: 'classroom', currency: 'PHP' }, value: { amount: 18500, effective_from: '2027-01-01' } })
    expect(result[0].message).toContain('18,000.00 in the portal, 18,500.00 in the file')
    expect(result[2].target).toMatchObject({ learning_type: 'virtual', currency: 'PHP' })
    expect(result[6].message).toContain('zero')
  })

  it('reads an equal amount as unchanged', () => {
    expect(matchPrices([['ISO-9001-IA', 'classroom', '18000.00', '', '']], columns.columns, courses, prices, '2027-01-04')[0].status).toBe('unchanged')
  })

  it('never records a price before its start date', () => {
    const later = (from: string) => matchPrices([['ISO-9001-IA', 'classroom', '18500', 'PHP', from]], columns.columns, courses, prices, '2027-01-04')[0]
    expect(later('2027-01-05')).toMatchObject({ status: 'review' })
    expect(later('2027-01-05').message).toContain('starts on 2027-01-05')
    expect(later('2027-01-04').status).toBe('change')
    expect(matchPrices([['ISO-14001-LA', 'classroom', '100', 'PHP', '2027-02-01']], columns.columns, courses, prices, '2027-01-04')[0].status).toBe('review')
  })
})

describe('customer SAP number file', () => {
  const customers = [{ id: 'k1', name: 'Acme Manufacturing', sap_customer_number: null }, { id: 'k2', name: 'Harbor Foods', sap_customer_number: '7000001' }, { id: 'k3', name: 'Bayan Bank', sap_customer_number: null }, { id: 'k4', name: 'Delta Corp', sap_customer_number: null }]
  const file = ['customer_name,sap_customer_number', 'acme manufacturing,1234567', 'Harbor Foods,7000001', 'Harbor Foods,7000009', 'Bayan Bank,7000001', 'Delta Corp,', 'Delta Corp,12AB', 'Unknown Co,7654321', 'Delta Corp,1234567', 'Acme Manufacturing,7777777'].join('\n')
  const { rows, columns } = read('customer_sap_numbers', file)
  const result = matchSapNumbers(rows, columns.columns, customers)

  it('fills only an empty number and never replaces one', () => {
    expect(result.map((row) => row.status)).toEqual(['new', 'unchanged', 'duplicate', 'review', 'invalid', 'invalid', 'unmatched', 'review', 'duplicate'])
    expect(result[0]).toMatchObject({ target: { customer_id: 'k1' }, value: { sap_customer_number: '1234567' } })
    expect(result[3].message).toContain('belongs to Harbor Foods')
    expect(result[4].message).toContain('nothing is removed')
    expect(result[7].message).toContain('earlier row for another customer')
  })

  it('sends a different number on file to review', () => {
    const [row] = matchSapNumbers([['Harbor Foods', '7000009']], columns.columns, customers)
    expect(row.status).toBe('review')
    expect(row.message).toContain('Nothing is replaced')
  })
})
