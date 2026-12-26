'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isDateKey } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketing, canRequestMarketing, canManageMarketingAs } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Role } from '@/types/auth'

const PATH = '/marketing'

/** Where a save returns to: the Marketing view it was sent from, with its filters. Anything else falls back to the workspace. */
function marketingReturnPath(raw: string): string {
  return raw === PATH || raw.startsWith(`${PATH}?`) ? raw : PATH
}

function finish(kind: 'message' | 'error', message: string, back = PATH): never {
  const [path, query = ''] = marketingReturnPath(back).split('?')
  const params = new URLSearchParams(query)
  params.delete('message')
  params.delete('error')
  params.set(kind, message)
  redirect(`${path}?${params}`)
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

async function requireAccess(allowed: (role: Role) => boolean, back = PATH) {
  const profile = await getCurrentProfile()
  // The Marketing capability opens the Marketing records to a person of another role. The database checks it again.
  if (!profile?.is_active || !(allowed(profile.role) || canManageMarketingAs(profile))) finish('error', 'Your role does not allow this action.', back)
}

/** After a save the open form closes. After a refusal it stays open with what was typed. */
function closed(back: string, ...keys: string[]): string {
  const [path, query = ''] = marketingReturnPath(back).split('?')
  const params = new URLSearchParams(query)
  for (const key of keys) params.delete(key)
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

function done(error: { code: string; message: string } | null, message: string, back = PATH, ...close: string[]): never {
  if (error) finish('error', databaseMessage(error), back)
  revalidatePath(PATH)
  revalidatePath('/my-work')
  finish('message', message, closed(back, ...close))
}

export async function saveProductAction(formData: FormData) {
  const back = value(formData, 'return_to')
  await requireAccess(canManageMarketing, back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_course_webshop', {
    p_course_id: value(formData, 'course_id'), p_pimcore_id: value(formData, 'pimcore_id') || null, p_is_live: value(formData, 'is_live') === 'true',
  })
  done(error, 'PIMCore product saved.', back, 'edit')
}

export async function saveListingAction(formData: FormData) {
  const back = value(formData, 'return_to')
  await requireAccess(canManageMarketing, back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_session_webshop', {
    p_session_id: value(formData, 'session_id'), p_docebo_id: value(formData, 'docebo_id') || null, p_is_live: value(formData, 'is_live') === 'true',
  })
  done(error, 'Docebo session saved.', back, 'edit')
}

export async function createRequestAction(formData: FormData) {
  const back = value(formData, 'return_to')
  await requireAccess(canRequestMarketing, back)
  const neededBy = value(formData, 'needed_by')
  if (!isDateKey(neededBy)) finish('error', 'Choose the date you need this by.', back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('create_marketing_request', {
    p_kind: value(formData, 'kind'), p_title: value(formData, 'title'), p_needed_by: neededBy, p_details: value(formData, 'details') || null,
  })
  done(error, 'Request sent to Marketing.', back, 'new')
}

export async function transitionRequestAction(formData: FormData) {
  const back = value(formData, 'return_to')
  await requireAccess(canRequestMarketing, back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('transition_marketing_request', {
    p_request_id: value(formData, 'request_id'), p_status: value(formData, 'status'),
    p_version: Number(value(formData, 'version')), p_note: value(formData, 'note') || null,
  })
  done(error, 'Request updated.', back, 'act')
}

/**
 * One form holds the queue. The pressed button names the step, the request and the version
 * the person saw: "in_progress|<id>|<version>" or "cancelled|<id>|<version>".
 */
export async function requestRowAction(formData: FormData) {
  const back = value(formData, 'return_to')
  await requireAccess(canRequestMarketing, back)
  const [status, requestId, version] = value(formData, 'step').split('|')
  if (!['in_progress', 'cancelled'].includes(status) || !requestId) finish('error', 'Choose a step for one request.', back)
  const supabase = await createClient()
  const { error } = await supabase.rpc('transition_marketing_request', { p_request_id: requestId, p_status: status, p_version: Number(version), p_note: null })
  done(error, status === 'in_progress' ? 'Request started.' : 'Request cancelled.', back)
}
