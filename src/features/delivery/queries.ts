import { readCommercialList, type CommercialListName } from '@/lib/supabase/commercialList'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { AttendanceDetail } from './certification'
import type { DeliveryWorkspace } from './types'

type Supabase = Awaited<ReturnType<typeof createClient>>

/** Every participant this person sees. One answer from the database, or pages of 1,000 rows before the function is there. */
async function readParticipants(supabase: Supabase) {
  const whole = await supabase.rpc('participant_list_document')
  if (!whole.error && Array.isArray(whole.data)) return { data: whole.data as DeliveryWorkspace['participants'], error: null }
  return fetchAll((from, to) => supabase.rpc('list_participants').order('participant_number').range(from, to))
}

/** The named columns of a sales list that the page possibly reads anyway. In pages before the function is there. */
async function readColumns<Row>(name: CommercialListName, columns: (keyof Row & string)[], inPages: () => PromiseLike<{ data: unknown; error: unknown }>) {
  const rows = await readCommercialList(name)
  return rows ? { data: rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))), error: null } : inPages()
}

/** Set `participants` to false on a page that shows no person and no seat count: the list is by far the largest part. */
export async function getDeliveryWorkspace(parts?: { participants?: true }): Promise<DeliveryWorkspace>
export async function getDeliveryWorkspace(parts: { participants: false }): Promise<Omit<DeliveryWorkspace, 'participants'>>
export async function getDeliveryWorkspace({ participants = true }: { participants?: boolean } = {}): Promise<DeliveryWorkspace> {
  const supabase = await createClient()
  // These are read apart from the rest: a missing column or a refused read leaves the pages working, without that part.
  const optional = Promise.all([
    fetchAll((from, to) => supabase.from('courses').select('id, webshop_url').not('webshop_url', 'is', null).order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('courses').select('id').eq('assessment_required', true).order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('session_certificate_signoffs').select('session_id, requested_at, requested_by, signed_at, signed_by').order('session_id').range(from, to)),
    fetchAll((from, to) => supabase.from('participant_certificate_decisions').select('participant_id, session_id, reason, decided_by, decided_at').order('participant_id').range(from, to)),
    // The attendance rule of each course arrives with the Wave 13B database update.
    fetchAll((from, to) => supabase.from('courses').select('id, minimum_attendance_percent, attendance_override_allowed').order('id').range(from, to)),
  ])
  const results = await Promise.all([
    fetchAll((from, to) => supabase.from('sessions').select('id, session_number, order_id, order_line_id, course_id, learning_type, trainer_id, venue_id, room_id, operations_owner_id, status, starts_at, ends_at, timezone, capacity, minimum_participants, offering_type, publication_status, go_status, go_decided_by, go_decided_at, go_reason, notes, cancellation_reason, created_at, updated_at').order('starts_at').order('id').range(from, to)),
    participants ? readParticipants(supabase) : { data: [], error: null },
    readColumns<DeliveryWorkspace['orders'][number]>('orders', ['id', 'order_number', 'customer_id', 'sales_owner_id', 'operations_owner_id', 'operations_target_id', 'status', 'requested_start_date'], () => fetchAll((from, to) => supabase.from('orders').select('id, order_number, customer_id, sales_owner_id, operations_owner_id, operations_target_id, status, requested_start_date').order('order_number').order('id').range(from, to))),
    readColumns<DeliveryWorkspace['orderLines'][number]>('orderLines', ['id', 'order_id', 'course_id', 'learning_type', 'participant_count', 'delivery_intent', 'session_id'], () => fetchAll((from, to) => supabase.from('order_lines').select('id, order_id, course_id, learning_type, participant_count, delivery_intent, session_id').order('id').range(from, to))),
    fetchAll((from, to) => supabase.from('courses').select('id, category_id, code, title, duration_minutes, default_capacity, default_min_participants').order('title').order('id').range(from, to)),
    supabase.from('trainers').select('id, name, is_active').eq('is_active', true).order('name'),
    fetchAll((from, to) => supabase.from('trainer_courses').select('trainer_id, course_id, qualified_until, is_active').eq('is_active', true).order('id').range(from, to)),
    supabase.from('venues').select('id, name, venue_type, capacity, address, is_active').eq('is_active', true).order('name'),
    readColumns<DeliveryWorkspace['customers'][number]>('customers', ['id', 'name'], () => fetchAll((from, to) => supabase.from('customers').select('id, name').order('name').order('id').range(from, to))),
    supabase.from('profiles').select('id, full_name').eq('is_active', true).order('full_name'),
    supabase.from('venue_rooms').select('id, venue_id, name, capacity, equipment, is_active').eq('is_active', true).order('name'),
    fetchAll((from, to) => supabase.from('session_schedule_blocks').select('id, session_id, block_number, trainer_id, venue_id, room_id, starts_at, ends_at').order('starts_at').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('session_reservations').select('id, session_id, order_line_id, requested_seats, confirmed_seats, waitlisted_seats, status').neq('status', 'released').order('id').range(from, to)),
    supabase.from('categories').select('id, parent_id, name').order('name'),
  ])
  const [webshop, assessed, signoffs, decisions, rules] = await optional
  const webshopUrl = new Map(((webshop.error ? [] : webshop.data) ?? []).map((row) => [row.id as string, row.webshop_url as string]))
  const ruleOf = new Map(((rules.error ? [] : rules.data) ?? []).map((row) => [row.id as string, { minimumPercent: row.minimum_attendance_percent as number | null, overrideAllowed: row.attendance_override_allowed !== false }]))
  const assessedCourses = new Set(((assessed.error ? [] : assessed.data) ?? []).map((row) => row.id as string))

  const failed = results.find((result) => result.error)
  if (failed?.error) throw new Error('Training delivery data could not be loaded.')

  return {
    sessions: (results[0].data ?? []) as DeliveryWorkspace['sessions'],
    participants: (results[1].data ?? []) as DeliveryWorkspace['participants'],
    orders: ((results[2].data ?? []) as DeliveryWorkspace['orders']).sort((a, b) => a.order_number - b.order_number),
    orderLines: (results[3].data ?? []) as DeliveryWorkspace['orderLines'],
    courses: ((results[4].data ?? []) as DeliveryWorkspace['courses']).map((course) => ({ ...course, webshop_url: webshopUrl.get(course.id) ?? null, assessment_required: assessedCourses.has(course.id), attendance_rule: ruleOf.get(course.id) })),
    trainers: (results[5].data ?? []) as DeliveryWorkspace['trainers'],
    trainerCourses: (results[6].data ?? []) as DeliveryWorkspace['trainerCourses'],
    venues: (results[7].data ?? []) as DeliveryWorkspace['venues'],
    customers: (results[8].data ?? []) as DeliveryWorkspace['customers'],
    profiles: (results[9].data ?? []) as DeliveryWorkspace['profiles'],
    rooms: (results[10].data ?? []) as DeliveryWorkspace['rooms'],
    scheduleBlocks: (results[11].data ?? []) as DeliveryWorkspace['scheduleBlocks'],
    reservations: (results[12].data ?? []) as DeliveryWorkspace['reservations'],
    categories: (results[13].data ?? []) as DeliveryWorkspace['categories'],
    certificateSignoffs: ((signoffs.error ? [] : signoffs.data) ?? []) as DeliveryWorkspace['certificateSignoffs'],
    signoffRule: !signoffs.error,
    certificateDecisions: ((decisions.error ? [] : decisions.data) ?? []) as DeliveryWorkspace['certificateDecisions'],
    decisionRule: !decisions.error,
  }
}

