import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/** A plain form post, so that signing out also works after the sign-in ended. */
export async function POST() {
  await (await createClient()).auth.signOut()
  return new NextResponse(null, { status: 303, headers: { location: '/login' } })
}
