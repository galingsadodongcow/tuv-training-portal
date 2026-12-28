import { describe, expect, it } from 'vitest'
import { columnChoices, firstDirection, listHref, orderValue, pageRows, readListState, sortByKind, sortRows, splitOrder } from './listState'

describe('list state', () => {
  const keys = ['name', 'session', 'status'] as const

  it('reads sort, direction and page, and falls back on unknown values', () => {
    expect(readListState({}, keys, { sort: 'name', dir: 'asc' })).toEqual({ sort: 'name', dir: 'asc', page: 1 })
    expect(readListState({ sort: 'status', dir: 'desc', page: '3' }, keys, { sort: 'name', dir: 'asc' })).toEqual({ sort: 'status', dir: 'desc', page: 3 })
    expect(readListState({ sort: 'drop table', dir: 'up', page: '-2' }, keys, { sort: 'name', dir: 'desc' })).toEqual({ sort: 'name', dir: 'desc', page: 1 })
  })

  it('sorts text with numbers in natural order and keeps empty values last', () => {
    const rows = [{ n: 'P-10' }, { n: null }, { n: 'P-2' }, { n: 'p-1' }]
    expect(sortRows(rows, (row) => row.n, 'asc').map((row) => row.n)).toEqual(['p-1', 'P-2', 'P-10', null])
    expect(sortRows(rows, (row) => row.n, 'desc').map((row) => row.n)).toEqual(['P-10', 'P-2', 'p-1', null])
  })

  it('sorts numbers as numbers and keeps equal rows in their order', () => {
    const rows = [{ id: 'a', v: 5 }, { id: 'b', v: 40 }, { id: 'c', v: 5 }]
    expect(sortRows(rows, (row) => row.v, 'asc').map((row) => row.id)).toEqual(['a', 'c', 'b'])
    expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'c'])
  })

  it('cuts pages and shows the last page when the number is past the end', () => {
    const rows = Array.from({ length: 120 }, (_, index) => index)
    expect(pageRows(rows, 1)).toMatchObject({ page: 1, pages: 3, total: 120, from: 1, to: 50 })
    expect(pageRows(rows, 3)).toMatchObject({ page: 3, from: 101, to: 120 })
    expect(pageRows(rows, 9).page).toBe(3)
    expect(pageRows([], 1)).toMatchObject({ page: 1, pages: 1, total: 0, from: 0, to: 0 })
  })

  it('builds addresses that keep filters and drop empty values and old results', () => {
    expect(listHref('/participants', { q: 'cruz', status: '', message: 'Saved' }, { sort: 'name', dir: 'desc', page: '1' })).toBe('/participants?q=cruz&sort=name&dir=desc')
    expect(listHref('/participants', {}, {})).toBe('/participants')
  })

  it('reads the order the "Sort by" list sends without scripts, and names it the same way', () => {
    expect(splitOrder('session.desc')).toEqual({ sort: 'session', dir: 'desc' })
    expect(splitOrder('session')).toEqual({ sort: 'session', dir: null })
    expect(readListState({ sort: 'session.desc' }, keys, { sort: 'name', dir: 'asc' })).toEqual({ sort: 'session', dir: 'desc', page: 1 })
    expect(readListState({ sort: 'drop.desc' }, keys, { sort: 'name', dir: 'asc' }).sort).toBe('name')
    expect(orderValue({ sort: 'session', dir: 'desc' })).toBe('session.desc')
  })

  it('starts dates with the newest, due dates with the soonest and priorities with the highest', () => {
    expect((['text', 'number', 'date', 'due', 'rank'] as const).map(firstDirection)).toEqual(['asc', 'desc', 'desc', 'asc', 'desc'])
    expect(columnChoices('asked', 'Asked', 'date')).toEqual([['asked.desc', 'Asked, newest first'], ['asked.asc', 'Asked, oldest first']])
    expect(columnChoices('priority', 'Priority', 'rank')[0]).toEqual(['priority.desc', 'Priority, highest first'])
    const rows = [{ rank: 2 }, { rank: 0 }, { rank: null }, { rank: 1 }]
    expect(sortByKind(rows, (row) => row.rank, 'rank', 'desc').map((row) => row.rank)).toEqual([0, 1, 2, null])
    expect(sortByKind(rows, (row) => row.rank, 'rank', 'asc').map((row) => row.rank)).toEqual([2, 1, 0, null])
    expect(sortByKind([{ day: '2027-01-02' }, { day: '2027-02-01' }], (row) => row.day, 'date', 'desc')[0].day).toBe('2027-02-01')
  })
})
