'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isDateKey } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { integerInRange, isSurveyToken } from './rules'
import type { SurveyLinksState } from './surveyLinks'

function finish(path: string, kind: 'message' | 'error', message: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(message)}`)
}

function value(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function databaseMessage(error: { code: string; message: string }): string {
  if (error.message.includes('violates check constraint')) return 'Check the text length and try again.'
  if (['23514', 'P0002'].includes(error.code)) return error.message.split('\n')[0]
  if (error.code === '42501') return 'Your role does not allow this action.'
  return 'The change could not be saved.'
}

async function requireOperations(path: string) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageDelivery(profile.role)) finish(path, 'error', 'Your role does not allow this action.')
}

function refresh(path: string) {
  for (const target of ['/evaluations', '/my-work', path]) revalidatePath(target)
}

export async function setSurveyAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const path = `/evaluations/${sessionId}`
  await requireOperations(path)
  const action = value(formData, 'survey_action')
  const closesOn = value(formData, 'closes_on')
  if (action === 'open' && !isDateKey(closesOn)) finish(path, 'error', 'Choose a closing date.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_session_survey', {
    p_session_id: sessionId, p_action: action, p_closes_on: action === 'open' ? closesOn : null,
  })
  if (error) finish(path, 'error', databaseMessage(error))
  refresh(path)
  finish(path, 'message', action === 'open' ? 'Survey open. Make the links next.' : 'Survey closed.')
}

/** Makes the missing links of a session, or a new link for one person. The links come back once and are not stored. */
export async function surveyLinksAction(_state: SurveyLinksState, formData: FormData): Promise<SurveyLinksState> {
  const sessionId = value(formData, 'session_id')
  const participantId = value(formData, 'participant_id')
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageDelivery(profile.role)) return { links: [], message: null, error: 'Your role does not allow this action.' }
  const supabase = await createClient()
  if (participantId) {
    const { data, error } = await supabase.rpc('replace_survey_link', { p_participant_id: participantId })
    if (error) return { links: [], message: null, error: databaseMessage(error) }
    revalidatePath(`/evaluations/${sessionId}`)
    return { links: [{ participantId, token: String(data) }], message: 'New link made. The earlier link stopped working.', error: null }
  }
  const { data, error } = await supabase.rpc('issue_survey_links', { p_session_id: sessionId })
  if (error) return { links: [], message: null, error: databaseMessage(error) }
  const links = ((data ?? []) as { participant_id: string; token: string }[]).map((row) => ({ participantId: row.participant_id, token: row.token }))
  revalidatePath(`/evaluations/${sessionId}`)
  return { links, message: `${links.length} link${links.length === 1 ? '' : 's'} made. Copy them now: the portal does not show them again.`, error: null }
}

export async function completeEvaluationAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const path = `/evaluations/${sessionId}`
  await requireOperations(path)
  const supabase = await createClient()
  const { error } = await supabase.rpc('complete_session_evaluation', {
    p_session_id: sessionId, p_summary: value(formData, 'summary'), p_follow_up: value(formData, 'follow_up') || null,
  })
  if (error) finish(path, 'error', databaseMessage(error))
  refresh(path)
  finish(path, 'message', 'Evaluation completed.')
}

// Open to visitors without an account. The database checks the link, its single use, and the dates.
export async function submitSurveyAction(formData: FormData) {
  const token = value(formData, 'token')
  if (!isSurveyToken(token)) redirect('/login')
  const path = `/survey/${token}`
  const [course, trainer, materials, logistics] = ['course_rating', 'trainer_rating', 'materials_rating', 'logistics_rating']
    .map((key) => integerInRange(value(formData, key), 1, 5))
  const recommend = integerInRange(value(formData, 'recommend_score'), 0, 10)
  if ([course, trainer, materials, logistics, recommend].includes(null)) finish(path, 'error', 'Answer every rating question.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('submit_survey_response', {
    p_token: token, p_course: course, p_trainer: trainer, p_materials: materials, p_logistics: logistics,
    p_recommend: recommend, p_liked: value(formData, 'liked') || null, p_improve: value(formData, 'improve') || null,
  })
  if (error) finish(path, 'error', databaseMessage(error))
  redirect(`${path}?sent=1`)
}
