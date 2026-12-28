import { isOverdueInquiry } from '../sales/rules'
import type { Inquiry, Quotation, SalesOrder } from '../sales/types'

export const CUSTOMER_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'leads', label: 'Leads and pipeline' },
  { key: 'quotations', label: 'Quotations' },
  { key: 'orders', label: 'Orders' },
  { key: 'training', label: 'Training history' },
  { key: 'activity', label: 'Activity' },
] as const
export type CustomerTab = (typeof CUSTOMER_TABS)[number]['key']

export function customerTab(raw: string | undefined): CustomerTab {
  return CUSTOMER_TABS.find((item) => item.key === raw)?.key ?? 'overview'
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Where a save on the customer page returns to: the same customer, on the tab it was sent from. */
export function customerReturnPath(customerId: string, tab: string | undefined): string {
  if (!UUID.test(customerId)) return '/customers'
  const key = customerTab(tab)
  return key === 'overview' ? `/customers/${customerId}` : `/customers/${customerId}?tab=${key}`
}

export interface AttentionItem { key: 'sap' | 'contact' | 'overdue' | 'leads' | 'quotations' | 'orders' | 'training'; count: number; label: string; tab: CustomerTab; urgent: boolean }

const OPEN_ORDER: SalesOrder['status'][] = ['draft', 'pending_operations', 'returned', 'with_operations', 'fulfillment']

/** What is open for a customer, most pressing first. Empty when nothing needs a person. */
export function customerAttention(facts: {
  sapNumber: string | null
  /** TÜV Rheinland itself holds internal training. The record needs no SAP number and no contact. */
  ownCompany?: boolean
  activeContacts: number
  inquiries: Pick<Inquiry, 'status' | 'follow_up_on'>[]
  quotations: Pick<Quotation, 'status' | 'approval_status'>[]
  orders: Pick<SalesOrder, 'status'>[]
  upcomingSessions: number
  today: string
}): AttentionItem[] {
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
  const openLeads = facts.inquiries.filter((item) => !['won', 'lost'].includes(item.status))
  const overdue = openLeads.filter((item) => isOverdueInquiry(item as Inquiry, facts.today)).length
  const waiting = facts.quotations.filter((item) => item.status === 'draft' || item.status === 'sent').length
  const openOrders = facts.orders.filter((item) => OPEN_ORDER.includes(item.status)).length
  const items: AttentionItem[] = []
  if (!facts.sapNumber && !facts.ownCompany) items.push({ key: 'sap', count: 1, label: facts.orders.length ? 'SAP number missing, with orders on file' : 'SAP number missing', tab: 'overview', urgent: facts.orders.length > 0 })
  if (facts.activeContacts === 0 && !facts.ownCompany) items.push({ key: 'contact', count: 1, label: 'No active contact', tab: 'contacts', urgent: true })
  if (overdue) items.push({ key: 'overdue', count: overdue, label: plural(overdue, 'overdue follow-up', 'overdue follow-ups'), tab: 'leads', urgent: true })
  if (openLeads.length) items.push({ key: 'leads', count: openLeads.length, label: plural(openLeads.length, 'open lead', 'open leads'), tab: 'leads', urgent: false })
  if (waiting) items.push({ key: 'quotations', count: waiting, label: plural(waiting, 'quotation waiting', 'quotations waiting'), tab: 'quotations', urgent: false })
  if (openOrders) items.push({ key: 'orders', count: openOrders, label: plural(openOrders, 'order in progress', 'orders in progress'), tab: 'orders', urgent: false })
  if (facts.upcomingSessions) items.push({ key: 'training', count: facts.upcomingSessions, label: plural(facts.upcomingSessions, 'upcoming training', 'upcoming trainings'), tab: 'training', urgent: false })
  return items
}
