import { describe, expect, it } from 'vitest'
import { currentFindings, displayItemNumber, filterItems, listItems, mayOwnItem, orderItems, queueCounts, sortItems, sourceCheck, standing, statusChoices, trackPayload, validationResults, type RemediationItem } from './remediation'
import type { Check, Finding } from './rules'

const finding = (key: string, ids: string[]): Finding => ({
  key, area: 'customers', title: `Finding ${key}`, severity: 'high', cls: 'missing', department: 'Sales', impact: 'Impact', action: 'Action',
  records: ids.map((id) => ({ id, ref: `REF-${id}`, label: `Record ${id}`, href: `/customers/${id}` })),
})
const check = (key: string, state: Check['state']): Check => ({ key, area: 'customers', title: key, severity: 'high', department: 'Sales', state, records: state === 'unable' ? null : 0 } as Check)

let counter = 0
function item(change: Partial<RemediationItem> = {}): RemediationItem {
  counter += 1
  return {
    id: `item-${counter}`, item_number: counter, finding_key: 'sap', record_id: 'a', record_ref: 'REF-a', record_label: 'Record a', record_href: '/customers/a', area: 'customers',
    rule_title: 'Finding sap', department: 'Sales', severity: 'high', impact: null, action: null, owner_id: null, target_date: null, status: 'open', remarks: null, evidence: null,
    exception_reason: null, exception_approved_by: null, resolved_by: null, resolved_at: null, last_validated_at: null, last_validation: null, reopen_count: 0, version: 1,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...change,
  }
}

const current = currentFindings([finding('sap', ['a', 'b'])], [check('sap', 'evaluated'), check('dup', 'evaluated'), check('broken', 'unable'), check('names', 'partial')])

describe('remediation register', () => {
  it('reads the record state from the current findings', () => {
    expect(sourceCheck({ finding_key: 'sap', record_id: 'a' }, current)).toBe('present')
    expect(sourceCheck({ finding_key: 'sap', record_id: 'gone' }, current)).toBe('cleared')
    // A check that ran and found nothing has no finding at all. Its records are cleared.
    expect(sourceCheck({ finding_key: 'dup', record_id: 'x' }, current)).toBe('cleared')
    expect(sourceCheck({ finding_key: 'names', record_id: 'x' }, current)).toBe('cleared')
  })

  it('never reads a check without an answer as a corrected record', () => {
    expect(sourceCheck({ finding_key: 'broken', record_id: 'x' }, current)).toBe('unknown')
    // A finding the role does not read is not in the checks at all.
    expect(sourceCheck({ finding_key: 'hidden', record_id: 'x' }, current)).toBe('unknown')
    const state = standing(item({ finding_key: 'broken', status: 'in_progress' }), current)
    expect(state).toMatchObject({ status: 'in_progress', check: 'unknown', drift: false })
    expect(standing(item({ finding_key: 'broken', status: 'resolved' }), current).status).toBe('resolved')
  })

  it('shows a resolved item as reopened when the defect is back', () => {
    expect(standing(item({ status: 'resolved', record_id: 'a' }), current)).toMatchObject({ status: 'reopened', drift: true })
    expect(standing(item({ status: 'resolved', record_id: 'gone' }), current)).toMatchObject({ status: 'resolved', drift: false })
  })

  it('keeps an item in work until a validation, and says when the record is corrected', () => {
    const state = standing(item({ status: 'in_progress', record_id: 'gone' }), current)
    expect(state).toMatchObject({ status: 'in_progress', check: 'cleared', drift: true })
    expect(standing(item({ status: 'pending_validation', record_id: 'a' }), current)).toMatchObject({ status: 'pending_validation', drift: true })
  })

  it('leaves an approved exception alone', () => {
    expect(standing(item({ status: 'approved_exception', record_id: 'a' }), current)).toMatchObject({ status: 'approved_exception', drift: false, note: null })
    expect(standing(item({ status: 'approved_exception', record_id: 'gone' }), current).note).toContain('no longer needed')
  })

  it('sorts items into queues', () => {
    const items = [
      item({ owner_id: 'me', status: 'assigned', target_date: '2026-12-01' }),
      item({ status: 'open', record_id: 'b' }),
      item({ status: 'resolved', record_id: 'gone' }),
      item({ status: 'resolved', record_id: 'a', owner_id: 'me' }),
      item({ status: 'approved_exception', target_date: '2026-01-01' }),
      item({ status: 'pending_validation', owner_id: 'other', target_date: '2027-01-01' }),
    ]
    const rows = listItems(items, current, '2026-12-27')
    expect(queueCounts(rows, 'me')).toEqual({ work: 4, mine: 2, unassigned: 1, overdue: 1, validation: 1, reopened: 1, resolved: 1, exceptions: 1, all: 6 })
    // An exception or a resolved item is never overdue.
    expect(rows.filter((row) => row.overdue).map((row) => row.item.status)).toEqual(['assigned'])
    expect(sortItems(rows)[0].item.status).toBe('assigned')
  })

  it('puts the register in the order of the address, for the page and its file', () => {
    const rows = listItems([
      item({ item_number: 61, severity: 'low', target_date: '2026-12-01', status: 'assigned', owner_id: 'z' }),
      item({ item_number: 62, severity: 'high' }),
      item({ item_number: 63, severity: 'medium', owner_id: 'a', status: 'assigned' }),
    ], current, '2026-12-27')
    const numbers = (query: { sort?: string; dir?: string }) => orderItems(rows, query, (id) => ({ a: 'Ana', z: 'Zoe' })[id]).map((row) => row.item.item_number)
    // Overdue work first, then by priority.
    expect(numbers({})).toEqual([61, 62, 63])
    expect(numbers({ sort: 'priority', dir: 'asc' })).toEqual([62, 63, 61])
    expect(numbers({ sort: 'item', dir: 'desc' })).toEqual([63, 62, 61])
    // Nobody stands last, in both directions.
    expect(numbers({ sort: 'owner', dir: 'desc' })).toEqual([61, 63, 62])
    expect(numbers({ sort: 'unknown', dir: 'asc' })).toEqual([61, 62, 63])
  })

  it('filters by department, owner and search', () => {
    const rows = listItems([item({ department: 'Operations', record_ref: 'ISO-9001', item_number: 41 }), item({ owner_id: 'u1', remarks: 'Waiting for the SAP team', item_number: 42 })], current, '2026-12-27')
    expect(filterItems(rows, { queue: 'all', department: 'Operations' }, 'me')).toHaveLength(1)
    expect(filterItems(rows, { queue: 'all', owner: 'none' }, 'me').map((row) => row.item.item_number)).toEqual([41])
    expect(filterItems(rows, { queue: 'all', owner: 'u1' }, 'me').map((row) => row.item.item_number)).toEqual([42])
    expect(filterItems(rows, { queue: 'all', search: 'sap team' }, 'me').map((row) => row.item.item_number)).toEqual([42])
    expect(filterItems(rows, { queue: 'all', search: 'REM-00041' }, 'me').map((row) => row.item.item_number)).toEqual([41])
    expect(filterItems(rows, { queue: 'all', search: 'iso-9001' }, 'me')).toHaveLength(1)
  })

  it('offers an exception only to a manager or the administrator, and never offers Reopened by hand', () => {
    expect(statusChoices('operations', 'open')).not.toContain('approved_exception')
    expect(statusChoices('manager', 'open')).toContain('approved_exception')
    expect(statusChoices('administrator', 'open')).not.toContain('reopened')
    expect(statusChoices('operations', 'reopened')).toContain('reopened')
  })

  it('sends one validation result per item, with unknown for a check without an answer', () => {
    const results = validationResults([item({ id: 'p', record_id: 'a' }), item({ id: 'c', record_id: 'gone' }), item({ id: 'u', finding_key: 'broken' })], current)
    expect(results).toEqual([{ id: 'p', result: 'present' }, { id: 'c', result: 'cleared' }, { id: 'u', result: 'unknown' }])
  })

  it('tracks only records that are not on the register yet', () => {
    const source = finding('sap', ['a', 'b', 'c'])
    expect(trackPayload(source, new Set(['sap|a'])).map((row) => row.record_id)).toEqual(['b', 'c'])
    expect(trackPayload(source, new Set(), 'c')).toEqual([expect.objectContaining({ finding_key: 'sap', record_id: 'c', record_ref: 'REF-c', record_href: '/customers/c', department: 'Sales', severity: 'high' })])
    expect(displayItemNumber(7)).toBe('REM-00007')
  })
})

