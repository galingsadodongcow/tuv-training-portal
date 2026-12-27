import { describe, expect, it } from 'vitest'
import { buildMatrix, coverageCounts, expiryList, matchesCourseLine, qualificationState, sortCourseLines } from './matrix'

const TODAY = '2027-01-04'
const courses = [{ id: 'c1', code: 'A-1', title: 'Alpha', is_active: true }, { id: 'c2', code: 'B-1', title: 'Beta', is_active: true }, { id: 'c3', code: 'C-1', title: 'Gamma', is_active: true }, { id: 'c4', code: 'D-1', title: 'Old', is_active: false }]
const trainers = [{ id: 't1', name: 'Ana', is_active: true }, { id: 't2', name: 'Ben', is_active: true }, { id: 't3', name: 'Cora', is_active: false }]
const q = (id: string, trainer_id: string, course_id: string, qualified_until: string | null, is_active = true) => ({ id, trainer_id, course_id, qualified_until, is_active })
const qualifications = [q('q1', 't1', 'c1', null), q('q2', 't2', 'c1', '2027-02-01'), q('q3', 't1', 'c2', '2026-12-31'), q('q4', 't2', 'c2', '2027-06-30'), q('q5', 't3', 'c3', null), q('q6', 't1', 'c3', null, false), q('q7', 't1', 'c4', null)]
const sessions = [
  { id: 's1', course_id: 'c3', trainer_id: null, status: 'open', starts_on: '2027-02-10' }, { id: 's2', course_id: 'c3', trainer_id: 't1', status: 'scheduled', starts_on: '2027-03-10' },
  { id: 's3', course_id: 'c3', trainer_id: null, status: 'cancelled', starts_on: '2027-03-11' }, { id: 's4', course_id: 'c1', trainer_id: 't1', status: 'completed', starts_on: '2026-12-01' },
]
const matrix = buildMatrix(courses, trainers, qualifications, sessions, TODAY, 90)

describe('trainer qualification matrix', () => {
  it('states each qualification by its date, its switch and its trainer', () => {
    expect(qualificationState(qualifications[0], true, TODAY, 90)).toBe('valid')
    expect(qualificationState(qualifications[1], true, TODAY, 90)).toBe('expiring')
    expect(qualificationState(qualifications[1], true, TODAY, 14)).toBe('valid')
    expect(qualificationState(qualifications[2], true, TODAY, 90)).toBe('expired')
    expect(qualificationState(qualifications[5], true, TODAY, 90)).toBe('off')
    expect(qualificationState(qualifications[4], false, TODAY, 90)).toBe('trainer_off')
    // A qualification that ends today is still valid today.
    expect(qualificationState(q('x', 't1', 'c1', TODAY), true, TODAY, 0)).toBe('expiring')
  })

  it('counts only trainers who may teach today toward the cover of a course', () => {
    const line = (code: string) => matrix.courses.find((item) => item.course.code === code)
    expect(line('A-1')).toMatchObject({ coverage: 'covered', nextEnd: '2027-02-01' })
    expect(line('B-1')?.coverage).toBe('single')
    expect(line('B-1')?.lapsed.map((cell) => cell.state)).toEqual(['expired'])
    // One holder is switched off as a trainer, the other qualification is switched off.
    expect(line('C-1')).toMatchObject({ coverage: 'none', upcoming: 2, upcomingWithoutTrainer: 1 })
    expect(line('D-1')).toBeUndefined()
    expect(coverageCounts(matrix.courses)).toEqual({ none: 1, single: 1, covered: 1 })
    expect(sortCourseLines(matrix.courses).map((item) => item.course.code)).toEqual(['C-1', 'B-1', 'A-1'])
  })

  it('lists each trainer with valid and lapsed courses', () => {
    const ana = matrix.trainers.find((item) => item.trainer.name === 'Ana')
    expect(ana?.qualified.map((cell) => cell.course.code)).toEqual(['A-1', 'D-1'])
    expect(ana?.lapsed.map((cell) => `${cell.course.code}:${cell.state}`)).toEqual(['B-1:expired', 'C-1:off'])
    expect(ana?.upcoming).toBe(1)
    expect(matrix.trainers.at(-1)?.trainer.name).toBe('Cora')
  })

  it('lists what ends within 30, 60 and 90 days', () => {
    expect(expiryList(matrix, TODAY, 30, false).map((cell) => cell.qualification.id)).toEqual(['q2'])
    expect(expiryList(matrix, TODAY, 30, true).map((cell) => cell.qualification.id)).toEqual(['q3', 'q2'])
    expect(expiryList(matrix, TODAY, 14, false)).toEqual([])
    expect(expiryList(matrix, TODAY, 365, false).map((cell) => cell.qualification.id)).toEqual(['q2', 'q4'])
    expect(expiryList(matrix, TODAY, 30, false)[0].days).toBe(28)
  })

  it('searches by course and by trainer name', () => {
    expect(matrix.courses.filter((line) => matchesCourseLine(line, 'ben')).map((line) => line.course.code)).toEqual(['A-1', 'B-1'])
    expect(matrix.courses.filter((line) => matchesCourseLine(line, 'gamma'))).toHaveLength(1)
  })
})
