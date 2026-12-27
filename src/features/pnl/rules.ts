import type { CommercialReservation, OrderLine } from '@/features/sales/types'
import type { DeliverySession } from '@/features/delivery/types'
import type { PnlStage, SessionPnl } from './types'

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

// "12,500.50" pasted from a spreadsheet is the same amount as "12500.50".
export function parseAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(/^(PHP|₱)\s*/i, '')
  if (!/^(\d{1,12}|\d{1,3}(,\d{3}){1,3})(\.\d{1,2})?$/.test(cleaned)) return null
  return Number(cleaned.replaceAll(',', ''))
}

/**
 * Where a session PnL stands. Before delivery the figures are an estimate (nothing entered) or a
 * forecast (entered). After delivery both teams confirm the actual figures, then a Manager signs.
 */
export function pnlStage(pnl: SessionPnl | undefined, sessionStatus: string): PnlStage {
  if (pnl?.status === 'signed') return 'approved'
  if (pnl?.status === 'pending_approval') return 'pending_manager'
  if (pnl?.status === 'returned') return 'returned'
  if (sessionStatus === 'completed') return 'pending_confirmation'
  const entered = pnl && (pnl.revenue !== null || totalCost(pnl) !== null)
  return entered ? 'forecast' : 'estimated'
}

export const PNL_STAGE_LABEL: Record<PnlStage, string> = {
  estimated: 'Estimated PnL',
  forecast: 'Forecast PnL',
  pending_confirmation: 'Pending confirmation',
  pending_manager: 'Pending Manager approval',
  returned: 'Returned',
  approved: 'Approved final PnL',
}

/** What the figures on the page are: an estimate from orders, a forecast, or actual figures after delivery. */
export function figuresBasis(pnl: SessionPnl | undefined): 'Estimated PnL' | 'Forecast PnL' | 'Actual PnL' {
  if (!pnl || (pnl.revenue === null && totalCost(pnl) === null)) return 'Estimated PnL'
  if (pnl.status === 'signed' || pnl.status === 'pending_approval') return 'Actual PnL'
  return pnl.revenue_basis === 'actual' && pnl.costs_basis === 'actual' ? 'Actual PnL' : 'Forecast PnL'
}

/** What is still missing before a Manager signs. Empty when the PnL is ready or signed. */
export function signOffGaps(pnl: SessionPnl | undefined, sessionStatus: string): string[] {
  if (pnl?.status === 'signed' || pnl?.status === 'pending_approval') return []
  const gaps: string[] = []
  if (sessionStatus !== 'completed') gaps.push('The session is not completed yet.')
  if (pnl?.revenue_basis !== 'actual') gaps.push('The Sales Supervisor confirms the actual revenue after delivery.')
  if (pnl?.costs_basis !== 'actual') gaps.push('Operations confirms the actual costs after delivery.')
  return gaps
}

export function pnlStatusLabel(pnl: SessionPnl | undefined, sessionStatus = 'scheduled'): string {
  return PNL_STAGE_LABEL[pnlStage(pnl, sessionStatus)]
}
