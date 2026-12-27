import { describe, expect, it } from 'vitest'
import { mapColumns, parseCsv } from '../marketing/importing'
import { mapSetupColumns, matchSapNumbers } from '../setupImports/definitions'
import { dataGaps, gapTable, missingSources, priorityOf, WORK_FILES, workFile, workFileRows, workFilesFor } from './gaps'
import type { QualityData, SourceStates } from './rules'

const TODAY = '2026-12-27'
const session = (id: string, starts_on: string, over: Partial<QualityData['sessions'][number]> = {}): QualityData['sessions'][number] => ({ id, session_number: `SES-${id}`, course_id: 'a', trainer_id: null, status: 'scheduled', offering_type: 'public', publication_status: 'published', starts_on, ends_on: starts_on, ...over })
const course = (id: string, title = `Course ${id}`): QualityData['courses'][number] => ({ id, code: `C-${id}`, title, category_id: 'cat', duration_minutes: 480, default_capacity: 12, default_min_participants: 4, is_active: true, webshop_url: null })
const data = (): QualityData => ({
  courses: [course('a'), course('b'), course('s', 'Sample course')], categories: [], prices: [],
  trainers: [{ id: 't1', name: 'Trainer One', is_active: true }, { id: 't2', name: 'Trainer Two', is_active: false }],
  qualifications: [{ trainer_id: 't1', course_id: 'a', qualified_until: '2027-01-11', is_active: true }, { trainer_id: 't2', course_id: 'b', qualified_until: null, is_active: true }],
  sessions: [
    session('1', '2027-01-10', { ends_on: '2027-01-12' }), session('2', '2027-01-11', { trainer_id: 't1' }), session('3', '2027-01-26', { course_id: 'b' }),
    session('4', '2027-02-25', { offering_type: 'private' }), session('5', '2027-02-26'), session('6', '2026-12-26'), session('7', '2027-01-05', { status: 'cancelled' }),
  ],
  blocks: [], contacts: [], leads: [], quotations: [], campaigns: null, leadsWithCampaign: null,
  customers: [{ id: 'c1', name: 'Real Foods', status: 'active', sap_customer_number: null }, { id: 'c2', name: 'Sample Corp', status: 'active', sap_customer_number: ' ' }, { id: 'c3', name: 'Done Inc', status: 'active', sap_customer_number: '100' }],
  orders: [{ id: 'o', order_number: 'ORD-1', customer_id: 'c1', status: 'draft' }],
  sessionListings: [{ session_id: '2', docebo_id: 'D-1' }], courseListings: [{ course_id: 'a', pimcore_id: 'P-1' }],
})

describe('data to complete', () => {
  it('puts a session in its period at the edges', () => {
    expect([0, 14, 15, 30, 31, 60, 61].map(priorityOf)).toEqual([1, 1, 2, 2, 3, 3, 4])
  })

  it('counts open gaps of upcoming sessions per period', () => {
    const table = gapTable(dataGaps(data(), TODAY))
    expect(table.map((row) => row.sessions)).toEqual([1, 2, 1, 1])
    expect(table.map((row) => row.counts.noTrainer)).toEqual([1, 1, 1, 1])
  })

  it('needs a qualification that lasts to the last training day, from an active trainer', () => {
    const gaps = dataGaps(data(), TODAY)
    const cover = new Map(gaps.sessions.map((item) => [item.number, item.noCover]))
    expect(cover.get('SES-1')).toBe(true)
    expect(cover.get('SES-2')).toBe(false)
    expect(cover.get('SES-3')).toBe(true)
    expect(gaps.courses.filter((item) => item.noTrainer).map((item) => item.code)).toEqual(['C-b', 'C-s'])
  })

  it('asks for a webshop listing for public sessions only', () => {
    const gaps = dataGaps(data(), TODAY)
    expect(gaps.sessions.filter((item) => item.noListing).map((item) => item.number)).toEqual(['SES-1', 'SES-3', 'SES-5'])
  })

  it('lists customers without a SAP number, business records first, and marks samples', () => {
    expect(dataGaps(data(), TODAY).customers).toEqual([{ id: 'c1', name: 'Real Foods', sample: false, openOrders: 1 }, { id: 'c2', name: 'Sample Corp', sample: true, openOrders: 0 }])
  })

  it('leaves every unknown value empty in the files, and the imports read the columns', () => {
    const gaps = dataGaps(data(), TODAY)
    for (const file of WORK_FILES) {
      const parsed = parseCsv(workFile(file, gaps))
      expect(parsed.rows).toHaveLength(workFileRows(file, gaps))
      const empty: Record<string, string> = { sap_numbers: 'sap_customer_number', trainer_qualifications: 'trainer_name', session_trainers: 'trainer_name', pimcore_products: 'product_id', docebo_listings: 'session_id', non_working_days: 'date' }
      const at = parsed.headers.indexOf(empty[file])
      expect(at).toBeGreaterThanOrEqual(0)
      expect(parsed.rows.every((row) => row[at] === '')).toBe(true)
    }
    expect(mapSetupColumns('trainer_qualifications', parseCsv(workFile('trainer_qualifications', gaps)).headers).missing).toEqual([])
    expect(mapColumns('pimcore_products', parseCsv(workFile('pimcore_products', gaps)).headers).missing).toEqual([])
    expect(mapColumns('docebo_sessions', parseCsv(workFile('docebo_listings', gaps)).headers).missing).toEqual([])
  })

  it('records nothing from a file that comes back unfilled', () => {
    const parsed = parseCsv(workFile('sap_numbers', dataGaps(data(), TODAY)))
    const { columns } = mapSetupColumns('customer_sap_numbers', parsed.headers)
    expect(matchSapNumbers(parsed.rows, columns, data().customers as never).every((row) => row.status === 'invalid')).toBe(true)
  })

  it('names a source that did not load, and limits the files of a sales person', () => {
    expect(missingSources(['customers', 'orders'], { customers: 'failed', orders: 'empty' } as unknown as SourceStates)).toEqual(['customers'])
    expect(workFilesFor('sales')).not.toContain('sap_numbers')
  })
})
