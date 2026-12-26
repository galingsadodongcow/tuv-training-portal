import { describe, expect, it } from 'vitest'
import type { Profile } from '@/types/auth'
import { defaultOwnerView, matchesOwner, matchesSearch, matchesStatus, ownerView } from './leadList'
import type { Inquiry } from './types'

const rep = { id: 'rep-1', role: 'sales', is_sales_supervisor: false, is_active: true } as Profile
const operations = { id: 'ops-1', role: 'operations', is_sales_supervisor: false, is_active: true } as Profile
const lead = (changes: Partial<Inquiry>): Inquiry => ({
  id: 'i', inquiry_number: 12, customer_id: 'c', contact_id: null, course_id: null, owner_id: null, channel: 'webshop', status: 'new',
  requirement_summary: 'Internal auditor training for 12 people', participant_estimate: 12, next_action: 'Call Maria', follow_up_on: null, created_at: '2026-12-01', ...changes,
})

describe('lead list views', () => {
  it('starts a sales member on own leads plus unassigned, and other roles on all', () => {
    expect(defaultOwnerView(rep)).toBe('desk')
    expect(defaultOwnerView(operations)).toBe('all')
    expect(ownerView({ owner: 'all' }, rep)).toBe('all')
    expect(ownerView({}, rep)).toBe('desk')
  })

  it('filters by owner view', () => {
    const mine = lead({ owner_id: 'rep-1', status: 'qualified' })
    const free = lead({})
    const other = lead({ owner_id: 'rep-2', status: 'qualified' })
    expect([mine, free, other].map((item) => matchesOwner(item, 'desk', rep))).toEqual([true, true, false])
    expect([mine, free, other].map((item) => matchesOwner(item, 'mine', rep))).toEqual([true, false, false])
    expect([mine, free, other].map((item) => matchesOwner(item, 'unassigned', rep))).toEqual([false, true, false])
    expect([mine, free, other].map((item) => matchesOwner(item, 'rep-2', rep))).toEqual([false, false, true])
    expect([mine, free, other].every((item) => matchesOwner(item, 'all', rep))).toBe(true)
  })

  it('hides won and lost leads until asked', () => {
    expect(matchesStatus(lead({ status: 'won' }), undefined)).toBe(false)
    expect(matchesStatus(lead({ status: 'lost' }), '')).toBe(false)
    expect(matchesStatus(lead({ status: 'quoted' }), undefined)).toBe(true)
    expect(matchesStatus(lead({ status: 'won' }), 'all')).toBe(true)
    expect(matchesStatus(lead({ status: 'won' }), 'won')).toBe(true)
    expect(matchesStatus(lead({ status: 'new' }), 'won')).toBe(false)
  })

  it('searches number, customer, contact, course and text', () => {
    const names = { customer: 'Harbor Foods', contact: 'Maria Santos', course: 'ISO-9001-IA · Internal Auditor' }
    for (const term of ['inq-00012', 'harbor', 'santos', 'iso-9001', 'auditor training', 'webshop', 'call maria']) {
      expect(matchesSearch(lead({}), term, names)).toBe(true)
    }
    expect(matchesSearch(lead({}), 'bank', names)).toBe(false)
    expect(matchesSearch(lead({}), '', {})).toBe(true)
  })
})
