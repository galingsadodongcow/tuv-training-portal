import { describe, expect, it } from 'vitest'
import type { Profile } from '../../types/auth'
import type { Customer, Inquiry, Quotation, QuotationLine, SalesOrder } from '../sales/types'
import { describeLead, describeOrder, describeQuotation } from './describe'

const person = (role: Profile['role'], changes: Partial<Profile> = {}) => ({ id: 'me', full_name: 'User', role, is_active: true, is_sales_supervisor: false, is_marketing: false, ...changes }) as Profile
const rep = person('sales')
const supervisor = person('sales', { id: 'boss', is_sales_supervisor: true })
const manager = person('manager', { id: 'manager' })
const customer = { id: 'c1', name: 'Acme', sap_customer_number: '20001', status: 'active' } as Customer
const keys = (record: { actions: { key: string }[] }) => record.actions.map((action) => action.key)

describe('a lead in the panel', () => {
  const lead = { id: 'l1', inquiry_number: 7, customer_id: 'c1', owner_id: 'me', status: 'new', channel: 'webshop', requirement_summary: 'Ten seats', next_action: null, follow_up_on: null } as Inquiry
  const show = (who: Profile, changes: Partial<Inquiry> = {}, facts: Partial<Parameters<typeof describeLead>[1]> = {}) =>
    describeLead(who, { lead: { ...lead, ...changes }, importKind: null, customer, contact: null, course: null, owner: null, quotation: null, order: null, sales: [{ id: 'me', full_name: 'User' }], today: '2026-12-28', ...facts })

  it('offers the owner the next step of each status', () => {
    expect(keys(show(rep))).toEqual(['qualify', 'follow-up', 'lost'])
    expect(keys(show(rep, { status: 'qualified' }))).toEqual(['quote', 'follow-up', 'lost'])
    expect(keys(show(rep, { status: 'lost' }))).toEqual([])
    // A webshop order is priced already and goes to the quotation at once.
    expect(keys(show(rep, {}, { importKind: 'order' }))).toEqual(['quote', 'follow-up', 'lost'])
    expect(keys(show(rep, { channel: 'sales_form' }, { isRegistration: true }))).toEqual(['quote', 'follow-up', 'lost'])
  })

  it('offers a lead without an owner to be taken, and to be assigned by the supervisor', () => {
    expect(keys(show(rep, { owner_id: null }))).toEqual(['take'])
    expect(keys(show(supervisor, { owner_id: null }))).toContain('assign')
  })

  it('offers nothing to people who only read', () => {
    expect(keys(show(rep, { owner_id: 'someone' }))).toEqual([])
    for (const who of [person('auditor'), person('operations')]) expect(keys(show(who))).toEqual([])
  })

  it('has one solid button at most', () => {
    for (const who of [rep, supervisor, person('administrator')]) for (const status of ['new', 'qualified', 'quoted'] as const) for (const owner of ['me', null]) {
      expect(show(who, { status, owner_id: owner }).actions.filter((action) => action.main).length).toBeLessThanOrEqual(1)
    }
  })
})

