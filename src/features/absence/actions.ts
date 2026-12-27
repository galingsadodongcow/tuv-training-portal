'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { createClient } from '@/lib/supabase/server'

const PATH = '/absence'

function finish(kind: 'message' | 'error', text: string): never {
  revalidatePath('/', 'layout')
  redirect(`${PATH}?${new URLSearchParams({ [kind]: text })}`)
}

function explain(error: { code?: string; message: string }): string {
  if (['PGRST202', '42883'].includes(error.code ?? '')) return 'This needs a database update that is waiting.'
  // The rules of the database speak in plain words.
  if (['23514', '42501', 'P0002'].includes(error.code ?? '')) return error.message
  return 'The cover could not be saved. Try again.'
}

export async function createDelegationAction(formData: FormData) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const text = (name: string) => String(formData.get(name) ?? '').trim()
  const { error } = await (await createClient()).rpc('create_delegation', {
    p_owner: text('owner_id') || profile.id, p_delegate: text('delegate_id') || null, p_scope: text('scope'),
    p_starts: text('starts_on') || null, p_ends: text('ends_on') || null, p_reason: text('reason'),
  })
  if (error) finish('error', explain(error))
  finish('message', 'Cover saved. It ends by itself after the last day.')
}

export async function endDelegationAction(formData: FormData) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const { error } = await (await createClient()).rpc('end_delegation', { p_id: String(formData.get('id') ?? '') })
  if (error) finish('error', explain(error))
  finish('message', 'Cover ended.')
}
