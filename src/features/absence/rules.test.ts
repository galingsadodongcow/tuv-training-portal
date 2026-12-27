import { describe, expect, it } from 'vitest'
import type { Profile } from '../../types/auth'
import { coverState, holdsScope, mayEnd, plannableOwners, plannableScopes, sortCovers, type Delegation } from './rules'

const person = (id: string, role: Profile['role'], changes: Partial<Profile> = {}) => ({ id, full_name: id, role, is_active: true, is_sales_supervisor: false, is_marketing: false, ...changes }) as Profile
const admin = person('admin', 'administrator')
const repA = person('repA', 'sales')
const repB = person('repB', 'sales')
const lead = person('lead', 'sales', { is_sales_supervisor: true })
const boss = person('boss', 'manager')
const audit = person('audit', 'auditor')
const people = [admin, repA, repB, lead, boss, audit]
const cover = (changes: Partial<Delegation> = {}): Delegation => ({ id: 'd', owner_id: 'repA', delegate_id: 'repB', scope: 'sales', starts_on: '2026-12-27', ends_on: '2026-12-29', reason: 'leave', created_by: 'repA', ended_at: null, ...changes })

describe('absence and cover', () => {
  it('runs from the first day to the last day, both included', () => {
    expect(coverState(cover(), '2026-12-26')).toBe('planned')
    expect(coverState(cover(), '2026-12-27')).toBe('running')
    expect(coverState(cover(), '2026-12-29')).toBe('running')
    expect(coverState(cover(), '2026-12-30')).toBe('ended')
    expect(coverState(cover({ ended_at: '2026-12-27T01:00:00Z' }), '2026-12-27')).toBe('ended')
  })

  it('offers approvals between managers only', () => {
    expect(people.filter((item) => holdsScope(item, 'approvals'))).toEqual([boss])
    // One manager has nobody to cover the approvals.
    expect(plannableScopes(boss, people)).toEqual([])
    expect(plannableScopes(boss, [...people, person('boss2', 'manager')])).toEqual(['approvals'])
  })

  it('lets a person plan the own absence, the supervisor plan Sales, and an administrator plan all', () => {
    expect(plannableOwners(repA, people, 'sales')).toEqual([repA])
    expect(plannableOwners(lead, people, 'sales')).toEqual([repA, repB, lead])
    expect(plannableOwners(admin, people, 'sales')).toEqual([repA, repB, lead])
    expect(plannableScopes(audit, people)).toEqual([])
  })

  it('lets the people in a cover end it', () => {
    expect(mayEnd(repB, cover())).toBe(true)
    expect(mayEnd(lead, cover())).toBe(true)
    expect(mayEnd(boss, cover())).toBe(false)
    expect(mayEnd(audit, cover())).toBe(false)
  })

  it('lists running covers first', () => {
    const items = [cover({ id: 'old', ends_on: '2026-12-01', starts_on: '2026-11-30' }), cover({ id: 'next', starts_on: '2027-01-02', ends_on: '2027-01-03' }), cover({ id: 'now' })]
    expect(sortCovers(items, '2026-12-27').map((item) => item.id)).toEqual(['now', 'next', 'old'])
  })
})
