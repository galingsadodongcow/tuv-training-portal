import { addCalendarDays } from './calendar'

/** One session with the calendar days it runs on, as YYYY-MM-DD keys. */
export interface SessionDays {
  sessionId: string
  days: string[]
}

/** One bar in one week row. A session that crosses a weekend gap or a week edge gets one bar per piece. */
export interface WeekBar {
  sessionId: string
  /** 1 to 7, Monday first. */
  column: number
  span: number
  lane: number
  /** Which day of the session this bar starts on, counted from 1. */
  firstDayNumber: number
  totalDays: number
  continuesBefore: boolean
  continuesAfter: boolean
}

export interface WeekLayout {
  days: string[]
  bars: WeekBar[]
  /** Sessions with no room in the visible lanes, counted per column 1 to 7. */
  hidden: number[]
  lanes: number
}

/** Groups sorted day keys into runs of days that follow one another. */
export function consecutiveRuns(days: string[]): string[][] {
  const sorted = Array.from(new Set(days)).sort()
  const runs: string[][] = []
  for (const day of sorted) {
    const current = runs[runs.length - 1]
    if (current && addCalendarDays(current[current.length - 1], 1) === day) current.push(day)
    else runs.push([day])
  }
  return runs
}

/**
 * Lays sessions out as bars over a month grid of whole weeks.
 * A training of two or more days in a row is one bar across those days.
 */
export function layoutMonth(gridDays: string[], sessions: SessionDays[], maxLanes: number): WeekLayout[] {
  const weeks: WeekLayout[] = []
  for (let start = 0; start < gridDays.length; start += 7) {
    const days = gridDays.slice(start, start + 7)
    const columnOf = new Map(days.map((day, index) => [day, index + 1]))
    const candidates: Omit<WeekBar, 'lane'>[] = []

    for (const session of sessions) {
      const all = Array.from(new Set(session.days)).sort()
      for (const run of consecutiveRuns(all)) {
        const inWeek = run.filter((day) => columnOf.has(day))
        if (!inWeek.length) continue
        candidates.push({
          sessionId: session.sessionId,
          column: columnOf.get(inWeek[0])!,
          span: inWeek.length,
          firstDayNumber: all.indexOf(inWeek[0]) + 1,
          totalDays: all.length,
          continuesBefore: run[0] !== inWeek[0],
          continuesAfter: run[run.length - 1] !== inWeek[inWeek.length - 1],
        })
      }
    }

    // Longer bars first, so they sit in the top lanes and short ones fill the gaps.
    candidates.sort((a, b) => a.column - b.column || b.span - a.span || a.sessionId.localeCompare(b.sessionId))

    const laneEnds: number[] = []
    const bars: WeekBar[] = []
    const hidden = [0, 0, 0, 0, 0, 0, 0]
    for (const candidate of candidates) {
      let lane = laneEnds.findIndex((end) => end < candidate.column)
      if (lane === -1) lane = laneEnds.length
      if (lane >= maxLanes) {
        for (let column = candidate.column; column < candidate.column + candidate.span; column += 1) hidden[column - 1] += 1
        continue
      }
      laneEnds[lane] = candidate.column + candidate.span - 1
      bars.push({ ...candidate, lane: lane + 1 })
    }
    weeks.push({ days, bars, hidden, lanes: laneEnds.length })
  }
  return weeks
}
