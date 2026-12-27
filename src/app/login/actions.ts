'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { startPath } from '@/lib/permissions'
import { ROLES, type Profile } from '@/types/auth'

export async function loginAction(formData: FormData) {
  const email = String(formData.get('email') ?? '').trim()
  const password = String(formData.get('password') ?? '')
  if (!email || !password) redirect('/login?error=Enter%20your%20email%20and%20password.')

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) redirect('/login?error=The%20email%20or%20password%20is%20incorrect.')

  // Straight to the start page of the person. A stop at the root page meant a second redirect inside the answer to this action,
  // and on a cold server that answer was sometimes cut short, which left the browser on an error page.
  // An inactive account, or a profile that did not read, still goes to the root page, which decides as before.
  const [{ data: found }, { data: chosen }] = await Promise.all([
    supabase.from('profiles').select('id, full_name, role, is_active, is_sales_supervisor, is_marketing').eq('id', data.user.id).maybeSingle(),
    supabase.from('user_preferences').select('start_page').eq('profile_id', data.user.id).maybeSingle(),
  ])
  const profile = found as Profile | null
  redirect(profile?.is_active && ROLES.includes(profile.role) ? startPath(profile, chosen?.start_page as string | null | undefined) : '/')
}

export async function logoutAction() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}

