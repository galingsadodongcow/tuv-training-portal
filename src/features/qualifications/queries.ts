import { currentManilaDate, manilaDateKey } from '@/features/delivery/calendar'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import { buildMatrix, type Matrix, type MatrixCourse, type MatrixQualification, type MatrixTrainer } from './matrix'

/** The matrix as the signed-in role reads it. A failed read is an error, never an empty matrix. */
export async function getQualificationMatrix(window: number): Promise<{ matrix: Matrix; today: string }> {
  const supabase = await createClient()
  const today = currentManilaDate()
  const [courses, trainers, qualifications, sessions] = await Promise.all([
    fetchAll<MatrixCourse>((from, to) => supabase.from('courses').select('id, code, title, is_active').order('code').order('id').range(from, to)),
    fetchAll<MatrixTrainer>((from, to) => supabase.from('trainers').select('id, name, is_active').order('name').order('id').range(from, to)),
    fetchAll<MatrixQualification>((from, to) => supabase.from('trainer_courses').select('id, trainer_id, course_id, qualified_until, is_active').order('id').range(from, to)),
    fetchAll<{ id: string; course_id: string; trainer_id: string | null; status: string; starts_at: string }>((from, to) => supabase.from('sessions').select('id, course_id, trainer_id, status, starts_at').gte('starts_at', `${today}T00:00:00+08:00`).order('starts_at').order('id').range(from, to)),
  ])
  if (courses.error || trainers.error || qualifications.error || sessions.error) throw new Error('The qualification records could not be loaded.')
  return { today, matrix: buildMatrix(courses.data, trainers.data, qualifications.data, sessions.data.map((item) => ({ ...item, starts_on: manilaDateKey(item.starts_at) })), today, window) }
}
