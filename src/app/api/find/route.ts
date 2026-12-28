import { NextResponse, type NextRequest } from 'next/server'
import { jumpPages, jumpRecords } from '@/features/search/jump'
import { searchPortal } from '@/features/search/queries'
import { getCurrentProfile } from '@/lib/auth/profile'

/**
 * The lines under the search field. Without words: the pages of this person, read once when the field gets the focus.
 * With words: the best records. The database leaves out what the person does not read.
 */
export async function GET(request: NextRequest) {
  const headers = { 'cache-control': 'no-store' }
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return NextResponse.json({ items: [] }, { status: 403, headers })
  const words = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 80)
  if (!words) return NextResponse.json({ items: jumpPages(profile) }, { headers })
  const answer = words.length < 2 ? null : await searchPortal(words)
  if (answer && answer.state !== 'ok') return NextResponse.json({ items: [] }, { status: 503, headers })
  return NextResponse.json({ items: answer ? jumpRecords(profile, answer.hits) : [] }, { headers })
}
