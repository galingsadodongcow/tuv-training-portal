import { describe, expect, it } from 'vitest'
import { assess, CHECK_NEEDS, deriveFindings, filterFindings, matchesRecord, registerRows, sortFindings, sourceStateOf, statesOf, summarizeChecks, visibleAreas, withRoleLimits, type QualityData } from './rules'

const TODAY = '2027-03-10'
const course = (id: string, over: Partial<QualityData['courses'][number]> = {}): QualityData['courses'][number] => ({ id, code: `C-${id}`, title: `Course ${id}`, category_id: 'cat', duration_minutes: 480, default_capacity: 12, default_min_participants: 4, is_active: true, webshop_url: 'https://shop.example.com/p', ...over })
const session = (id: string, over: Partial<QualityData['sessions'][number]> = {}): QualityData['sessions'][number] => ({ id, session_number: `SES-${id}`, course_id: 'a', trainer_id: 't1', status: 'scheduled', offering_type: 'public', publication_status: 'published', starts_on: '2027-04-01', ...over })

const clean = (): QualityData => ({
  courses: [course('a')],
  categories: [{ id: 'cat', is_active: true }],
  prices: [{ course_id: 'a', is_active: true }],
  trainers: [{ id: 't1', name: 'Trainer One', is_active: true }, { id: 't2', name: 'Trainer Two', is_active: true }],
  qualifications: [{ trainer_id: 't1', course_id: 'a', qualified_until: null, is_active: true }, { trainer_id: 't2', course_id: 'a', qualified_until: '2028-01-01', is_active: true }],
  sessions: [session('1')],
  blocks: [{ session_id: '1', trainer_id: 't1', starts_at: '2027-04-01T01:00:00Z', ends_at: '2027-04-01T09:00:00Z' }],
  customers: [{ id: 'cu', name: 'Sample Foods Inc.', status: 'active', sap_customer_number: '100200' }],
  contacts: [{ id: 'co', customer_id: 'cu', full_name: 'Sample Person', email: 'person@example.com', phone: null, is_active: true }],
  leads: [{ id: 'l1', inquiry_number: 'INQ-00001', customer_id: 'cu', owner_id: 'u1', status: 'new', channel: 'webshop', follow_up_on: '2027-03-12' }],
  quotations: [],
  orders: [{ id: 'o1', order_number: 'ORD-00001', customer_id: 'cu', status: 'with_operations' }],
  sessionListings: [{ session_id: '1', docebo_id: 'D-1' }],
  courseListings: [{ course_id: 'a', pimcore_id: 'P-1' }],
  campaigns: null,
  leadsWithCampaign: null,
})
const keys = (data: QualityData) => deriveFindings(data, TODAY).map((item) => item.key)
const find = (data: QualityData, key: string) => deriveFindings(data, TODAY).find((item) => item.key === key)

