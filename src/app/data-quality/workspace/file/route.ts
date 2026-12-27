import { currentManilaDate } from '@/features/delivery/calendar'
import { dataGaps, missingSources, WORK_FILE_INFO, workFile, workFilesFor, type WorkFile } from '@/features/quality/gaps'
import { getQualityData } from '@/features/quality/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewDataQuality } from '@/lib/permissions'

/** A work file with the records that miss a value. Read only. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewDataQuality(profile)) return new Response('Not permitted.', { status: 403 })
  const file = new URL(request.url).searchParams.get('kind') as WorkFile
  if (!(file in WORK_FILE_INFO)) return new Response('Unknown file.', { status: 404 })
  if (!workFilesFor(profile.role).includes(file)) return new Response('Not permitted.', { status: 403 })
  const { data, sources } = await getQualityData()
  if (missingSources(WORK_FILE_INFO[file].needs, sources).length) return new Response('Some records did not load, so the file would be incomplete. Try again.', { status: 503 })
  const today = currentManilaDate()
  return new Response(workFile(file, dataGaps(data, today)), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.replaceAll('_', '-')}-${today}.csv"`, 'Cache-Control': 'private, no-store' } })
}
