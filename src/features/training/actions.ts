'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageTraining } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { setupReturnPath } from './setup'
import {
  parseCategory,
  parseCourse,
  parsePrice,
  parseQualification,
  parseQualifiedUntil,
  parseTrainer,
  parseVenue,
  type ValidationResult,
} from './validation'

type Entity = 'categories' | 'courses' | 'course_prices' | 'trainers' | 'trainer_courses' | 'venues' | 'venue_rooms' | 'trainer_unavailability'

/** Where a save returns to. A refused save keeps the form open, a done one closes it. */
interface Back { open: string; done: string }

function backOf(formData: FormData): Back {
  const raw = String(formData.get('return_to') ?? '')
  return { open: setupReturnPath(raw), done: setupReturnPath(raw, ['add', 'edit']) }
}

function finish(path: string, kind: 'message' | 'error', message: string): never {
  redirect(`${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(message)}`)
}

async function requireWriter(back: Back) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageTraining(profile.role)) finish(back.done, 'error', 'You do not have permission to change training configuration.')
}

function valid<T>(result: ValidationResult<T>, back: Back): T {
  if (!result.ok) finish(back.open, 'error', result.message)
  return result.value
}

function databaseMessage(code?: string): string {
  if (code === '23505') return 'That record already exists. A switched-off record keeps its name and code: set Status to All to find it, then activate or edit it.'
  if (code === '23503') return 'The selected related record is no longer available.'
  if (code === '23514') return 'One or more values break a catalogue rule.'
  return 'The change could not be saved.'
}

/** After a new record, the list shows that record: its name becomes the search. */
function found(tab: string, view: string, name: string): string {
  return `/administration?tab=${tab}&view=${view}&q=${encodeURIComponent(name)}`
}

async function insert(entity: Entity, values: Record<string, unknown>, success: string, back: Back, donePath = back.done, duplicate?: string) {
  await requireWriter(back)
  const supabase = await createClient()
  const { error } = await supabase.from(entity).insert(values)
  if (error) finish(back.open, 'error', error.code === '23505' && duplicate ? duplicate : databaseMessage(error.code))
  revalidatePath('/administration')
  finish(donePath, 'message', success)
}

export async function createCategoryAction(formData: FormData) {
  const back = backOf(formData)
  const values = valid(parseCategory(formData), back)
  await insert('categories', values, 'Category created.', back, found('catalogue', 'categories', values.name))
}

export async function createCourseAction(formData: FormData) {
  const back = backOf(formData)
  const values = valid(parseCourse(formData), back)
  await insert('courses', values, 'Course created. Add its standard price next.', back, found('catalogue', 'courses', values.code))
}

/** Corrects the facts of a course. Sessions, quotations and orders on record keep their own figures. */
export async function updateCourseAction(formData: FormData) {
  const back = backOf(formData)
  await requireWriter(back)
  const values = valid(parseCourse(formData), back)
  const supabase = await createClient()
  const { data, error } = await supabase.from('courses').update(values).eq('id', String(formData.get('course_id') ?? '')).select('id')
  if (error) finish(back.open, 'error', error.code === '23505' ? 'Another course holds this code. Set Status to All to find it.' : databaseMessage(error.code))
  if (!data?.length) finish(back.done, 'error', 'The course was not found. Nothing was saved.')
  revalidatePath('/administration')
  revalidatePath('/training')
  finish(found('catalogue', 'courses', values.code) + '&status=all', 'message', 'Course saved. Sessions and quotations on record keep their figures.')
}

export async function createPriceAction(formData: FormData) {
  const back = backOf(formData)
  await insert('course_prices', valid(parsePrice(formData), back), 'Standard price added.', back)
}

export async function createTrainerAction(formData: FormData) {
  const back = backOf(formData)
  const values = valid(parseTrainer(formData), back)
  await insert('trainers', values, 'Trainer created. Add a qualification next.', back, found('trainers', 'trainers', values.name))
}

export async function createQualificationAction(formData: FormData) {
  const back = backOf(formData)
  await insert('trainer_courses', valid(parseQualification(formData), back), 'Trainer qualification added.', back, back.done, 'This trainer holds the qualification already. Find the line under Qualifications, with Status set to All, and change its end date or activate it.')
}

/** Records the renewed end date of a qualification. */
export async function updateQualificationAction(formData: FormData) {
  const back = backOf(formData)
  await requireWriter(back)
  const until = valid(parseQualifiedUntil(formData), back)
  const supabase = await createClient()
  const { data, error } = await supabase.from('trainer_courses').update({ qualified_until: until }).eq('id', String(formData.get('qualification_id') ?? '')).select('id')
  if (error) finish(back.open, 'error', databaseMessage(error.code))
  if (!data?.length) finish(back.done, 'error', 'The qualification was not found. Nothing was saved.')
  revalidatePath('/administration')
  revalidatePath('/training')
  finish(back.done, 'message', until ? 'End date of the qualification saved.' : 'Qualification saved without an end date.')
}

export async function createVenueAction(formData: FormData) {
  const back = backOf(formData)
  const values = valid(parseVenue(formData), back)
  await insert('venues', values, 'Venue created.', back, found('venues', 'venues', values.name))
}

