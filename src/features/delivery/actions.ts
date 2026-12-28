'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { tidyName } from '@/lib/text'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery, canSignCertificates } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { getAttendanceDetails } from './queries'
import { encodeProblems, readOutcomeSheet, outcomeMark, rowDecision, SESSION_TABS, type SessionTab, type SheetProblem } from './outcomeSheet'
import { formatSessionDate, refusalText, tooEarly } from './rules'
import { BULK_LIMIT, type BulkAnswer, type BulkOutcome } from './bulkTrainer'
import type { Participant } from './types'

type NoticeKind = 'message' | 'error'

function finish(path: string, kind: NoticeKind, message: string): never {
  const separator = path.includes('?') ? '&' : '?'
  redirect(`${path}${separator}${kind}=${encodeURIComponent(message)}`)
}

function value(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function optional(formData: FormData, key: string): string | null {
  return value(formData, key) || null
}

/**
 * Where a save returns to. The calendar side panel sends its own address so that
 * the month, filters and open panel stay as they were. Anything else is ignored.
 */
function returnPathFor(formData: FormData, fallback: string, changes: Record<string, string> = {}): string {
  const raw = value(formData, 'return_to')
  if (!raw.startsWith('/training?')) return fallback
  const params = new URLSearchParams(raw.slice('/training?'.length))
  params.delete('message')
  params.delete('error')
  params.delete('stale')
  for (const key of PANEL_RESULT_KEYS) params.delete(key)
  for (const [key, next] of Object.entries(changes)) params.set(key, next)
  return `/training?${params.toString()}`
}

const PANEL_RESULT_KEYS = ['form', 'tried', 'clash'] as const
type PanelForm = 'move' | 'trainer' | 'place'

/**
 * A refusal from the side panel names its form and the value that was tried, so the
 * panel can show the reason under that field. The full session page gets the plain path.
 */
function panelPath(returnPath: string, form: PanelForm, tried: string, clash = false): string {
  if (!returnPath.startsWith('/training?')) return returnPath
  return `${returnPath}&form=${form}&tried=${encodeURIComponent(tried.slice(0, 80))}${clash ? '&clash=1' : ''}`
}

/** The session page a save returns to, on the tab the form sat on. */
function sessionPath(formData: FormData, sessionId: string): string {
  const tab = value(formData, 'tab')
  return SESSION_TABS.includes(tab as SessionTab) ? `/training/sessions/${sessionId}?tab=${tab}` : `/training/sessions/${sessionId}`
}

/** The version of the session that the side panel showed. Absent on the full session page. */
function expectedVersion(formData: FormData): { p_expected_updated_at?: string } {
  const raw = value(formData, 'expected_version')
  return /^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:\d{2})$/.test(raw) ? { p_expected_updated_at: raw } : {}
}

/** A refused save. A stale screen gets its own message, and the form shows the latest values instead of the typed ones. */
function refuse(returnPath: string, error: { code?: string; message?: string }, form?: PanelForm, tried = ''): never {
  if (error.code === 'TD409') {
    const separator = returnPath.includes('?') ? '&' : '?'
    finish(`${returnPath}${separator}stale=1`, 'error', 'Not saved. Someone changed this session after you opened it. The latest details are shown now. Check them and save again.')
  }
  finish(form ? panelPath(returnPath, form, tried, error.code === '23P01') : returnPath, 'error', databaseMessage(error))
}

function positiveInteger(raw: string): number | null {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function manilaTimestamp(raw: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return null
  return `${raw}:00+08:00`
}

async function requireDeliveryManager(returnPath: string) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageDelivery(profile.role)) {
    finish(returnPath, 'error', 'Operations access is required for this action.')
  }
  return profile
}

function databaseMessage(error: { code?: string; message?: string } | null): string {
  const knownWorkflowMessage = error?.message?.split('\n')[0]
  if (['23514', '23505', '23503', '23P01', 'P0002'].includes(error?.code ?? '') && knownWorkflowMessage) {
    return refusalText(knownWorkflowMessage)
  }
  if (error?.code === '42501') return 'Database authorization rejected this action.'
  return 'The requested delivery change could not be saved.'
}

