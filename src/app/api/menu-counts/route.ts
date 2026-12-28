import { NextResponse } from 'next/server'
import type { MenuCountValues } from '@/components/MenuCounts'
import { getApprovalInbox } from '@/features/approvals/queries'
import { getUnassignedLeadCount } from '@/features/sales/listQueries'
import { getWaitingOrderCount } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canAssignLeads, canManageDelivery, canTakeLeads, canViewApprovals } from '@/lib/permissions'

/** What waits in the shared lists, for the people who clear them. A number that could not be read is left out. */
export async function GET() {
  const headers = { 'cache-control': 'no-store' }
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return NextResponse.json({ counts: {} }, { status: 403, headers })
  const [leads, orders, approvals] = await Promise.all([
    canTakeLeads(profile) || canAssignLeads(profile) ? getUnassignedLeadCount().catch(() => undefined) : undefined,
    canManageDelivery(profile.role) ? getWaitingOrderCount().catch(() => undefined) : undefined,
    canViewApprovals(profile) ? getApprovalInbox().then((inbox) => inbox.items.length, () => undefined) : undefined,
  ])
  const counts: MenuCountValues = { leads, 'order-queue': orders, approvals }
  return NextResponse.json({ counts }, { headers })
}
