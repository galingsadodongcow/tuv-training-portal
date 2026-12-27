import { describe, expect, it } from 'vitest'
import { changeCounts, todayItems, type MarketingChange, type TodayRequest } from './today'
import type { MarketingRow } from './workspace'

const today = '2027-03-01'
function row(number: number, changes: Partial<MarketingRow> & { urgency?: string }): MarketingRow {
  const { urgency = 'minimum_achieved', ...rest } = changes
  return { session: { id: `s${number}`, session_number: number }, dateKey: '2027-03-10', days: 9, title: `Course ${number}`, sellable: true, gaps: [], missing: [], changeRequest: null, promotion: { urgency, why: { urgency: 'seats' } }, ...rest } as unknown as MarketingRow
}
const request = (id: string, needed_by: string, extra: Partial<TodayRequest> = {}): TodayRequest => ({ id, request_number: 7, title: 'Post', needed_by, session_id: null, assigned_to: null, ...extra })
const list = (rows: MarketingRow[], requests: TodayRequest[] = [], checks: Parameters<typeof todayItems>[0]['checks'] = new Map()) => todayItems({ rows, requests, checks, today, ops: true })

describe('todayItems', () => {
  it('puts sessions to take off first, then wrong dates, overdue requests and go reviews', () => {
    const items = list([row(1, { urgency: 'go_no_go_review' }), row(2, { gaps: ['dates'] }), row(3, { gaps: ['remove'], sellable: false })], [request('late', '2027-02-27'), request('now', today)])
    expect(items.map((item) => item.rank)).toEqual([1, 2, 3, 4, 5])
    expect(items[2].when).toBe('2 days overdue')
  })
  it('shows a session change once, not again as its request', () => {
    const change = request('r1', today, { session_id: 's2' })
    const items = list([row(2, { gaps: ['dates'], changeRequest: { ...change, details: 'Dates: old. Now new.' } as unknown as MarketingRow['changeRequest'] })], [change])
    expect(items).toHaveLength(1)
    expect(items[0].why).toBe('Dates: old. Now new.')
  })
  it('leaves out a missing listing and a request that are further away', () => {
    expect(list([row(1, { gaps: ['listing'], days: 31 })], [request('later', '2027-03-09')])).toEqual([])
    expect(list([row(1, { gaps: ['listing'], days: 30 })], [request('week', '2027-03-08')]).map((item) => item.rank)).toEqual([7, 10])
  })
  it('adds late checks, and leaves out a listing that is up to date', () => {
    const checks = new Map([['s1', { state: 'verification_overdue' as const, why: 'late' }], ['s2', { state: 'manually_verified' as const, why: 'ok' }]])
    expect(list([row(1, {}), row(2, {})], [], checks).map((item) => item.todo)).toEqual(['Check the listing again'])
  })
})

it('counts changes by kind, the most disruptive first', () => {
  const change = (kind: string) => ({ change: kind }) as MarketingChange
  expect(changeCounts([change('published'), change('cancelled'), change('published')])).toEqual([{ key: 'cancelled', count: 1 }, { key: 'published', count: 2 }])
})