/** Names the days when start and end fall on different dates: every date is one training day. */
function daysText(startsAt: string, endsAt: string): string {
  const days = Math.round((Date.parse(`${endsAt.slice(0, 10)}T00:00:00Z`) - Date.parse(`${startsAt.slice(0, 10)}T00:00:00Z`)) / 86_400_000) + 1
  return days > 1 && endsAt.slice(11, 16) > startsAt.slice(11, 16) ? ` with ${days} training days, one per date` : ''
}

function early(moment: string | undefined, which: 'first' | 'last'): string {
  return moment && tooEarly(moment) ? ` before its ${which} day, ${formatSessionDate(moment)}` : ''
}

async function isWaiting(supabase: Awaited<ReturnType<typeof createClient>>, participantId: unknown): Promise<boolean> {
  const { data } = await supabase.rpc('list_participants').eq('id', String(participantId)).maybeSingle()
  return (data as { status?: string } | null)?.status === 'waitlisted'
}

function refreshSession(sessionId?: string) {
  revalidatePath('/training')
  revalidatePath('/participants')
  revalidatePath('/my-work')
  revalidatePath('/overview')
  revalidatePath('/certificates')
  revalidatePath('/sales')
  revalidatePath('/marketing')
  if (sessionId) revalidatePath(`/training/sessions/${sessionId}`)
}

export async function createCatalogueSessionAction(formData: FormData) {
  await requireDeliveryManager('/training')
  const startsAt = manilaTimestamp(value(formData, 'starts_at'))
  const endsAt = manilaTimestamp(value(formData, 'ends_at'))
  const capacity = positiveInteger(value(formData, 'capacity'))
  const minimum = positiveInteger(value(formData, 'minimum_participants'))
  const offeringType = value(formData, 'offering_type')
  if (!['public', 'internal'].includes(offeringType) || !startsAt || !endsAt || !capacity || !minimum || minimum > capacity) {
    finish('/training', 'error', 'Choose a valid offering type, schedule, capacity, and minimum participant threshold.')
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_catalogue_session', {
    p_offering_type: offeringType,
    p_course_id: value(formData, 'course_id'),
    p_learning_type: value(formData, 'learning_type'),
    p_trainer_id: optional(formData, 'trainer_id'),
    p_venue_id: value(formData, 'venue_id'),
    p_room_id: optional(formData, 'room_id'),
    p_starts_at: startsAt,
    p_ends_at: endsAt,
    p_capacity: capacity,
    p_minimum_participants: minimum,
    p_notes: optional(formData, 'notes'),
  })
  if (error || !data) finish('/training', 'error', databaseMessage(error))
  refreshSession(String(data))
  finish(`/training/sessions/${String(data)}`, 'message', `Session created as draft inventory${daysText(startsAt, endsAt)}. Review its blocks and publish when ready.`)
}

export async function addScheduleBlockAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const startsAt = manilaTimestamp(value(formData, 'starts_at'))
  const endsAt = manilaTimestamp(value(formData, 'ends_at'))
  if (!startsAt || !endsAt) finish(returnPath, 'error', 'Enter a valid start and end for the schedule block.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('add_session_schedule_block', {
    p_session_id: sessionId,
    p_trainer_id: optional(formData, 'trainer_id'),
    p_venue_id: value(formData, 'venue_id'),
    p_room_id: optional(formData, 'room_id'),
    p_starts_at: startsAt,
    p_ends_at: endsAt,
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', `Schedule block added${daysText(startsAt, endsAt)} after trainer, room, and availability checks.`)
}