describe('a quotation in the panel', () => {
  const quotation = { id: 'q1', quotation_number: 3, customer_id: 'c1', owner_id: 'me', status: 'draft', discount_percent: 0, approval_status: 'not_required', valid_until: null } as unknown as Quotation
  const line = { id: 'x', quotation_id: 'q1', course_id: 'k', participant_count: 2, unit_price: 1000, list_price: 1000, currency: 'PHP', learning_type: 'classroom' } as unknown as QuotationLine
  const show = (who: Profile, changes: Partial<Quotation> = {}, lines = [line], facts: Partial<Parameters<typeof describeQuotation>[1]> = {}) =>
    describeQuotation(who, { quotation: { ...quotation, ...changes }, seenAt: '2026-12-28T01:00:00Z', lines, courseName: new Map([['k', 'ISO']]), customer, contact: null, owner: null, order: null, rejection: null, webshopTotal: null, today: '2026-12-28', ...facts })

  it('leads an empty draft to the full page, and submits a filled one', () => {
    expect(show(rep, {}, []).mainLink?.href).toBe('/sales/quotes/q1')
    expect(keys(show(rep, {}, []))).toEqual([])
    expect(keys(show(rep))).toEqual(['submit'])
  })

  it('records a yes or a no of the customer, and says when the offer has expired', () => {
    const sent = { status: 'sent', valid_until: '2026-12-28' } as Partial<Quotation>
    expect(keys(show(rep, sent))).toEqual(['accept', 'decline'])
    expect(show(rep, sent).badges[0].text).toBe('sent')
    expect(show(rep, { ...sent, valid_until: '2026-12-27' }).badges[0].text).toBe('expired')
    expect(keys(show(rep, { ...sent, valid_until: '2026-12-27' }))).toEqual(['accept', 'decline'])
    expect(show(rep, { status: 'declined', closed_reason: 'Too expensive' }).facts).toContainEqual({ label: 'Declined because', value: 'Too expensive' })
  })

  it('lets a Manager decide a price, but never their own quotation', () => {
    const waiting = { approval_status: 'pending' } as Partial<Quotation>
    expect(keys(show(manager, waiting))).toEqual(['approve', 'reject'])
    // The decision names the figures the person has read.
    expect(show(manager, waiting).actions.every((action) => action.hidden.seen_at === '2026-12-28T01:00:00Z')).toBe(true)
    expect(keys(show(manager, { ...waiting, owner_id: 'manager' }))).toEqual([])
    expect(keys(show(rep, waiting))).toEqual([])
  })

  it('names the discount and the missing list price beside the decision', () => {
    const fact = (record: ReturnType<typeof show>, label: string) => record.facts.find((item) => item.label === label)?.value
    const unlisted = { ...line, list_price: null } as QuotationLine
    const cut = show(manager, { approval_status: 'pending', discount_percent: 15 }, [unlisted])
    expect(fact(cut, 'Discount')).toMatch(/^15%, −.*300\.00$/)
    expect(fact(cut, 'Against list price')).toBe('No approved list price')
    expect(cut.lines?.rows[0].detail).toContain('no approved list price')
    const mixed = show(manager, { approval_status: 'pending', discount_percent: 20 }, [line, unlisted])
    expect(fact(mixed, 'Against list price')).toBe('20% below, not every line has a list price')
    expect(mixed.lines?.rows[0].detail).toContain('net 20% below')
    expect(fact(show(rep), 'Discount')).toBe('None')
    expect(fact(show(rep), 'Against list price')).toBe('At or above')
  })

  it('warns when the webshop order adds up to another total, and leads a draft to the full page', () => {
    const severe = (record: ReturnType<typeof show>) => record.warnings.filter((item) => item.severe).length
    const draft = show(rep, {}, [line], { webshopTotal: 2500 })
    expect(severe(draft)).toBe(1)
    expect(keys(draft)).toEqual([])
    expect(draft.mainLink?.href).toBe('/sales/quotes/q1')
    expect(severe(show(manager, { approval_status: 'pending' }, [line], { webshopTotal: 2500 }))).toBe(1)
    expect(severe(show(rep, {}, [line], { webshopTotal: 2000 }))).toBe(0)
  })

  it('says what the order will need, to the people who sell', () => {
    const texts = (record: ReturnType<typeof show>) => record.warnings.map((item) => item.text.split('.')[0])
    const facts = { customer: { ...customer, sap_customer_number: null } as Customer }
    expect(texts(show(rep, { status: 'sent' }, [line], facts))).toEqual(['This customer has no SAP number', 'No customer contact yet'])
    expect(texts(show(rep, { status: 'sent', contact_id: 'p' }))).toEqual([])
    expect(texts(show(manager, { status: 'sent' }, [line], facts))).toEqual([])
    expect(texts(show(rep, { status: 'expired' }, [line], facts))).toEqual([])
  })
})

describe('an order in the panel', () => {
  const order = { id: 'o1', order_number: 4, customer_id: 'c1', contact_id: 'p', sales_owner_id: 'me', operations_owner_id: null, operations_target_id: null, status: 'pending_operations', requested_start_date: '2027-01-10', delivery_notes: null } as unknown as SalesOrder
  const show = (who: Profile, changes: Partial<SalesOrder> = {}) => describeOrder(who, { order: { ...order, ...changes }, lines: [], courseName: new Map(), customer, contact: null, names: new Map() })

  it('gives each step to Operations only', () => {
    const operations = person('operations', { id: 'ops' })
    expect(keys(show(operations))).toEqual(['accept', 'return'])
    expect(keys(show(operations, { status: 'with_operations' }))).toEqual(['start'])
    expect(keys(show(operations, { status: 'fulfillment' }))).toEqual(['complete'])
    expect(keys(show(rep))).toEqual([])
  })

  it('asks for a reason before taking over a handoff addressed to a colleague', () => {
    const [accept] = show(person('operations', { id: 'ops' }), { operations_target_id: 'other' }).actions
    expect(accept.label).toBe('Take over and accept')
    expect(accept.fields?.[0]).toMatchObject({ name: 'reason', required: true })
  })

  it('names what an order still misses and leads Sales to the full page', () => {
    const draft = show(rep, { status: 'draft' })
    expect(draft.warnings.map((item) => item.text)).toEqual(['Still missing: delivery notes.'])
    expect(draft.mainLink).toEqual({ label: 'Prepare the order', href: '/sales/orders/o1' })
  })
})
