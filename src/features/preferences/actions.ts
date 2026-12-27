'use server'

import { redirect } from 'next/navigation'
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
