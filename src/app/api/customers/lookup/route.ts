import { searchCustomers } from '@/features/sales/customerLookup'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewReporting, canViewSales } from '@/lib/permissions'

/** Search behind the customer field of the New inquiry form and of the reports. Row security applies to every read. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewSales(profile.role) && !canViewReporting(profile)) return new Response('Not permitted.', { status: 403 })
  try {
    return Response.json(await searchCustomers(new URL(request.url).searchParams.get('q') ?? ''), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return new Response('The customers could not be searched.', { status: 500 })
  }
}
