// Trainer qualification matrix: which trainer may teach which course, where one trainer or none stands behind a course,
// and which qualifications end soon. Read only. The matrix grants nothing.

export interface MatrixCourse { id: string; code: string; title: string; is_active: boolean }
export interface MatrixTrainer { id: string; name: string; is_active: boolean }
export interface MatrixQualification { id: string; trainer_id: string; course_id: string; qualified_until: string | null; is_active: boolean }
export interface MatrixSession { id: string; course_id: string; trainer_id: string | null; status: string; starts_on: string }

export type QualificationState = 'valid' | 'expiring' | 'expired' | 'off' | 'trainer_off'
export const QUALIFICATION_STATE_LABELS: Record<QualificationState, string> = { valid: 'Valid', expiring: 'Ends soon', expired: 'Ended', off: 'Switched off', trainer_off: 'Trainer switched off' }

export type Coverage = 'none' | 'single' | 'covered'
export const COVERAGE_LABELS: Record<Coverage, string> = { none: 'No qualified trainer', single: 'One trainer, no backup', covered: 'Two or more trainers' }

export const EXPIRY_WINDOWS = [30, 60, 90] as const

const addDays = (dateKey: string, days: number) => new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
export const daysUntil = (today: string, dateKey: string) => Math.round((Date.parse(`${dateKey}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

export function qualificationState(item: MatrixQualification, trainerActive: boolean, today: string, window: number): QualificationState {
  if (!item.is_active) return 'off'
  if (!trainerActive) return 'trainer_off'
  if (item.qualified_until && item.qualified_until < today) return 'expired'
  if (item.qualified_until && item.qualified_until <= addDays(today, window)) return 'expiring'
  return 'valid'
}

export interface MatrixCell { qualification: MatrixQualification; trainer: MatrixTrainer; course: MatrixCourse; state: QualificationState; days: number | null }

export interface CourseLine {
  course: MatrixCourse
  coverage: Coverage
  /** Trainers who may teach today: valid or ending soon. */
  qualified: MatrixCell[]
  /** Ended, switched off, or held by a trainer who is switched off. */
  lapsed: MatrixCell[]
  nextEnd: string | null
  upcoming: number
  upcomingWithoutTrainer: number
}

export interface TrainerLine { trainer: MatrixTrainer; qualified: MatrixCell[]; lapsed: MatrixCell[]; nextEnd: string | null; upcoming: number }

export interface Matrix { cells: MatrixCell[]; courses: CourseLine[]; trainers: TrainerLine[] }

export function buildMatrix(courses: MatrixCourse[], trainers: MatrixTrainer[], qualifications: MatrixQualification[], sessions: MatrixSession[], today: string, window = 90): Matrix {
  const courseById = new Map(courses.map((item) => [item.id, item]))
  const trainerById = new Map(trainers.map((item) => [item.id, item]))
  const cells: MatrixCell[] = []
  for (const qualification of qualifications) {
    const trainer = trainerById.get(qualification.trainer_id)
    const course = courseById.get(qualification.course_id)
    if (!trainer || !course) continue
    cells.push({ qualification, trainer, course, state: qualificationState(qualification, trainer.is_active, today, window), days: qualification.qualified_until ? daysUntil(today, qualification.qualified_until) : null })
  }
  const teaches = (cell: MatrixCell) => cell.state === 'valid' || cell.state === 'expiring'
  const soonest = (list: MatrixCell[]) => list.map((cell) => cell.qualification.qualified_until).filter((value): value is string => Boolean(value)).sort()[0] ?? null
  const open = sessions.filter((item) => item.starts_on >= today && item.status !== 'cancelled' && item.status !== 'completed')
  const byName = (a: MatrixCell, b: MatrixCell) => a.trainer.name.localeCompare(b.trainer.name) || a.course.code.localeCompare(b.course.code)

  const courseLines = courses.filter((item) => item.is_active).map((course): CourseLine => {
    const own = cells.filter((cell) => cell.course.id === course.id).sort(byName)
    const qualified = own.filter(teaches)
    const planned = open.filter((item) => item.course_id === course.id)
    return {
      course, qualified, lapsed: own.filter((cell) => !teaches(cell)), nextEnd: soonest(qualified),
      coverage: qualified.length === 0 ? 'none' : qualified.length === 1 ? 'single' : 'covered',
      upcoming: planned.length, upcomingWithoutTrainer: planned.filter((item) => !item.trainer_id).length,
    }
  })
  const trainerLines = trainers.map((trainer): TrainerLine => {
    const own = cells.filter((cell) => cell.trainer.id === trainer.id).sort((a, b) => a.course.code.localeCompare(b.course.code))
    const qualified = own.filter(teaches)
    return { trainer, qualified, lapsed: own.filter((cell) => !teaches(cell)), nextEnd: soonest(qualified), upcoming: open.filter((item) => item.trainer_id === trainer.id).length }
  })
  return { cells, courses: courseLines, trainers: trainerLines.sort((a, b) => Number(b.trainer.is_active) - Number(a.trainer.is_active) || a.trainer.name.localeCompare(b.trainer.name)) }
}

export const COVERAGE_RANK: Record<Coverage, number> = { none: 0, single: 1, covered: 2 }

/** Courses with planned sessions and the thinnest cover first. */
export function sortCourseLines(lines: CourseLine[]): CourseLine[] {
  return [...lines].sort((a, b) => COVERAGE_RANK[a.coverage] - COVERAGE_RANK[b.coverage] || b.upcoming - a.upcoming || a.course.code.localeCompare(b.course.code))
}

/** Qualifications that end within the days given, or have ended, soonest first. Switched-off ones are left out. */
export function expiryList(matrix: Matrix, today: string, days: number, includeEnded: boolean): MatrixCell[] {
  const limit = addDays(today, days)
  return matrix.cells
    .filter((cell) => cell.qualification.is_active && cell.trainer.is_active && cell.qualification.qualified_until && cell.qualification.qualified_until <= limit && (includeEnded || cell.qualification.qualified_until >= today))
    .sort((a, b) => (a.qualification.qualified_until as string).localeCompare(b.qualification.qualified_until as string) || a.trainer.name.localeCompare(b.trainer.name))
}

export function coverageCounts(lines: CourseLine[]): Record<Coverage, number> {
  const counts = { none: 0, single: 0, covered: 0 }
  for (const line of lines) counts[line.coverage] += 1
  return counts
}

export function matchesCourseLine(line: CourseLine, search: string): boolean {
  const words = search.trim().toLowerCase()
  return !words || [line.course.code, line.course.title, ...line.qualified.map((cell) => cell.trainer.name)].some((text) => text.toLowerCase().includes(words))
}

export function matchesTrainerLine(line: TrainerLine, search: string): boolean {
  const words = search.trim().toLowerCase()
  return !words || [line.trainer.name, ...line.qualified.map((cell) => cell.course.code), ...line.qualified.map((cell) => cell.course.title)].some((text) => text.toLowerCase().includes(words))
}