describe('data quality findings', () => {
  it('reports nothing for complete records', () => {
    expect(keys(clean())).toEqual([])
  })

  it('counts a course as covered only by an active trainer with a valid qualification', () => {
    const data = clean()
    data.qualifications = [{ trainer_id: 't1', course_id: 'a', qualified_until: '2027-03-09', is_active: true }, { trainer_id: 't2', course_id: 'a', qualified_until: null, is_active: false }]
    expect(find(data, 'course-no-trainer')?.records.map((item) => item.ref)).toEqual(['C-a'])
    expect(find(data, 'qualification-expired')?.records).toHaveLength(1)
    // The last valid day still counts.
    data.qualifications[0].qualified_until = TODAY
    expect(find(data, 'course-no-trainer')).toBeUndefined()
    expect(find(data, 'course-one-trainer')?.records[0].detail).toBe('Trainer One')
  })

  it('flags catalogue gaps on active courses only', () => {
    const data = clean()
    data.courses = [course('a', { code: 'TBC-014', webshop_url: 'http://shop.example.com', default_min_participants: 14, duration_minutes: 0, category_id: 'gone' }), course('b', { is_active: false, code: 'TBC-2', webshop_url: null })]
    expect(keys(data).filter((key) => key.startsWith('course-')).sort()).toEqual(['course-category', 'course-code-placeholder', 'course-duration', 'course-minimum', 'course-no-external-id', 'course-no-price', 'course-no-trainer', 'course-no-webshop'].filter((key) => !['course-no-price', 'course-no-trainer', 'course-no-external-id'].includes(key)).sort())
    expect(find(data, 'course-minimum')?.records[0].detail).toBe('Minimum 14, capacity 12')
  })

  it('separates a missing SAP number by business stage and never calls it a defect', () => {
    const data = clean()
    data.customers = [{ id: 'cu', name: 'Sample Foods Inc.', status: 'active', sap_customer_number: null }, { id: 'p', name: 'Prospect Co', status: 'active', sap_customer_number: ' ' }, { id: 'x', name: 'Archived Co', status: 'archived', sap_customer_number: null }]
    data.contacts.push({ id: 'c2', customer_id: 'p', full_name: 'Other Person', email: null, phone: '123', is_active: true })
    const ordered = find(data, 'customer-sap-ordered')
    const prospect = find(data, 'customer-sap-prospect')
    expect(ordered?.records.map((item) => item.ref)).toEqual(['Sample Foods Inc.'])
    expect(ordered?.cls).toBe('missing')
    expect(ordered?.records[0].href).toBe('/customers/cu?edit=sap')
    expect(prospect?.records.map((item) => item.ref)).toEqual(['Prospect Co'])
    expect(prospect?.cls).toBe('optional')
  })

  it('finds look-alike customers and shared SAP numbers', () => {
    const data = clean()
    data.customers.push({ id: 'd', name: 'SAMPLE FOODS, INC', status: 'active', sap_customer_number: '100200' })
    data.contacts.push({ id: 'c3', customer_id: 'd', full_name: 'Third Person', email: null, phone: null, is_active: true })
    expect(find(data, 'customer-duplicate-name')?.records).toHaveLength(2)
    expect(find(data, 'customer-duplicate-sap')?.severity).toBe('high')
    expect(find(data, 'contact-no-details')?.records.map((item) => item.ref)).toEqual(['Third Person'])
  })

  it('finds a trainer on two sessions at one time, and not on back-to-back or cancelled sessions', () => {
    const data = clean()
    data.sessions = [session('1'), session('2'), session('3'), session('4', { status: 'cancelled' })]
    data.sessionListings = ['1', '2', '3'].map((id) => ({ session_id: id, docebo_id: `D-${id}` }))
    data.blocks = [
      { session_id: '1', trainer_id: 't1', starts_at: '2027-04-01T01:00:00Z', ends_at: '2027-04-01T09:00:00Z' },
      { session_id: '2', trainer_id: 't1', starts_at: '2027-04-01T08:00:00Z', ends_at: '2027-04-01T10:00:00Z' },
      { session_id: '3', trainer_id: 't1', starts_at: '2027-04-01T10:00:00Z', ends_at: '2027-04-01T12:00:00Z' },
      { session_id: '4', trainer_id: 't1', starts_at: '2027-04-01T01:00:00Z', ends_at: '2027-04-01T09:00:00Z' },
    ]
    expect(find(data, 'trainer-conflict')?.records.map((item) => item.ref).sort()).toEqual(['SES-1', 'SES-2'])
  })

  it('lists upcoming sessions without a trainer or without a Docebo record, with the first day as the date', () => {
    const data = clean()
    data.sessions = [session('1', { trainer_id: null }), session('2', { trainer_id: null, starts_on: '2027-03-01' }), session('3', { offering_type: 'private' }), session('5', { trainer_id: 'gone' })]
    data.sessionListings = []
    expect(find(data, 'session-no-trainer')?.records).toEqual([expect.objectContaining({ ref: 'SES-1', due: '2027-04-01' })])
    expect(find(data, 'session-no-external-id')?.records.map((item) => item.ref)).toEqual(['SES-1', 'SES-5'])
    expect(find(data, 'session-no-external-id')?.cls).toBe('validate')
    expect(find(data, 'session-inactive-trainer')?.records.map((item) => item.ref)).toEqual(['SES-5'])
  })

  it('reports commercial gaps on open leads and orders', () => {
    const data = clean()
    data.leads = [
      { id: 'l1', inquiry_number: 'INQ-00001', customer_id: 'cu', owner_id: null, status: 'new', channel: null, follow_up_on: '2027-03-09' },
      { id: 'l2', inquiry_number: 'INQ-00002', customer_id: 'cu', owner_id: null, status: 'lost', channel: 'referral', follow_up_on: '2027-01-01' },
      { id: 'l3', inquiry_number: 'INQ-00003', customer_id: 'cu', owner_id: 'u1', status: 'quoted', channel: 'webshop', follow_up_on: TODAY },
    ]
    data.orders.push({ id: 'o2', order_number: 'ORD-00002', customer_id: 'cu', status: 'returned' }, { id: 'o3', order_number: 'ORD-00003', customer_id: 'cu', status: 'pending_operations' })
    data.quotations = [{ id: 'q1', quotation_number: 'Q-00001', status: 'draft', lines: 0 }, { id: 'q2', quotation_number: 'Q-00002', status: 'draft', lines: 2 }]
    expect(find(data, 'lead-no-owner')?.records.map((item) => item.ref)).toEqual(['INQ-00001'])
    expect(find(data, 'lead-follow-up-overdue')?.records.map((item) => item.ref)).toEqual(['INQ-00001'])
    expect(find(data, 'lead-no-source')?.cls).toBe('historical')
    expect(find(data, 'order-returned')?.records[0].href).toBe('/sales/orders/o2')
    expect(find(data, 'order-handoff-waiting')?.records).toHaveLength(1)
    expect(find(data, 'quotation-no-lines')?.records.map((item) => item.ref)).toEqual(['Q-00001'])
    expect(find(data, 'lead-no-campaign')).toBeUndefined()
  })

  it('adds campaign findings only when campaign records exist', () => {
    const data = clean()
    data.campaigns = [
      { id: 'k1', code: 'K1', name: 'One', status: 'active', owner_id: null, tracking_url: null, utm_campaign: ' ' },
      { id: 'k2', code: 'K2', name: 'Two', status: 'draft', owner_id: 'u1', tracking_url: null, utm_campaign: null },
      { id: 'k3', code: 'K3', name: 'Three', status: 'archived', owner_id: null, tracking_url: null, utm_campaign: null },
    ]
    data.leadsWithCampaign = []
    expect(find(data, 'campaign-no-owner')?.records.map((item) => item.ref)).toEqual(['K1'])
    expect(find(data, 'campaign-no-tracking')?.records.map((item) => item.ref)).toEqual(['K1'])
    expect(find(data, 'lead-no-campaign')?.cls).toBe('optional')
    data.sessionListings = [{ session_id: '1', docebo_id: 'D-1', discrepancy_status: 'open' }]
    expect(find(data, 'listing-discrepancy')?.records).toHaveLength(1)
  })

  it('sorts by priority then size, filters, searches and builds one register row per record', () => {
    const data = clean()
    data.customers.push({ id: 'p', name: 'Prospect Co', status: 'active', sap_customer_number: null })
    data.orders.push({ id: 'o2', order_number: 'ORD-00002', customer_id: 'cu', status: 'returned' })
    const sorted = sortFindings(deriveFindings(data, TODAY))
    expect(sorted[0].severity).toBe('high')
    expect(sorted.at(-1)?.severity).toBe('low')
    expect(filterFindings(sorted, { area: 'customers', cls: 'optional' }).map((item) => item.key)).toEqual(['customer-sap-prospect'])
    expect(registerRows(sorted)).toHaveLength(sorted.reduce((sum, item) => sum + item.records.length, 0))
    expect(matchesRecord({ id: '1', ref: 'SES-00012', label: 'ISO 9001', href: '/x' }, ' iso ')).toBe(true)
    expect(matchesRecord({ id: '1', ref: 'SES-00012', label: 'ISO 9001', href: '/x' }, '14001')).toBe(false)
    expect(visibleAreas('sales')).toEqual(['catalogue', 'marketing'])
    expect(visibleAreas('manager')).toHaveLength(5)
  })
})

