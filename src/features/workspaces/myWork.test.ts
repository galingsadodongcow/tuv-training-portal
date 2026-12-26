import { describe, expect, it } from 'vitest'
import { filterWork, groupedLine, sortWork, workCounts, workWhen, type WorkItem } from './myWork'

const today = '2027-03-10'
const item = (id: string, due: string | null, extra: Partial<WorkItem> = {}): WorkItem => ({
  id, queue: 'sales', what: id, context: null, why: 'Follow up', owner: 'You', due, action: 'Open', href: '/', waiting: false, ...extra,
})

describe('workWhen', () => {
  it('reads the due date against the business date', () => {
    expect(workWhen({ due: '2027-03-09' }, today)).toBe('overdue')
    expect(workWhen({ due: today }, today)).toBe('today')
    expect(workWhen({ due: '2027-03-11' }, today)).toBe('upcoming')
    expect(workWhen({ due: null }, today)).toBe('undated')
  })
  it('holds across year end and a leap day', () => {
    expect(workWhen({ due: '2027-12-31' }, '2028-01-01')).toBe('overdue')
    expect(workWhen({ due: '2028-02-29' }, '2028-02-28')).toBe('upcoming')
  })
})

describe('sortWork', () => {
  it('puts overdue first, then today, then upcoming by date, then undated in their own order', () => {
    const sorted = sortWork([item('none-1', null), item('later', '2027-04-01'), item('today', today), item('old', '2027-01-05'), item('none-2', null), item('soon', '2027-03-12'), item('older', '2026-12-30')], today)
    expect(sorted.map((entry) => entry.id)).toEqual(['older', 'old', 'today', 'soon', 'later', 'none-1', 'none-2'])
  })
})

describe('filterWork and workCounts', () => {
  const items = [
    item('ORD-00001', '2027-03-01', { context: 'Harbor Foods' }),
    item('RFQ-7', '2027-03-20', { queue: 'bids', why: 'Prepare the response' }),
    item('6 sessions', null, { queue: 'marketing', why: 'Publish the Docebo session' }),
  ]
  it('filters by queue, by due state and by text', () => {
    expect(filterWork(items, { queue: 'bids' }, today).map((entry) => entry.id)).toEqual(['RFQ-7'])
    expect(filterWork(items, { when: 'overdue' }, today).map((entry) => entry.id)).toEqual(['ORD-00001'])
    expect(filterWork(items, { search: 'harbor' }, today).map((entry) => entry.id)).toEqual(['ORD-00001'])
    expect(filterWork(items, { search: 'marketing' }, today).map((entry) => entry.id)).toEqual(['6 sessions'])
    expect(filterWork(items, { queue: 'bids', when: 'overdue' }, today)).toEqual([])
    expect(filterWork(items, {}, today)).toHaveLength(3)
  })
  it('counts every item once per view', () => {
    expect(workCounts(items, today)).toEqual({ when: { overdue: 1, today: 0, upcoming: 1, undated: 1 }, queue: { sales: 1, bids: 1, marketing: 1 } })
  })
})

describe('groupedLine', () => {
  it('speaks of one record or many', () => {
    expect(groupedLine(1, 'session', 'sessions')).toBe('1 session')
    expect(groupedLine(562, 'session', 'sessions')).toBe('562 sessions')
  })
})
