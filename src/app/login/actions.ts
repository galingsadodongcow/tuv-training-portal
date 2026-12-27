'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { homePath } from '@/lib/permissions'
import { ROLES, type Role } from '@/types/auth'

export async function loginAction(formData: FormData) {
  const email = String(formData.get('email') ?? '').trim()
  const password = String(formData.get('password') ?? '')
  if (!email || !password) redirect('/login?error=Enter%20your%20email%20and%20password.')

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) redirect('/login?error=The%20email%20or%20password%20is%20incorrect.')

  // Straight to the first workspace of the role. A stop at the root page meant a second redirect inside the answer to this action,
  // and on a cold server that answer was sometimes cut short, which left the browser on an error page.
  // An inactive account, or a profile that did not read, still goes to the root page, which decides as before.
  const { data: profile } = await supabase.from('profiles').select('role, is_active').eq('id', data.user.id).maybeSingle()
  const role = profile?.role as Role | undefined
  redirect(profile?.is_active && role && ROLES.includes(role) ? homePath(role) : '/')
}

export async function logoutAction() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}

