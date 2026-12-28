import { addCalendarDays, sessionDateKey } from '../delivery/calendar'
import { hasIncompleteOutcome } from '../delivery/rules'
import type { DeliveryWorkspace } from '../delivery/types'
import { seatCounts } from '../marketing/workspace'
import type { SessionPnl } from '../pnl/types'
import { isOverdueInquiry, isUnassignedLead, shownQuotationStatus } from '../sales/rules'
import type { Inquiry, Quotation, SalesOrder } from '../sales/types'

export interface OverviewItem {
  label: string
  value: number
  /** Where the records behind the count are listed. Null when the role has no such list. */
  href: string | null
  /** A count above zero that needs someone. */
  attention?: boolean
}

export interface OverviewSection { key: string; title: string; note: string; items: OverviewItem[] }

/** Days ahead that "upcoming" covers on the overview. A window for reading, not a rule. */
export const OVERVIEW_WINDOW_DAYS = 30

export function salesSection(commercial: { inquiries: Inquiry[]; quotations: Quotation[]; orders: SalesOrder[] }, today: string): OverviewSection {
  const open = commercial.inquiries.filter((item) => item.status !== 'won' && item.status !== 'lost')
  return {
    key: 'sales', title: 'Sales', note: 'Counts of the records your role sees. Values are in Reports.',
    items: [
      { label: 'open leads', value: open.length, href: '/leads' },
      { label: 'leads without an owner', value: open.filter(isUnassignedLead).length, href: '/leads?owner=unassigned', attention: true },
      { label: 'follow-ups overdue', value: open.filter((item) => isOverdueInquiry(item, today)).length, href: '/leads?status=overdue&sort=follow_up&dir=asc', attention: true },
      { label: 'quotations with the customer', value: commercial.quotations.filter((item) => shownQuotationStatus(item, today) === 'sent').length, href: '/sales?tab=quotations&status=sent' },
      { label: 'quotations past their validity date', value: commercial.quotations.filter((item) => item.status === 'sent' && shownQuotationStatus(item, today) === 'expired').length, href: '/sales?tab=quotations&status=expired', attention: true },
      { label: 'discounts waiting for approval', value: commercial.quotations.filter((item) => item.approval_status === 'pending').length, href: '/sales?tab=quotations&status=pending', attention: true },
      { label: 'orders waiting for Operations', value: commercial.orders.filter((item) => item.status === 'pending_operations').length, href: '/sales?tab=orders&status=pending_operations' },
      { label: 'orders returned to Sales', value: commercial.orders.filter((item) => item.status === 'returned').length, href: '/sales?tab=orders&status=returned', attention: true },
    ],
  }
}

export function deliverySection(delivery: Pick<DeliveryWorkspace, 'sessions' | 'participants' | 'reservations'>, today: string): OverviewSection {
  const until = addCalendarDays(today, OVERVIEW_WINDOW_DAYS)
  const live = delivery.sessions.filter((item) => item.status === 'scheduled' || item.status === 'open')
  const soon = live.filter((item) => { const key = sessionDateKey(item); return key >= today && key <= until })
  const seats = seatCounts(delivery)
  const running = delivery.sessions.filter((item) => item.status === 'in_progress')
  return {
    key: 'delivery', title: 'Training delivery', note: `Sessions that start in the next ${OVERVIEW_WINDOW_DAYS} days, and sessions under way.`,
    items: [
      { label: `sessions in the next ${OVERVIEW_WINDOW_DAYS} days`, value: soon.length, href: '/training/readiness?only=open' },
      { label: 'of them below minimum seats', value: soon.filter((item) => (seats.get(item.id)?.occupied ?? 0) < item.minimum_participants).length, href: '/training/readiness?only=minimum', attention: true },
      { label: 'of them without a go or no-go decision', value: soon.filter((item) => item.go_status === 'pending').length, href: '/training/readiness?only=decision', attention: true },
      { label: 'of them without a trainer', value: soon.filter((item) => !item.trainer_id).length, href: '/training/readiness?only=trainer', attention: true },
      { label: 'sessions in progress', value: running.length, href: '/training?view=list&status=in_progress' },
      { label: 'in progress with attendance or assessment missing', value: running.filter((session) => delivery.participants.some((participant) => participant.session_id === session.id && hasIncompleteOutcome(participant))).length, href: '/training?view=list&status=in_progress', attention: true },
      { label: 'certificates ready to issue', value: delivery.participants.filter((item) => item.certificate_status === 'eligible').length, href: '/certificates?status=eligible' },
    ],
  }
}

export function financeSection(delivery: Pick<DeliveryWorkspace, 'sessions'>, pnls: Pick<SessionPnl, 'session_id' | 'status'>[]): OverviewSection {
  const status = new Map(pnls.map((item) => [item.session_id, item.status]))
  const completed = delivery.sessions.filter((item) => item.status === 'completed')
  return {
    key: 'finance', title: 'Finance', note: 'Session PnL of completed sessions. Amounts are on the PnL page and in Reports.',
    items: [
      { label: 'PnL waiting for sign-off', value: pnls.filter((item) => item.status === 'pending_approval').length, href: '/pnl', attention: true },
      { label: 'completed sessions without a signed PnL', value: completed.filter((item) => status.get(item.id) !== 'signed').length, href: '/pnl' },
      { label: 'PnL signed', value: pnls.filter((item) => item.status === 'signed').length, href: '/pnl' },
    ],
  }
}

/** Drops links to pages the role cannot open, so that a count never leads to a refusal. */
export function withAllowedLinks(sections: OverviewSection[], allowedPaths: readonly string[]): OverviewSection[] {
  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => ({ ...item, href: item.href && allowedPaths.some((path) => item.href?.split('?')[0] === path || item.href?.startsWith(`${path}/`)) ? item.href : null })),
  }))
}