export async function removeScheduleBlockAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const supabase = await createClient()
  const { error } = await supabase.rpc('remove_session_schedule_block', {
    p_session_id: sessionId,
    p_block_id: value(formData, 'block_id'),
    p_reason: value(formData, 'reason'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Schedule block removed with an audit reason.')
}

export async function assignTrainerAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = returnPathFor(formData, sessionPath(formData, sessionId))
  await requireDeliveryManager(returnPath)
  const trainerId = value(formData, 'trainer_id')
  const supabase = await createClient()
  // The same trainer again is no change. Without this check it would write a second audit entry.
  const [{ data: current }, { data: blocks }] = await Promise.all([
    supabase.from('sessions').select('trainer_id').eq('id', sessionId).maybeSingle(),
    supabase.from('session_schedule_blocks').select('trainer_id').eq('session_id', sessionId),
  ])
  if (current && current.trainer_id === trainerId && (blocks ?? []).every((block) => block.trainer_id === trainerId)) {
    finish(panelPath(returnPath, 'trainer', trainerId), 'error', 'Choose another trainer before you save. This trainer is already set for every day.')
  }
  const { error } = await supabase.rpc('assign_session_trainer', {
    p_session_id: sessionId,
    p_trainer_id: trainerId,
    ...expectedVersion(formData),
  })
  if (error) refuse(returnPath, error, 'trainer', trainerId)
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Trainer saved for every day of this session.')
}

export async function publishSessionAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const publish = value(formData, 'publish') === 'true'
  const supabase = await createClient()
  const { error } = await supabase.rpc('publish_session', { p_session_id: sessionId, p_publish: publish })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', publish ? 'Public session is now available to Sales.' : 'Public session withdrawn from new quotation selection.')
}

export async function decideGoNoGoAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const decision = value(formData, 'decision')
  const supabase = await createClient()
  const { error } = await supabase.rpc('decide_session_go_no_go', {
    p_session_id: sessionId,
    p_decision: decision,
    p_reason: optional(formData, 'reason'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', decision === 'go' ? 'Go decision recorded. Open named registration next, then start the session on its first day.' : 'No-Go recorded; the session is closed and cancelled.')
}

export async function issueEligibleCertificatesAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const supabase = await createClient()
  const { data: participants, error: listError } = await supabase.rpc('list_participants').eq('session_id', sessionId)
  if (listError) finish(returnPath, 'error', databaseMessage(listError))
  const eligible = (participants ?? []).filter((item: { session_id: string; certificate_status: string }) => item.session_id === sessionId && item.certificate_status === 'eligible')
  if (!eligible.length) finish(returnPath, 'error', 'No eligible certificates are waiting for issuance.')
  let issued = 0
  for (const participant of eligible) {
    const { error } = await supabase.rpc('issue_certificate', { p_participant_id: participant.id })
    if (error) finish(returnPath, 'error', issued ? `${issued} certificates were issued. Then the database refused one: ${databaseMessage(error)}` : databaseMessage(error))
    issued += 1
  }
  refreshSession(sessionId)
  finish(returnPath, 'message', `${issued} eligible certificate${issued === 1 ? '' : 's'} issued and ready for controlled PDF download.`)
}

/** Operations asks a manager to sign off the certificates of a completed session. */
export async function requestCertificateSignoffAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const supabase = await createClient()
  const { error } = await supabase.rpc('request_certificate_signoff', { p_session_id: sessionId })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Sign-off requested. A Manager sees the request under Approvals.')
}

/** A manager signs off the certificates. Operations issues them after that. */
export async function signCertificatesAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canSignCertificates(profile)) finish(returnPath, 'error', 'Only a manager signs off certificates.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('sign_certificates', { p_session_id: sessionId })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Certificates signed off. Operations issues them now.')
}

/** A manager grants a certificate to a participant who missed time, with a reason. */
export async function grantPartialCertificateAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canSignCertificates(profile)) finish(returnPath, 'error', 'Only a manager decides on a certificate after missed time.')
  const reason = value(formData, 'reason')
  if (reason.length < 5 || reason.length > 500) finish(returnPath, 'error', 'Give a reason of 5 to 500 characters.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('grant_partial_certificate', { p_participant_id: value(formData, 'participant_id'), p_reason: reason })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Certificate granted. The participant is ready for a certificate.')
}