describe('check reliability', () => {
  /** One record of every defect the page knows, so that every check has something to find. */
  const broken = (): QualityData => ({
    courses: [
      course('a', { category_id: null, code: 'TBC-1', webshop_url: null, duration_minutes: 0, default_capacity: 2, default_min_participants: 5, title: 'Same title' }),
      course('b', { title: 'Same title' }),
      course('c'),
    ],
    categories: [{ id: 'cat', is_active: true }],
    prices: [{ course_id: 'b', is_active: true }, { course_id: 'c', is_active: true }],
    trainers: [{ id: 't1', name: 'Same Name', is_active: true }, { id: 't2', name: 'Same Name', is_active: true }, { id: 't3', name: 'Gone Trainer', is_active: false }, { id: 't4', name: 'Late Trainer', is_active: true }],
    qualifications: [
      { trainer_id: 't1', course_id: 'b', qualified_until: null, is_active: true },
      { trainer_id: 't4', course_id: 'c', qualified_until: '2027-03-20', is_active: true },
      { trainer_id: 't4', course_id: 'b', qualified_until: '2027-01-01', is_active: true },
    ],
    sessions: [
      session('1', { course_id: 'b', trainer_id: 't3' }),
      session('2', { course_id: 'b', trainer_id: null }),
      session('3', { course_id: 'c', trainer_id: 't4', starts_on: '2027-04-01' }),
      session('4', { course_id: 'b', trainer_id: 't1' }),
      session('5', { course_id: 'b', trainer_id: 't1' }),
    ],
    blocks: [
      { session_id: '4', trainer_id: 't1', starts_at: '2027-04-01T01:00:00Z', ends_at: '2027-04-01T09:00:00Z', starts_on: '2027-04-01' },
      { session_id: '5', trainer_id: 't1', starts_at: '2027-04-01T03:00:00Z', ends_at: '2027-04-01T09:00:00Z', starts_on: '2027-04-01' },
    ],
    customers: [
      { id: 'c1', name: 'Twin Company', status: 'active', sap_customer_number: null },
      { id: 'c2', name: 'Twin Company', status: 'active', sap_customer_number: '55555' },
      { id: 'c3', name: 'Third Company', status: 'active', sap_customer_number: '55555' },
      { id: 'c4', name: 'Prospect Company', status: 'active', sap_customer_number: null },
    ],
    contacts: [{ id: 'k1', customer_id: 'c1', full_name: 'No Details', email: null, phone: null, is_active: true }],
    leads: [{ id: 'l1', inquiry_number: 'INQ-00001', customer_id: 'c1', owner_id: null, status: 'new', channel: null, follow_up_on: '2027-03-01' }],
    quotations: [{ id: 'q1', quotation_number: 'Q-00001', status: 'draft', lines: 0 }],
    orders: [{ id: 'o1', order_number: 'ORD-00001', customer_id: 'c1', status: 'returned' }, { id: 'o2', order_number: 'ORD-00002', customer_id: 'c1', status: 'pending_operations' }],
    sessionListings: [{ session_id: '1', docebo_id: null, discrepancy_status: 'open' }],
    courseListings: [],
    campaigns: [{ id: 'm1', code: 'CMP-1', name: 'Campaign', status: 'active', owner_id: null, tracking_url: null, utm_campaign: null }],
    leadsWithCampaign: [],
  })

  it('declares the sources of every check, and every one of the 34 checks finds its defect', () => {
    const { checks, findings } = assess(broken(), TODAY)
    expect(checks).toHaveLength(34)
    expect(checks.map((item) => item.key).sort()).toEqual(Object.keys(CHECK_NEEDS).sort())
    expect(checks.filter((item) => item.state !== 'evaluated')).toEqual([])
    expect(checks.filter((item) => !item.records).map((item) => item.key)).toEqual([])
    expect(findings).toHaveLength(34)
  })

  it('evaluates every check on complete records and finds nothing', () => {
    const data = { ...clean(), campaigns: [], leadsWithCampaign: ['l1'] }
    const { checks, findings } = assess(data, TODAY)
    expect(findings).toEqual([])
    expect(summarizeChecks(checks)).toEqual({ total: 34, assessed: 34, clear: 34, withFindings: 0, partial: 0, unable: 0, clearShare: 1 })
  })

  it('gives no answer when a needed source failed: no finding, no count, and no share of the total', () => {
    const data = broken()
    data.qualifications = []
    const sources = { ...statesOf(data), qualifications: 'failed' as const }
    const { checks, findings } = assess(data, TODAY, sources)
    const unable = checks.filter((item) => item.state === 'unable').map((item) => item.key).sort()
    expect(unable).toEqual(['course-no-trainer', 'course-one-trainer', 'qualification-expired', 'session-trainer-unqualified', 'trainer-no-qualification'])
    // Without this rule every course would read as "no qualified trainer", a false finding.
    expect(findings.some((item) => unable.includes(item.key))).toBe(false)
    expect(checks.find((item) => item.key === 'course-no-trainer')).toMatchObject({ records: null, reason: 'Trainer qualifications: failed' })
    const summary = summarizeChecks(checks)
    expect(summary).toMatchObject({ total: 34, assessed: 29, unable: 5 })
    expect(summary.clearShare).toBe(summary.clear / 29)
  })

  it('a failed source never makes a clean page: every check that needs it stays unanswered', () => {
    const data = { ...clean(), customers: [], campaigns: [], leadsWithCampaign: ['l1'] }
    const { checks, findings } = assess(data, TODAY, { ...statesOf(data), customers: 'unavailable' })
    expect(findings.filter((item) => item.area === 'customers' && item.key !== 'contact-no-details')).toEqual([])
    expect(checks.filter((item) => item.state === 'unable').map((item) => item.key).sort()).toEqual(['customer-duplicate-name', 'customer-duplicate-sap', 'customer-no-contact', 'customer-sap-ordered', 'customer-sap-prospect'])
    expect(summarizeChecks([]).clearShare).toBeNull()
  })

  it('keeps a check whose labels are missing, and says so', () => {
    const data = broken()
    const { checks, findings } = assess(data, TODAY, { ...statesOf(data), customers: 'denied' })
    expect(checks.find((item) => item.key === 'lead-no-owner')).toMatchObject({ state: 'partial', records: 1 })
    expect(findings.find((item) => item.key === 'lead-no-owner')?.partial).toBe(true)
  })

  it('reads the campaign checks as waiting for the database when no campaign records exist', () => {
    const { checks } = assess(clean(), TODAY)
    expect(checks.filter((item) => item.state === 'unable').map((item) => [item.key, item.reason])).toEqual([
      ['lead-no-campaign', 'Campaign links of leads: database update required'],
      ['campaign-no-owner', 'Campaigns: database update required'],
      ['campaign-no-tracking', 'Campaigns: database update required'],
    ])
  })

  it('checks a qualification against the training day, for the session trainer and for each block', () => {
    const data = { ...clean() }
    data.qualifications = [{ trainer_id: 't1', course_id: 'a', qualified_until: '2027-03-31', is_active: true }, { trainer_id: 't2', course_id: 'a', qualified_until: '2027-04-01', is_active: true }]
    // Valid today (10 March), ended one day before the training on 1 April.
    expect(find(data, 'course-no-trainer')).toBeUndefined()
    expect(find(data, 'session-trainer-unqualified')?.records.map((item) => [item.ref, item.detail])).toEqual([['SES-1', 'Trainer One: qualified until 2027-03-31, training day 2027-04-01']])
    data.sessions = [session('1', { trainer_id: 't2' })]
    data.blocks = [{ session_id: '1', trainer_id: 't2', starts_at: '2027-04-01T01:00:00Z', ends_at: '2027-04-01T09:00:00Z', starts_on: '2027-04-01' }, { session_id: '1', trainer_id: 't2', starts_at: '2027-04-02T01:00:00Z', ends_at: '2027-04-02T09:00:00Z', starts_on: '2027-04-02' }]
    // The last valid day counts. The second training day is one day too late.
    expect(find(data, 'session-trainer-unqualified')?.records.map((item) => item.detail)).toEqual(['Trainer Two: qualified until 2027-04-01, training day 2027-04-02'])
    data.qualifications = []
    expect(find(data, 'session-trainer-unqualified')?.records[0].detail).toBe('Trainer Two: no active qualification for this course')
  })

  it('reads a database error into a state and never into an empty result', () => {
    expect(sourceStateOf(null, 0)).toBe('empty')
    expect(sourceStateOf(null, 3)).toBe('loaded')
    expect(sourceStateOf({ code: '42501', message: 'permission denied for table quotations' }, 0)).toBe('denied')
    expect(sourceStateOf({ code: '42P01', message: 'relation does not exist' }, 0)).toBe('update_required')
    expect(sourceStateOf({ code: 'PGRST205', message: 'Could not find the table' }, 0)).toBe('update_required')
    expect(sourceStateOf({ code: '57014', message: 'canceling statement due to statement timeout' }, 0)).toBe('unavailable')
    expect(sourceStateOf({ message: 'TypeError: fetch failed' }, 0)).toBe('unavailable')
    expect(sourceStateOf({ code: 'XX000', message: 'internal error' }, 0)).toBe('failed')
    expect(sourceStateOf('something odd', 0)).toBe('failed')
  })

  it('marks sources a role is not allowed to read, since such a read returns no rows and no error', () => {
    const data = { ...clean(), campaigns: [], leadsWithCampaign: [] }
    const limited = withRoleLimits(statesOf(data), 'operations', false)
    expect([limited.quotations, limited.campaigns, limited.leadsWithCampaign, limited.orders]).toEqual(['denied', 'denied', 'denied', 'loaded'])
    expect(assess(data, TODAY, limited).checks.find((item) => item.key === 'quotation-no-lines')).toMatchObject({ state: 'unable', reason: 'Quotations: insufficient permissions' })
    expect(withRoleLimits(statesOf(data), 'manager', true).quotations).toBe('empty')
  })
})
