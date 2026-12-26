import { describe, expect, it } from 'vitest'
import { monthCalendarDays } from './calendar'
import { consecutiveRuns, layoutMonth } from './monthLayout'

const june = monthCalendarDays('2027-06-15') // grid starts Monday 31 May 2027

describe('consecutiveRuns', () => {
  it('joins days that follow one another and splits at a gap', () => {
    expect(consecutiveRuns(['2027-06-16', '2027-06-14', '2027-06-15', '2027-06-21'])).toEqual([
      ['2027-06-14', '2027-06-15', '2027-06-16'],
      ['2027-06-21'],
    ])
  })

  it('counts a repeated day once', () => {
    expect(consecutiveRuns(['2027-06-14', '2027-06-14'])).toEqual([['2027-06-14']])
  })
})

describe('layoutMonth', () => {
  it('draws a five-day training as one bar from Monday to Friday', () => {
    const weeks = layoutMonth(june, [{ sessionId: 'a', days: ['2027-06-14', '2027-06-15', '2027-06-16', '2027-06-17', '2027-06-18'] }], 4)
    const bars = weeks.flatMap((week) => week.bars)
    expect(bars).toEqual([{ sessionId: 'a', column: 1, span: 5, lane: 1, firstDayNumber: 1, totalDays: 5, continuesBefore: false, continuesAfter: false }])
  })

  it('splits a training that crosses a week edge and marks both pieces', () => {
    const weeks = layoutMonth(june, [{ sessionId: 'a', days: ['2027-06-12', '2027-06-13', '2027-06-14'] }], 4)
    const bars = weeks.flatMap((week) => week.bars)
    expect(bars).toEqual([
      { sessionId: 'a', column: 6, span: 2, lane: 1, firstDayNumber: 1, totalDays: 3, continuesBefore: false, continuesAfter: true },
      { sessionId: 'a', column: 1, span: 1, lane: 1, firstDayNumber: 3, totalDays: 3, continuesBefore: true, continuesAfter: false },
    ])
  })

  it('keeps days with a gap between them as separate bars of the same session', () => {
    const weeks = layoutMonth(june, [{ sessionId: 'a', days: ['2027-06-14', '2027-06-16'] }], 4)
    expect(weeks[2].bars.map((bar) => [bar.column, bar.span, bar.firstDayNumber])).toEqual([[1, 1, 1], [3, 1, 2]])
  })

  it('puts overlapping trainings in separate lanes and reuses a lane once it is free', () => {
    const weeks = layoutMonth(june, [
      { sessionId: 'long', days: ['2027-06-14', '2027-06-15', '2027-06-16'] },
      { sessionId: 'mid', days: ['2027-06-15', '2027-06-16'] },
      { sessionId: 'late', days: ['2027-06-17'] },
    ], 4)
    const lanes = Object.fromEntries(weeks[2].bars.map((bar) => [bar.sessionId, bar.lane]))
    expect(lanes).toEqual({ long: 1, mid: 2, late: 1 })
    expect(weeks[2].lanes).toBe(2)
  })

  it('counts sessions that do not fit in the visible lanes for each day', () => {
    const sameDay = ['a', 'b', 'c'].map((sessionId) => ({ sessionId, days: ['2027-06-14', '2027-06-15'] }))
    const weeks = layoutMonth(june, sameDay, 2)
    expect(weeks[2].bars).toHaveLength(2)
    expect(weeks[2].hidden).toEqual([1, 1, 0, 0, 0, 0, 0])
  })

  it('leaves out sessions outside the grid', () => {
    const weeks = layoutMonth(june, [{ sessionId: 'a', days: ['2027-09-01'] }], 4)
    expect(weeks.flatMap((week) => week.bars)).toEqual([])
    expect(weeks).toHaveLength(6)
  })
})
