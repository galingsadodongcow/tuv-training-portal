import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { TrainingCatalogue } from './types'

export async function getTrainingCatalogue(): Promise<TrainingCatalogue> {
  const supabase = await createClient()
  const [categories, courses, prices, trainers, trainerCourses, venues, rooms, trainerUnavailability] = await Promise.all([
    supabase.from('categories').select('id, name, parent_id, is_active, created_at').order('name'),
    fetchAll((from, to) => supabase.from('courses').select('id, category_id, code, title, duration_minutes, default_capacity, default_min_participants, is_active, created_at').order('title').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('course_prices').select('id, course_id, learning_type, amount, currency, effective_from, is_active, created_at').order('effective_from', { ascending: false }).order('id').range(from, to)),
    supabase.from('trainers').select('id, name, is_active, created_at').order('name'),
    fetchAll((from, to) => supabase.from('trainer_courses').select('id, trainer_id, course_id, qualified_until, is_active, created_at').order('id').range(from, to)),
    supabase.from('venues').select('id, name, venue_type, capacity, address, is_active, created_at').order('name'),
    supabase.from('venue_rooms').select('id, venue_id, name, capacity, equipment, is_active, created_at').order('name'),
    fetchAll((from, to) => supabase.from('trainer_unavailability').select('id, trainer_id, starts_at, ends_at, reason, is_active, created_at').order('starts_at').order('id').range(from, to)),
  ])

  // Read apart: before the setting reaches the database, Setup works as before, without the column.
  const assessment = await fetchAll((from, to) => supabase.from('courses').select('id, assessment_required').order('id').range(from, to))
  const assessmentOf = new Map(((assessment.error ? [] : assessment.data) ?? []).map((row) => [row.id as string, Boolean(row.assessment_required)]))

  const rules = await fetchAll((from, to) => supabase.from('courses').select('id, minimum_attendance_percent, attendance_override_allowed, attendance_rule_note').order('id').range(from, to))
  const ruleOf = new Map(((rules.error ? [] : rules.data) ?? []).map((row) => [row.id as string, {
    minimumPercent: row.minimum_attendance_percent as number | null, overrideAllowed: row.attendance_override_allowed !== false, note: row.attendance_rule_note as string | null,
  }]))

  const failed = [categories, courses, prices, trainers, trainerCourses, venues, rooms, trainerUnavailability].find((result) => result.error)
  if (failed?.error) throw new Error('The training catalogue could not be loaded.')

  return {
    categories: (categories.data ?? []) as TrainingCatalogue['categories'],
    courses: ((courses.data ?? []) as TrainingCatalogue['courses']).map((course) => assessment.error ? course : { ...course, assessment_required: assessmentOf.get(course.id) ?? false, attendance_rule: ruleOf.get(course.id) }),
    prices: (prices.data ?? []) as TrainingCatalogue['prices'],
    trainers: (trainers.data ?? []) as TrainingCatalogue['trainers'],
    trainerCourses: (trainerCourses.data ?? []) as TrainingCatalogue['trainerCourses'],
    venues: (venues.data ?? []) as TrainingCatalogue['venues'],
    rooms: (rooms.data ?? []) as TrainingCatalogue['rooms'],
    trainerUnavailability: (trainerUnavailability.data ?? []) as TrainingCatalogue['trainerUnavailability'],
  }
}
