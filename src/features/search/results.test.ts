import { describe, expect, it } from 'vitest'
import type { Profile } from '../../types/auth'
import { groupHits, hitHref, hitNumber, SEARCH_LABELS, SEARCH_LIMIT, type SearchHit, type SearchKind } from './results'

const person = (role: Profile['role'], marketing = false) => ({ id: '1', full_name: 'User', role, is_active: true, is_sales_supervisor: false, is_marketing: marketing }) as Profile
const hit = (kind: SearchKind, changes: Partial<SearchHit> = {}): SearchHit => ({ kind, id: 'a', title: 'T', detail: null, status: null, number: 12, subkind: null, exact: false, ...changes })
const all = (Object.keys(SEARCH_LABELS) as SearchKind[]).map((kind) => hit(kind))

describe('global search results', () => {
  it('writes record numbers the way the record pages do', () => {
    expect(hitNumber(hit('order'))).toBe('ORD-00012')
    expect(hitNumber(hit('bid', { subkind: 'rfp' }))).toBe('RFP-00012')
    expect(hitNumber(hit('customer', { number: null }))).toBeNull()
  })

  it('opens a participant on the roster of the session', () => {
    expect(hitHref(hit('participant'))).toBe('/training/sessions/a?tab=participants')
  })

  it('leaves out kinds whose page refuses the role', () => {
    const kinds = (who: Profile) => groupHits(who, all).map((group) => group.kind)
    expect(kinds(person('operations'))).not.toContain('quotation')
    expect(kinds(person('operations'))).not.toContain('bid')
    expect(kinds(person('operations'))).not.toContain('campaign')
    expect(kinds(person('operations', true))).toContain('campaign')
    expect(kinds(person('sales'))).not.toContain('campaign')
    expect(kinds(person('auditor'))).not.toContain('quotation')
    expect(kinds(person('manager'))).toContain('quotation')
  })

  it('puts a kind with an exact match first and says when a kind is cut', () => {
    const groups = groupHits(person('administrator'), [...Array.from({ length: SEARCH_LIMIT }, (_, id) => hit('customer', { id: String(id) })), hit('order', { exact: true })])
    expect(groups.map((group) => [group.kind, group.more])).toEqual([['order', false], ['customer', true]])
  })
})
