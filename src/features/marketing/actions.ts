'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isDateKey } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketing, canRequestMarketing } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Role } from '@/types/auth'

const PATH = '/marketing'

function finish(kind: 'message' | 'error', message: string, month = ''): never {
  redirect(`${PATH}?${new URLSearchParams({ ...(month ? { month } : {}), [kind]: message })}`)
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

async function requireAccess(allowed: (role: Role) => boolean) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !allowed(profile.role)) finish('error', 'Your role does not allow this action.')
}

function done(error: { code: string; message: string } | null, message: string, month = ''): never {
  if (error) finish('error', databaseMessage(error), month)
  revalidatePath(PATH)
  revalidatePath('/my-work')
  finish('message', message, month)
}

export async function saveProductAction(formData: FormData) {
  await requireAccess(canManageMarketing)
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_course_webshop', {
    p_course_id: value(formData, 'course_id'), p_pimcore_id: value(formData, 'pimcore_id') || null, p_is_live: value(formData, 'is_live') === 'true',
  })
  done(error, 'PIMCore product saved.')
}

export async function saveListingAction(formData: FormData) {
  await requireAccess(canManageMarketing)
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_session_webshop', {
    p_session_id: value(formData, 'session_id'), p_docebo_id: value(formData, 'docebo_id') || null, p_is_live: value(formData, 'is_live') === 'true',
  })
  done(error, 'Docebo session saved.', value(formData, 'month'))
}

export async function createRequestAction(formData: FormData) {
  await requireAccess(canRequestMarketing)
  const neededBy = value(formData, 'needed_by')
  if (!isDateKey(neededBy)) finish('error', 'Choose the date you need this by.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('create_marketing_request', {
    p_kind: value(formData, 'kind'), p_title: value(formData, 'title'), p_needed_by: neededBy, p_details: value(formData, 'details') || null,
  })
  done(error, 'Request sent to Marketing.')
}

export async function transitionRequestAction(formData: FormData) {
  await requireAccess(canRequestMarketing)
  const supabase = await createClient()
  const { error } = await supabase.rpc('transition_marketing_request', {
    p_request_id: value(formData, 'request_id'), p_status: value(formData, 'status'),
    p_version: Number(value(formData, 'version')), p_note: value(formData, 'note') || null,
  })
  done(error, 'Request updated.')
}