/** A manager takes the decision back, before the certificate is issued. */
export async function withdrawPartialCertificateAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canSignCertificates(profile)) finish(returnPath, 'error', 'Only a manager decides on a certificate after missed time.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('withdraw_partial_certificate', { p_participant_id: value(formData, 'participant_id') })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Decision withdrawn. The participant gets no certificate.')
}

export async function createSessionAction(formData: FormData) {
  await requireDeliveryManager('/training')
  const orderLineId = value(formData, 'order_line_id')
  const startsAt = manilaTimestamp(value(formData, 'starts_at'))
  const endsAt = manilaTimestamp(value(formData, 'ends_at'))
  const capacity = positiveInteger(value(formData, 'capacity'))
  if (!orderLineId || !startsAt || !endsAt || !capacity) {
    finish('/training', 'error', 'Order line, schedule, and positive capacity are required.')
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_session', {
    p_order_line_id: orderLineId,
    p_trainer_id: value(formData, 'trainer_id'),
    p_venue_id: value(formData, 'venue_id'),
    p_starts_at: startsAt,
    p_ends_at: endsAt,
    p_capacity: capacity,
    p_notes: optional(formData, 'notes'),
  })
  if (error || !data) finish('/training', 'error', databaseMessage(error))
  refreshSession(String(data))
  finish(`/training/sessions/${String(data)}`, 'message', `Session scheduled and added to the delivery calendar${daysText(startsAt, endsAt)}.`)
}

export async function rescheduleSessionAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const startsAt = manilaTimestamp(value(formData, 'starts_at'))
  const endsAt = manilaTimestamp(value(formData, 'ends_at'))
  const capacity = positiveInteger(value(formData, 'capacity'))
  if (!startsAt || !endsAt || !capacity) finish(returnPath, 'error', 'Schedule and positive capacity are required.')
  const supabase = await createClient()
  const minimum = positiveInteger(value(formData, 'minimum_participants'))
  if (!minimum || minimum > capacity) finish(returnPath, 'error', 'Minimum participants must be between one and capacity.')
  const { error } = await supabase.rpc('reschedule_session_v2', {
    p_session_id: sessionId,
    p_trainer_id: optional(formData, 'trainer_id'),
    p_venue_id: value(formData, 'venue_id'),
    p_room_id: optional(formData, 'room_id'),
    p_starts_at: startsAt,
    p_ends_at: endsAt,
    p_capacity: capacity,
    p_minimum_participants: minimum,
    p_notes: optional(formData, 'notes'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Session plan updated after conflict and capacity checks. The blocks below show every training day.')
}

export async function moveSessionAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = returnPathFor(formData, sessionPath(formData, sessionId))
  await requireDeliveryManager(returnPath)
  const firstDay = value(formData, 'start_date')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDay)) finish(panelPath(returnPath, 'move', ''), 'error', 'Choose the new first day.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('move_session', { p_session_id: sessionId, p_start_date: firstDay, ...expectedVersion(formData) })
  if (error) refuse(returnPath, error, 'move', firstDay)
  refreshSession(sessionId)
  // The calendar follows the session to its new month.
  finish(returnPathFor(formData, returnPath, { date: firstDay }), 'message', 'Session moved. Every day keeps its times, venue and trainer.')
}

export async function setVenueSeatsAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = returnPathFor(formData, sessionPath(formData, sessionId))
  await requireDeliveryManager(returnPath)
  // One control holds venue and room: "venue" or "venue|room".
  const place = value(formData, 'place')
  const [venueId, roomId] = place.split('|')
  const capacity = positiveInteger(value(formData, 'capacity'))
  const minimum = positiveInteger(value(formData, 'minimum_participants'))
  if (!venueId) finish(panelPath(returnPath, 'place', place), 'error', 'Choose a venue.')
  if (!capacity || !minimum) finish(panelPath(returnPath, 'place', place), 'error', 'Enter seats and minimum participants as whole numbers above zero.')
  if (minimum > capacity) finish(panelPath(returnPath, 'place', place), 'error', 'Minimum participants cannot be higher than the seats.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_session_venue_and_seats', {
    p_session_id: sessionId,
    p_venue_id: venueId,
    p_room_id: roomId || null,
    p_capacity: capacity,
    p_minimum_participants: minimum,
    ...expectedVersion(formData),
  })
  if (error) refuse(returnPath, error, 'place', place)
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Venue and seats saved. Dates, times and trainer stay as they were.')
}

