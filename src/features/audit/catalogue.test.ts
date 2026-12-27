import { describe, expect, it } from 'vitest'
import { actionLabel, describeDetails, entityLabel, filterText, moduleOf, numberSearch, recordPath } from './catalogue'

describe('audit wording', () => {
  it('groups actions by module and words them plainly', () => {
    expect(moduleOf('session.venue_seats_changed')).toBe('training')
    expect(moduleOf('webshop.session_updated')).toBe('marketing')
    expect(moduleOf('profile.access_changed')).toBe('access')
    expect(moduleOf('category.updated')).toBe('setup')
    expect(moduleOf('remediation.validated')).toBe('quality')
    expect(moduleOf('import.applied')).toBe('marketing')
    expect(moduleOf('something.new')).toBeNull()
    expect(actionLabel('session.venue_seats_changed')).toBe('Venue seats changed')
    expect(entityLabel('session_pnl')).toBe('Session PnL')
    expect(entityLabel('new_thing')).toBe('New thing')
  })
})

describe('describeDetails', () => {
  it('pairs from and to', () => {
    expect(describeDetails({ from: null, to: '98029571' })).toEqual({ changes: [{ field: 'Value', before: 'empty', after: '98029571' }], facts: [] })
    expect(describeDetails({ from_status: 'drafting', to_status: 'approved', response_amount: 640000 })).toEqual({
      changes: [{ field: 'Status', before: 'drafting', after: 'approved' }], facts: [{ field: 'Response amount', value: '640000' }],
    })
  })
  it('pairs before with the new value under its own name', () => {
    const { changes, facts } = describeDetails({ room_id: null, capacity: 14, venue_id: 'v2', room_before: null, venue_before: 'v1', minimum_before: 6, capacity_before: 12, minimum_participants: 6 })
    expect(changes).toEqual([
      { field: 'Room', before: 'empty', after: 'empty' },
      { field: 'Venue', before: 'v1', after: 'v2' },
      { field: 'Minimum', before: '6', after: '6' },
      { field: 'Capacity', before: '12', after: '14' },
    ])
    expect(facts).toEqual([])
    expect(describeDetails({ role_after: 'sales', role_before: 'operations', active_after: true, active_before: true }).changes).toEqual([
      { field: 'Role', before: 'operations', after: 'sales' }, { field: 'Active', before: 'yes', after: 'yes' },
    ])
  })
  it('shows the name of a known record in place of its id', () => {
    expect(describeDetails({ trainer_id_before: 't1', trainer_id_after: 't2' }, { t1: 'Ana', t2: 'Ben' }).changes).toEqual([{ field: 'Trainer id', before: 'Ana', after: 'Ben' }])
  })
  it('never invents a side that the entry does not hold', () => {
    expect(describeDetails({ status_before: 'scheduled' })).toEqual({ changes: [], facts: [{ field: 'Status before', value: 'scheduled' }] })
    expect(describeDetails({})).toEqual({ changes: [], facts: [] })
  })
})

describe('record links and search', () => {
  it('opens the page of a record, or the session a participant belongs to', () => {
    expect(recordPath('order', 'o1', {})).toBe('/sales/orders/o1')
    expect(recordPath('participant', 'p1', { session_id: 's1' })).toBe('/training/sessions/s1?tab=participants')
    expect(recordPath('participant', 'p1', {})).toBeNull()
    expect(recordPath('course', 'c1', {})).toBe('/administration?tab=catalogue')
    expect(recordPath('contact', 'k1', { customer_id: 'c9' })).toBe('/customers/c9?tab=contacts')
    expect(recordPath('contact', 'k1', {})).toBeNull()
    expect(recordPath('configuration', 'x', {})).toBeNull()
  })
  it('reads a record number', () => {
    expect(numberSearch('SES-00012')).toEqual({ table: 'sessions', column: 'session_number', value: 12 })
    expect(numberSearch('ord 7')).toEqual({ table: 'orders', column: 'order_number', value: 7 })
    expect(numberSearch('q-3')).toEqual({ table: 'quotations', column: 'quotation_number', value: 3 })
    expect(numberSearch('RFQ-00003')).toEqual({ table: 'bid_requests', column: 'request_number', value: 3 })
    expect(numberSearch('rem 7')).toEqual({ table: 'remediation_items', column: 'item_number', value: 7 })
    expect(numberSearch('SET-2')).toEqual({ table: 'setup_import_batches', column: 'batch_number', value: 2 })
    expect(numberSearch('travel cost')).toBeNull()
  })
  it('keeps filter syntax out of the search text', () => {
    expect(filterText('a,b(c)*%')).toBe('a b c')
  })
})
