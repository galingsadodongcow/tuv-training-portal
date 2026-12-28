import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import { currentManilaDate, isDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { toCsv } from '@/features/exports/csv'
import { getWebshopFacts } from '@/features/readiness/queries'
import { AREA_LABELS, matchesReadiness, READINESS_LABELS, READINESS_WINDOWS, readinessRows, orderReadiness, type ReadinessArea } from '@/features/readiness/readiness'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewDelivery } from '@/lib/permissions'

/** The readiness list as a file, with the period, filters and order of the page. Read only. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewDelivery(profile.role)) return new Response('Not permitted.', { status: 403 })
  const params = new URL(request.url).searchParams
  const text = (key: string) => params.get(key) ?? undefined
  const [delivery, webshop] = await Promise.all([getDeliveryWorkspace(), getWebshopFacts()])
  const today = currentManilaDate()
  const within = READINESS_WINDOWS.includes(Number(text('within')) as (typeof READINESS_WINDOWS)[number]) ? Number(text('within')) : 30
  const rows = orderReadiness(readinessRows(delivery, webshop.facts, today, (await getMarketingSettings()).thresholds, webshop.known).filter((row) => matchesReadiness(row, {
    within, from: isDateKey(text('from')) ? text('from') : undefined, to: isDateKey(text('to')) ? text('to') : undefined,
    cls: text('cls'), area: text('area'), owner: text('owner'), offering: text('offering'), search: text('q'), only: text('only'),
  })), { sort: text('sort'), dir: text('dir') })
  const area = (row: (typeof rows)[number], key: ReadinessArea) => row.reasons.filter((reason) => reason.area === key).map((reason) => `${READINESS_LABELS[reason.level]}: ${reason.text}`).join(' ')
  const csv = toCsv(rows, [
    { header: 'Session', value: (row) => row.number },
    { header: 'Course code', value: (row) => row.code },
    { header: 'Course', value: (row) => row.title },
    { header: 'Offering', value: (row) => row.session.offering_type },
    { header: 'Start date', value: (row) => row.dateKey },
    { header: 'Days to start', value: (row) => row.days },
    { header: 'Trainer', value: (row) => row.trainer },
    { header: 'Venue', value: (row) => row.venue },
    { header: 'Confirmed seats', value: (row) => row.confirmed },
    { header: 'Minimum', value: (row) => row.minimum },
    { header: 'Capacity', value: (row) => row.capacity },
    { header: 'Readiness', value: (row) => READINESS_LABELS[row.cls] },
    { header: 'Summary', value: (row) => row.summary },
    ...(Object.keys(AREA_LABELS) as ReadinessArea[]).map((key) => ({ header: AREA_LABELS[key], value: (row: (typeof rows)[number]) => area(row, key) })),
    { header: 'Webshop check', value: () => (webshop.known.listings ? 'Evaluated' : 'Not evaluated') },
  ])
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="training-readiness-${today}.csv"`, 'Cache-Control': 'private, no-store' } })
}