export async function createRoomAction(formData: FormData) {
  const back = backOf(formData)
  const venueId = String(formData.get('venue_id') ?? '').trim()
  const name = String(formData.get('name') ?? '').trim()
  const capacity = Number(formData.get('capacity'))
  const equipment = String(formData.get('equipment') ?? '').trim() || null
  if (!venueId || name.length < 1 || name.length > 120 || !Number.isInteger(capacity) || capacity <= 0) {
    finish(back.open, 'error', 'Choose a venue and enter a room name and positive whole-number capacity.')
  }
  await insert('venue_rooms', { venue_id: venueId, name, capacity, equipment }, 'Venue room created.', back)
}

export async function createTrainerUnavailabilityAction(formData: FormData) {
  const back = backOf(formData)
  await requireWriter(back)
  const profile = await getCurrentProfile()
  const trainerId = String(formData.get('trainer_id') ?? '').trim()
  const starts = String(formData.get('starts_at') ?? '').trim()
  const ends = String(formData.get('ends_at') ?? '').trim()
  const reason = String(formData.get('reason') ?? '').trim()
  if (!profile || !trainerId || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(starts)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ends) || reason.length < 3) {
    finish(back.open, 'error', 'Trainer, start, end, and a short unavailability reason are required.')
  }
  if (ends <= starts) finish(back.open, 'error', 'The end must be after the start.')
  await insert('trainer_unavailability', {
    trainer_id: trainerId,
    starts_at: `${starts}:00+08:00`,
    ends_at: `${ends}:00+08:00`,
    reason,
    created_by: profile.id,
  }, 'Trainer unavailability recorded and conflict checks updated.', back)
}

/** Says if a course ends with an assessment. The attendance sheet and the outcome rule read it. */
export async function setCourseAssessmentAction(formData: FormData) {
  const back = backOf(formData)
  await requireWriter(back)
  const id = String(formData.get('id') ?? '')
  const required = String(formData.get('assessment_required')) === 'true'
  if (!id) finish(back.done, 'error', 'The requested record is invalid.')
  const supabase = await createClient()
  const { error } = await supabase.from('courses').update({ assessment_required: required }).eq('id', id)
  if (error) finish(back.done, 'error', databaseMessage(error.code))
  revalidatePath('/administration')
  revalidatePath('/training')
  finish(back.done, 'message', required ? 'Assessment turned on for this course.' : 'Assessment turned off for this course.')
}

/** Sets the attendance rule of a course. The note names who approved it and stays in the audit trail. */
export async function setCourseAttendanceRuleAction(formData: FormData) {
  const back = backOf(formData)
  await requireWriter(back)
  if ((await getCurrentProfile())?.role !== 'administrator') finish(back.done, 'error', 'Only the Administrator sets the attendance rule of a course.')
  const raw = String(formData.get('minimum_percent') ?? '').trim()
  const percent = raw === '' ? null : Number(raw)
  if (percent !== null && (!Number.isInteger(percent) || percent < 1 || percent > 100)) finish(back.open, 'error', 'Enter the attendance requirement as a whole percentage from 1 to 100, or leave the field empty.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_course_attendance_rule', {
    p_course_id: String(formData.get('course_id') ?? ''),
    p_minimum_percent: percent,
    p_override_allowed: String(formData.get('override_allowed')) !== 'false',
    p_note: String(formData.get('note') ?? ''),
  })
  if (error) finish(back.open, 'error', error.code === '23514' ? error.message.split('\n')[0] : databaseMessage(error.code))
  revalidatePath('/administration')
  revalidatePath('/training')
  finish(back.done, 'message', 'Attendance rule saved. It applies to outcomes recorded from now on.')
}

export async function setActiveAction(formData: FormData) {
  const back = backOf(formData)
  await requireWriter(back)
  const entity = String(formData.get('entity') ?? '') as Entity
  const id = String(formData.get('id') ?? '')
  const isActive = String(formData.get('is_active')) === 'true'
  const allowed: Entity[] = ['categories', 'courses', 'course_prices', 'trainers', 'trainer_courses', 'venues', 'venue_rooms', 'trainer_unavailability']
  if (!allowed.includes(entity) || !id) finish(back.done, 'error', 'The requested record is invalid.')

  const supabase = await createClient()
  const { error } = await supabase.from(entity).update({ is_active: isActive }).eq('id', id)
  if (error) finish(back.done, 'error', databaseMessage(error.code))
  revalidatePath('/administration')
  finish(back.done, 'message', isActive ? 'Record activated.' : 'Record deactivated.')
}

/**
 * One form serves a whole Setup list. The pressed button names the step:
 * "activate:<entity>:<id>", "deactivate:<entity>:<id>", "assess-on:<id>" or "assess-off:<id>".
 */
export async function setupRowAction(formData: FormData) {
  const [step, first, second] = String(formData.get('do') ?? '').split(':')
  if (step === 'activate' || step === 'deactivate') {
    formData.set('entity', first ?? '')
    formData.set('id', second ?? '')
    formData.set('is_active', String(step === 'activate'))
    return setActiveAction(formData)
  }
  if (step === 'assess-on' || step === 'assess-off') {
    formData.set('id', first ?? '')
    formData.set('assessment_required', String(step === 'assess-on'))
    return setCourseAssessmentAction(formData)
  }
  finish(backOf(formData).done, 'error', 'The requested step is not known.')
}