/** Attendance notes of one session. Null while the database does not hold them yet. */
export async function getAttendanceDetails(sessionId: string): Promise<Map<string, AttendanceDetail | null> | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('session_attendance_details', { p_session_id: sessionId })
  if (error) return null
  return new Map(((data ?? []) as { participant_id: string; attendance_detail: AttendanceDetail | null }[]).map((row) => [row.participant_id, row.attendance_detail]))
}

export type WaitlistPlace = { position: number; movedForward: boolean }

/** The waiting order of one session. Null until the database knows the function: the roster then hides the order. */
export async function getWaitlistOrder(sessionId: string): Promise<Map<string, WaitlistPlace> | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('session_waitlist_order', { p_session_id: sessionId })
  if (error) return null
  return new Map(((data ?? []) as { participant_id: string; line_position: number; moved_forward: boolean }[])
    .map((row) => [row.participant_id, { position: row.line_position, movedForward: row.moved_forward }]))
}

/** Seats that orders held in a session and lost. Read on the page of a cancelled session only. */
export async function getReleasedReservations(sessionId: string): Promise<{ id: string; order_line_id: string; requested_seats: number }[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('session_reservations').select('id, order_line_id, requested_seats').eq('session_id', sessionId).eq('status', 'released').order('id')
  if (error) throw new Error('The released seats could not be loaded.')
  return data ?? []
}