export async function transitionSessionAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const action = value(formData, 'transition')
  const supabase = await createClient()
  const { data: dates } = await supabase.from('sessions').select('starts_at, ends_at').eq('id', sessionId).maybeSingle()
  const { error } = await supabase.rpc('transition_session', {
    p_session_id: sessionId,
    p_action: action,
    p_reason: optional(formData, 'reason'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  const messages: Record<string, string> = {
    open: 'Registration opened.',
    start: `Session started${early(dates?.starts_at, 'first')}. Record attendance and outcomes now.`,
    complete: `Session completed${early(dates?.ends_at, 'last')}. Ask a Manager to sign off the certificates next.`,
    cancel: 'Session cancelled with an audit reason. Seats are released. An order line of its own is free to schedule again.',
  }
  finish(returnPath, 'message', messages[action] ?? 'Session updated.')
}

export async function registerParticipantAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const fullName = tidyName(value(formData, 'full_name'))
  if (fullName.length < 2) finish(returnPath, 'error', 'Enter the participant’s full name.')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('register_participant_v2', {
    p_session_id: sessionId,
    p_customer_id: optional(formData, 'customer_id'),
    p_order_line_id: optional(formData, 'order_line_id'),
    p_full_name: fullName,
    p_email: optional(formData, 'email'),
    p_phone: optional(formData, 'phone'),
    p_employee_reference: optional(formData, 'employee_reference'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', await isWaiting(supabase, data)
    ? `${fullName} is on the waitlist, because no seat is free. A free seat moves the next person up.`
    : `${fullName} is on the roster with a seat.`)
}

export async function transitionParticipantAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const action = value(formData, 'transition')
  const supabase = await createClient()
  const { error } = await supabase.rpc('transition_participant', {
    p_participant_id: value(formData, 'participant_id'),
    p_action: action,
    p_reason: optional(formData, 'reason'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', action === 'confirm' ? 'Registration confirmed.' : 'Registration cancelled. The waitlist was checked automatically.')
}

/** Gives a waiting person the free seat, or the first place in line when the session is full. */
export async function promoteParticipantAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const reason = value(formData, 'reason')
  if (reason.length < 5) finish(returnPath, 'error', 'Give the reason for moving this person forward.')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('promote_participant', { p_participant_id: value(formData, 'participant_id'), p_reason: reason })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', data === 'registered'
    ? 'The person has a seat now. The reason is in the audit trail.'
    : 'No seat is free. The person is first in line and gets the next free seat. The reason is in the audit trail.')
}

const FOLLOWUP_OUTCOMES = ['rebooked', 'customer_declined', 'not_required']

/** Closes the follow-up of a person released by a cancelled session. Orders, refunds and records stay as they are. */
export async function resolveFollowupAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const outcome = value(formData, 'outcome')
  const note = value(formData, 'note')
  if (!FOLLOWUP_OUTCOMES.includes(outcome)) finish(returnPath, 'error', 'Choose an outcome for the follow-up.')
  if (note.length < 5) finish(returnPath, 'error', 'Write a short note on what was agreed with the customer.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('resolve_participant_followup', {
    p_participant_id: value(formData, 'participant_id'),
    p_outcome: outcome,
    p_note: note,
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Follow-up closed and recorded in the audit trail.')
}

export async function transferParticipantAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('transfer_participant', {
    p_participant_id: value(formData, 'participant_id'),
    p_target_session_id: value(formData, 'target_session_id'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', `Participant transferred. ${await isWaiting(supabase, data) ? 'The person waits for a seat there, because the session is full.' : 'The person has a seat there.'} The waitlist of this session was checked.`)
}

export async function recordParticipantOutcomeAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const minutes = Number(value(formData, 'attended_minutes'))
  const rawScore = optional(formData, 'assessment_score')
  const score = rawScore === null ? null : Number(rawScore)
  if (!Number.isInteger(minutes) || minutes < 0 || (score !== null && (!Number.isFinite(score) || score < 0 || score > 100))) {
    finish(returnPath, 'error', 'Attendance minutes and optional score must be valid numbers.')
  }
  const supabase = await createClient()
  const { error } = await supabase.rpc('record_participant_outcome', {
    p_participant_id: value(formData, 'participant_id'),
    p_attendance_status: value(formData, 'attendance_status'),
    p_attended_minutes: minutes,
    p_assessment_status: value(formData, 'assessment_status'),
    p_assessment_score: score,
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Attendance, assessment, and certificate eligibility updated together.')
}

/**
 * Saves the attendance sheet of one session. Every changed row goes through the same
 * database function as a single outcome, so each keeps its checks and its audit entry.
 * A refused row is reported with its reason and does not hold back the other rows.
 */
export async function recordOutcomeSheetAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const ids = value(formData, 'participant_ids').split(',').filter(Boolean).slice(0, 500)
  // Only for the wording of the result. The database decides on its own reading of the schedule.
  const fullMinutes = Number(value(formData, 'full_minutes')) || 0
  const { rows, problems } = readOutcomeSheet((field) => value(formData, field), ids)
  const supabase = await createClient()
  const { data, error: listError } = await supabase.rpc('list_participants').eq('session_id', sessionId)
  if (listError) finish(returnPath, 'error', databaseMessage(listError))
  const current = new Map(((data ?? []) as Participant[]).filter((item) => item.session_id === sessionId).map((item) => [item.id, item]))
  const details = await getAttendanceDetails(sessionId)
  const refused: SheetProblem[] = [...problems]
  let saved = 0
  let toPartial = 0
  const below: string[] = []
  for (const row of rows) {
    const participant = current.get(row.participantId)
    if (!participant) {
      refused.push({ participantId: row.participantId, reason: 'This participant is not on this session.' })
      continue
    }
    const decision = rowDecision(row, value(formData, `seen_${row.participantId}`), outcomeMark(participant, details?.get(row.participantId) ?? null), fullMinutes)
    if (decision === 'skip') continue
    if (decision === 'refuse') {
      refused.push({ participantId: row.participantId, reason: `A colleague recorded ${participant.attendance_status}, ${participant.attended_minutes ?? 0} minutes, after you opened this sheet. Check with them, or save again to replace it.` })
      continue
    }
    const { data: eligibility, error } = await supabase.rpc('record_participant_outcome', {
      p_participant_id: row.participantId,
      p_attendance_status: row.attendance,
      p_attended_minutes: row.minutes,
      p_assessment_status: row.assessment,
      p_assessment_score: row.score,
      // Sent only when chosen, so the call also fits a database without attendance notes.
      ...(row.detail ? { p_attendance_detail: row.detail } : {}),
    })
    if (error) refused.push({ participantId: row.participantId, reason: databaseMessage(error) })
    else {
      saved += 1
      if (row.attendance === 'present' && row.minutes < fullMinutes) toPartial += 1
      if (participant.certificate_status === 'issued' && eligibility === 'not_eligible') below.push(`${participant.full_name} (${participant.certificate_number})`)
    }
  }
  if (saved) refreshSession(sessionId)
  const people = (count: number) => `${count} participant${count === 1 ? '' : 's'}`
  // The certificate stays issued until an administrator revokes it. The person who saved hears about it here.
  const revoke = below.length ? ` Check the issued certificate of ${below.slice(0, 5).join(', ')}${below.length > 5 ? ` and ${below.length - 5} more` : ''}: the result no longer meets the course rule. An administrator revokes a certificate.` : ''
  if (refused.length) {
    const separator = returnPath.includes('?') ? '&' : '?'
    finish(`${returnPath}${separator}rows=${encodeURIComponent(encodeProblems(refused))}`, 'error', `Saved ${people(saved)}. Not saved: ${people(refused.length)}. Each row below shows its reason.${revoke}`)
  }
  finish(returnPath, 'message', saved ? `Attendance saved for ${people(saved)}. Certificate eligibility is updated.${toPartial ? ` ${people(toPartial)} marked present attended less than the full time and now ${toPartial === 1 ? 'shows' : 'show'} as partial.` : ''}${revoke}` : 'Nothing to save. No row was changed.')
}

export async function issueCertificateAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('issue_certificate', {
    p_participant_id: value(formData, 'participant_id'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', `Certificate ${String(data)} issued.`)
}

export async function correctParticipantAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  await requireDeliveryManager(returnPath)
  // Only what the person changed is sent, so the correction of a colleague stays.
  const clean: Record<string, (typed: string) => string> = { full_name: tidyName, email: (typed) => typed.toLowerCase(), phone: (typed) => typed }
  const changes = Object.fromEntries(Object.entries(clean).map(([key, tidy]) => [key, tidy(value(formData, key)), value(formData, `seen_${key}`)] as const).filter(([, now, before]) => now !== before).map(([key, now]) => [key, now]))
  if (!Object.keys(changes).length) finish(returnPath, 'message', 'Nothing was changed.')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('correct_participant', { p_participant_id: value(formData, 'participant_id'), p_changes: changes, p_reason: value(formData, 'reason') })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  const result = data as { certificate: 'none' | 'reissued' | 'waiting_for_signoff'; old_number: string | null; new_number: string | null }
  finish(returnPath, 'message', result.certificate === 'reissued' ? `Details corrected. Certificate ${result.old_number} is revoked. The new certificate is ${result.new_number}. Send the new one to the participant.`
    : result.certificate === 'waiting_for_signoff' ? `Details corrected. Certificate ${result.old_number} is revoked. Ask a Manager to sign off the certificates again, then issue the new one.`
    : 'Details corrected. The reason is in the audit trail.')
}

export async function revokeCertificateAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const returnPath = sessionPath(formData, sessionId)
  const profile = await requireDeliveryManager(returnPath)
  if (profile.role !== 'administrator') finish(returnPath, 'error', 'Administrator access is required to revoke a certificate.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('revoke_certificate', {
    p_participant_id: value(formData, 'participant_id'),
    p_reason: value(formData, 'reason'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error))
  refreshSession(sessionId)
  finish(returnPath, 'message', 'Certificate revoked with an immutable audit reason.')
}

/** Checks or saves one trainer for many sessions. The database applies the rules of a single assignment to each. */
export async function bulkTrainerAction(trainerId: string, sessions: { id: string; updated_at: string }[], commit: boolean): Promise<BulkAnswer> {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageDelivery(profile.role)) return { ok: false, message: 'Operations access is required for this action.' }
  if (!Array.isArray(sessions) || sessions.length === 0) return { ok: false, message: 'Choose at least one session.' }
  if (sessions.length > BULK_LIMIT) return { ok: false, message: `Choose at most ${BULK_LIMIT} sessions at once.` }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('assign_trainer_to_sessions', {
    p_trainer_id: trainerId,
    p_sessions: sessions.map((item) => ({ id: String(item.id), updated_at: String(item.updated_at) })),
    p_commit: commit === true,
  })
  if (error) return { ok: false, message: databaseMessage(error) }
  if (commit) {
    refreshSession()
    revalidatePath('/training/assign')
  }
  return { ok: true, results: ((data ?? []) as { session_id: string; outcome: BulkOutcome; reason: string | null; note: string | null }[]).map((row) => ({ sessionId: row.session_id, outcome: row.outcome, reason: row.reason, note: row.note })) }
}
