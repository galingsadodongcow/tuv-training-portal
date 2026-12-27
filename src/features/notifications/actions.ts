'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { createClient } from '@/lib/supabase/server'
import { EMAIL_MODES, kindsForRole, type EmailMode } from './kinds'

function finish(tab: string, kind: 'message' | 'error', text: string): never {
  revalidatePath('/', 'layout')
  redirect(`/notifications?${new URLSearchParams({ ...(tab ? { tab } : {}), [kind]: text })}`)
}

export async function markAllReadAction() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const { error } = await (await createClient()).rpc('mark_notifications_read', { p_id: null })
  finish('', error ? 'error' : 'message', error ? 'The list could not be marked as read. Try again.' : 'Everything is marked as read.')
}

export async function savePreferencesAction(formData: FormData) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const supabase = await createClient()
  const answers = await Promise.all(kindsForRole(profile.role, profile.is_marketing === true).map((kind) => {
    const email = String(formData.get(`email_${kind}`) ?? 'off')
    return supabase.rpc('set_notification_preference', { p_kind: kind, p_in_app: formData.get(`in_app_${kind}`) === 'on', p_email: email in EMAIL_MODES ? email as EmailMode : 'off' })
  }))
  if (answers.some((answer) => answer.error)) finish('settings', 'error', 'Not every choice was saved. Check the list and save again.')
  finish('settings', 'message', 'Your choices are saved.')
}

export async function prepareDigestAction() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const { data, error } = await (await createClient()).rpc('prepare_my_digest')
  if (error) finish('settings', 'error', 'The digest could not be prepared.')
  finish('settings', 'message', Number(data) ? 'The digest of today is prepared below. No email goes out.' : 'Nothing unread is set to Daily digest. No digest was prepared.')
}
