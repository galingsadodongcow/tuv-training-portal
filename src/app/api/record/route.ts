import { NextResponse, type NextRequest } from 'next/server'
import { parseOpen } from '@/features/records/open'
import { readRecord } from '@/features/records/read'
import { getCurrentProfile } from '@/lib/auth/profile'

/** One record for the panel beside a list. The database decides what the signed-in person reads. */
export async function GET(request: NextRequest) {
  const headers = { 'cache-control': 'no-store' }
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return NextResponse.json({ record: null }, { status: 403, headers })
  const open = parseOpen(request.nextUrl.searchParams.get('open'))
  if (!open) return NextResponse.json({ record: null }, { status: 400, headers })
  try {
    const record = await readRecord(profile, open)
    return NextResponse.json({ record }, { status: record ? 200 : 404, headers })
  } catch {
    return NextResponse.json({ record: null }, { status: 500, headers })
  }
}
