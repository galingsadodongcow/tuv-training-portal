import type { CommercialReservation, OrderLine } from '@/features/sales/types'
import type { DeliverySession } from '@/features/delivery/types'
import type { SessionPnl } from './types'

export const PNL_CURRENCY = 'PHP'

export function totalCost(pnl: SessionPnl | undefined): number | null {
  if (!pnl) return null
  const costs = [pnl.trainer_cost, pnl.venue_cost, pnl.materials_cost, pnl.other_cost]
  if (costs.some((cost) => cost === null)) return null
  return costs.reduce<number>((sum, cost) => sum + Number(cost), 0)
}

export function marginOf(pnl: SessionPnl | undefined): { amount: number; percent: number | null } | null {
  const cost = totalCost(pnl)
  if (cost === null || !pnl || pnl.revenue === null) return null
  const revenue = Number(pnl.revenue)
  return { amount: revenue - cost, percent: revenue > 0 ? ((revenue - cost) / revenue) * 100 : null }
}

// Starting figure for Sales, from confirmed seats and the private order line.
// Direct registrations have no order price, so Sales reviews the amount before confirming it.
export function suggestedRevenue(
  session: Pick<DeliverySession, 'id' | 'order_line_id'>,
  lines: OrderLine[],
  reservations: CommercialReservation[],
): number {
  const lineById = new Map(lines.filter((line) => line.currency === PNL_CURRENCY).map((line) => [line.id, line]))
  const reserved = reservations.filter((item) => item.session_id === session.id && item.status !== 'released')
  const fromReservations = reserved.reduce(
    (sum, item) => sum + item.confirmed_seats * Number(lineById.get(item.order_line_id)?.unit_price ?? 0), 0)
  if (!session.order_line_id || reserved.some((item) => item.order_line_id === session.order_line_id)) return fromReservations
  const privateLine = lineById.get(session.order_line_id)
  return fromReservations + (privateLine ? privateLine.participant_count * Number(privateLine.unit_price) : 0)
}

export function parseAmount(raw: string): number | null {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(raw)) return null
  return Number(raw)
}

export function pnlStatusLabel(pnl: SessionPnl | undefined): string {
  if (!pnl) return 'Not started'
  return { draft: 'Draft', pending_approval: 'For sign-off', returned: 'Returned', signed: 'Signed' }[pnl.status]
}
