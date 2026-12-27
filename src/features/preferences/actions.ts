'use server'

import { redirect } from 'next/navigation'
import { passwordProblem } from './password'
import { getCurrentProfile } from '@/lib/auth/profile'
import { navigationForProfile } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'

const PATH = '/preferences'

function finish(kind: 'message' | 'error', text: string): never {
  redirect(`${PATH}?${new URLSearchParams({ [kind]: text })}`)
}

export async function saveStartPageAction(formData: FormData) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const wanted = String(formData.get('start_page') ?? '')
  const page = navigationForProfile(profile).find((item) => item.href === wanted)
  if (wanted && !page) finish('error', 'Your role does not open that page. Choose another one.')
  const { error } = await (await createClient()).rpc('set_start_page', { p_path: wanted })
  if (error) finish('error', ['PGRST202', '42883'].includes(error.code ?? '') ? 'This needs a database update that is waiting.' : 'The start page could not be saved.')
  finish('message', page ? `Saved. ${page.label} opens first from now on.` : 'Saved. The usual page of your role opens first.')
}

/** The current password is asked again, so an unlocked computer is not enough to take over an account. */
export async function changePasswordAction(formData: FormData) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const text = (name: string) => String(formData.get(name) ?? '')
  const problem = passwordProblem(text('current'), text('password'), text('confirmation'))
  if (problem) finish('error', problem)
  const supabase = await createClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user?.email) redirect('/login')
  const { error: refused } = await supabase.auth.signInWithPassword({ email: data.user.email, password: text('current') })
  if (refused) finish('error', refused.status === 429 ? 'Too many attempts. Wait a few minutes, then try again.' : 'The current password is not correct. The password is unchanged.')
  const { error } = await supabase.auth.updateUser({ password: text('password') })
  if (error) finish('error', error.code === 'same_password' ? 'The new password is the same as the current one.' : error.code === 'weak_password' ? 'The new password is too weak. Choose a longer one.' : 'The password could not be changed. The current one still works.')
  await supabase.auth.signOut({ scope: 'others' })
  finish('message', 'Password changed. Other devices are signed out within one hour.')
}