describe('roles that read only part of the records', () => {
  const checks = [check('customer-sap-ordered', 'evaluated'), check('customer-sap-prospect', 'evaluated'), check('session-no-trainer', 'evaluated')]
  const findings = [finding('customer-sap-ordered', ['a']), finding('customer-sap-prospect', ['b'])]

  it('gives Operations no "corrected" for a customer whose draft order it does not read', () => {
    // Customer b has a draft order. The Administrator finds b with the ordered customers, Operations with the prospects.
    const seen = currentFindings(findings, checks, 'operations')
    expect(sourceCheck({ finding_key: 'customer-sap-ordered', record_id: 'b' }, seen)).toBe('present')
    expect(standing(item({ finding_key: 'customer-sap-ordered', record_id: 'b', status: 'in_progress' }), seen)).toMatchObject({ drift: false, check: 'present' })
    expect(sourceCheck({ finding_key: 'customer-sap-prospect', record_id: 'b' }, seen)).toBe('present')
    // In neither list: the number is on record.
    expect(sourceCheck({ finding_key: 'customer-sap-ordered', record_id: 'gone' }, seen)).toBe('cleared')
    expect(sourceCheck({ finding_key: 'session-no-trainer', record_id: 'gone' }, seen)).toBe('cleared')
  })

  it('gives the Manager no "corrected" for sessions, and the Administrator an answer for everything', () => {
    expect(sourceCheck({ finding_key: 'session-no-trainer', record_id: 'gone' }, currentFindings(findings, checks, 'manager'))).toBe('unknown')
    expect(sourceCheck({ finding_key: 'customer-sap-ordered', record_id: 'gone' }, currentFindings(findings, checks, 'administrator'))).toBe('cleared')
  })

  it('offers an item only to people who open and change the register', () => {
    expect(mayOwnItem({ role: 'operations', is_active: true }, 'customers')).toBe(true)
    expect(mayOwnItem({ role: 'operations', is_active: false }, 'customers')).toBe(false)
    expect(mayOwnItem({ role: 'auditor', is_active: true }, 'customers')).toBe(false)
    expect(mayOwnItem({ role: 'sales', is_active: true }, 'marketing')).toBe(false)
    expect(mayOwnItem({ role: 'sales', is_marketing: true, is_active: true }, 'marketing')).toBe(true)
    expect(mayOwnItem({ role: 'sales', is_marketing: true, is_active: true }, 'customers')).toBe(false)
  })
})
