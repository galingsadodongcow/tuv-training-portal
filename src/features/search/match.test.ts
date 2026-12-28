import { describe, expect, it } from 'vitest'
import type { Profile } from '../../types/auth'
import { jumpPages, jumpRecords } from './jump'
import { matchPages } from './match'
import type { SearchHit } from './results'

const person = (role: Profile['role'], changes: Partial<Profile> = {}) => ({ id: '1', full_name: 'User', role, is_active: true, is_sales_supervisor: false, is_marketing: false, ...changes }) as Profile
const labels = (who: Profile, typed: string) => matchPages(jumpPages(who), typed).map((item) => item.label)
const hrefs = (who: Profile) => jumpPages(who).map((item) => item.href)

describe('pages under the search field', () => {
  it('finds a page by the start of its words, by other words for it, and by its area', () => {
    expect(labels(person('sales'), 'quot').slice(0, 2)).toEqual(['Quotes and orders', 'Quotations'])
    expect(labels(person('sales'), 'offers')).toEqual(['Quotations'])
    expect(labels(person('sales'), 'new inq')).toEqual(['New inquiry'])
    expect(labels(person('administrator'), 'trainers setup')).toEqual(['Trainers', 'Qualifications', 'Time off'])
  })

  it('finds nothing for no words, and for a part inside a word', () => {
    expect(labels(person('sales'), '  ')).toEqual([])
    expect(labels(person('sales'), 'uotation')).toEqual([])
  })

  it('offers no task and no page that the role cannot open', () => {
    const operations = hrefs(person('operations'))
    expect(operations).toContain('/order-queue')
    expect(operations).not.toContain('/sales?new=1')
    expect(operations.some((href) => href.startsWith('/sales') || href.startsWith('/approvals') || href.startsWith('/rfq'))).toBe(false)
    expect(hrefs(person('sales')).some((href) => href.startsWith('/administration') || href.startsWith('/training/assign') || href.startsWith('/approvals'))).toBe(false)
    expect(hrefs(person('auditor')).some((href) => /new=1|import|assign/.test(href))).toBe(false)
    expect(hrefs(person('operations')).some((href) => href.includes('tab=users'))).toBe(false)
    expect(hrefs(person('administrator')).some((href) => href.includes('tab=users'))).toBe(true)
  })

  it('names each page once', () => {
    for (const role of ['administrator', 'manager', 'operations', 'sales', 'auditor'] as const) {
      const pages = jumpPages(person(role, { is_marketing: role === 'administrator' }))
      const names = pages.map((item) => `${item.label} | ${item.detail}`)
      expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
    }
  })
})

describe('records under the search field', () => {
  const hit = (kind: SearchHit['kind'], id: string, exact = false): SearchHit => ({ kind, id, title: `T${id}`, detail: null, status: 'pending_operations', number: 12, subkind: null, exact })

  it('puts an exact number first, then one of each kind in turn', () => {
    const lines = jumpRecords(person('administrator'), [hit('customer', 'a'), hit('customer', 'b'), hit('lead', 'c'), hit('order', 'd', true)])
    expect(lines.map((line) => line.label.split('T').pop())).toEqual(['d', 'a', 'c', 'b'])
    expect(lines[0]).toEqual({ label: 'ORD-00012 · Td', detail: 'Order, pending operations', href: '/sales/orders/d' })
  })

  it('keeps out what the role cannot open, and stops at six', () => {
    expect(jumpRecords(person('operations'), [hit('quotation', 'a')])).toEqual([])
    expect(jumpRecords(person('administrator'), Array.from({ length: 9 }, (_, index) => hit('customer', String(index))))).toHaveLength(6)
  })
})
