import { toCsv } from '@/features/exports/csv'
import { COVERAGE_LABELS, EXPIRY_WINDOWS, QUALIFICATION_STATE_LABELS, sortCourseLines, type CourseLine, type MatrixCell } from '@/features/qualifications/matrix'
import { getQualificationMatrix } from '@/features/qualifications/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewDelivery } from '@/lib/permissions'

/** The matrix as a file: one line per qualification, and one line per active course without any. Read only. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewDelivery(profile.role) || profile.role === 'sales') return new Response('Not permitted.', { status: 403 })
  const raw = Number(new URL(request.url).searchParams.get('within'))
  const within = EXPIRY_WINDOWS.includes(raw as (typeof EXPIRY_WINDOWS)[number]) ? raw : 90
  const { matrix, today } = await getQualificationMatrix(within)
  const lines = sortCourseLines(matrix.courses).flatMap((line): { line: CourseLine; cell: MatrixCell | null }[] => {
    const cells = [...line.qualified, ...line.lapsed]
    return cells.length ? cells.map((cell) => ({ line, cell })) : [{ line, cell: null }]
  })
  const csv = toCsv(lines, [
    { header: 'Course code', value: (row) => row.line.course.code },
    { header: 'Course', value: (row) => row.line.course.title },
    { header: 'Cover', value: (row) => COVERAGE_LABELS[row.line.coverage] },
    { header: 'Trainer', value: (row) => row.cell?.trainer.name ?? '' },
    { header: 'Qualified until', value: (row) => row.cell?.qualification.qualified_until ?? '' },
    { header: 'State', value: (row) => (row.cell ? QUALIFICATION_STATE_LABELS[row.cell.state] : 'No qualification recorded') },
    { header: 'Days to end', value: (row) => row.cell?.days ?? '' },
    { header: 'Upcoming sessions of the course', value: (row) => row.line.upcoming },
    { header: 'Upcoming sessions without a trainer', value: (row) => row.line.upcomingWithoutTrainer },
  ])
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="trainer-qualification-matrix-${today}.csv"`, 'Cache-Control': 'private, no-store' } })
}
