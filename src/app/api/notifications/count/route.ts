import { NextResponse } from 'next/server'
import { getUnreadCount } from '@/features/notifications/queries'
import { getCurrentProfile } from '@/lib/auth/profile'

/** The number on the bell, for the signed-in person only. Null when it could not be read. */
export async function GET() {
  const headers = { 'cache-control': 'no-store' }
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return NextResponse.json({ count: null }, { status: 403, headers })
  return NextResponse.json({ count: await getUnreadCount().catch(() => null) }, { headers })
}
