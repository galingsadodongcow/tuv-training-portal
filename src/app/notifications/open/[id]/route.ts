import { NextResponse } from 'next/server'
import { safeTarget } from '@/features/notifications/kinds'
import { getCurrentProfile } from '@/lib/auth/profile'
import { createClient } from '@/lib/supabase/server'

/** Marks one line of the signed-in person as read and goes to its record. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const to = (path: string) => new NextResponse(null, { status: 303, headers: { location: path, 'cache-control': 'no-store' } })
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return to('/')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return to('/notifications')
  const { data } = await (await createClient()).rpc('mark_notifications_read', { p_id: id })
  return to(safeTarget(data as string | null))
}
