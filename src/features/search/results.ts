import type { Profile } from '../../types/auth'
import { canApproveDiscount, canViewBids, canViewCampaigns, canViewCustomers, canViewDelivery, canViewSales } from '../../lib/permissions'

export type SearchKind = 'customer' | 'session' | 'lead' | 'quotation' | 'order' | 'participant' | 'bid' | 'campaign' | 'marketing_request'

/** One row as the database function gives it. The database already left out what this person does not read. */
export interface SearchHit {
  kind: SearchKind
  id: string
  title: string
  detail: string | null
  status: string | null
  number: number | null
  subkind: string | null
  exact: boolean
}

export const SEARCH_LABELS: Record<SearchKind, string> = {
  customer: 'Customers', session: 'Training sessions', lead: 'Leads', quotation: 'Quotations', order: 'Orders',
  participant: 'Participants', bid: 'RFQ and RFP', campaign: 'Campaigns', marketing_request: 'Marketing requests',
}

export const SEARCH_LIMIT = 8
const PREFIX: Partial<Record<SearchKind, string>> = { session: 'SES', lead: 'INQ', quotation: 'Q', order: 'ORD', participant: 'P', campaign: 'CMP', marketing_request: 'MKT' }

export function hitNumber(hit: Pick<SearchHit, 'kind' | 'number' | 'subkind'>): string | null {
  const prefix = hit.kind === 'bid' ? (hit.subkind ?? 'RFQ').toUpperCase() : PREFIX[hit.kind]
  return hit.number === null || !prefix ? null : `${prefix}-${String(hit.number).padStart(5, '0')}`
}

export function hitHref(hit: Pick<SearchHit, 'kind' | 'id'>): string {
  switch (hit.kind) {
    case 'customer': return `/customers/${hit.id}`
    case 'session': return `/training/sessions/${hit.id}`
    case 'participant': return `/training/sessions/${hit.id}?tab=participants`
    case 'lead': return `/leads/${hit.id}`
    case 'quotation': return `/sales/quotes/${hit.id}`
    case 'order': return `/sales/orders/${hit.id}`
    case 'bid': return `/rfq/${hit.id}`
    case 'campaign': return `/marketing/campaigns/${hit.id}`
    case 'marketing_request': return `/marketing/requests/${hit.id}`
  }
}

/** A result never leads to a page that refuses the person. */
export function mayOpen(profile: Profile, kind: SearchKind): boolean {
  switch (kind) {
    case 'customer': return canViewCustomers(profile.role)
    case 'session': case 'participant': return canViewDelivery(profile.role)
    case 'quotation': return canViewSales(profile.role) || canApproveDiscount(profile)
    case 'bid': return canViewBids(profile.role)
    case 'campaign': return canViewCampaigns(profile)
    case 'lead': case 'order': case 'marketing_request': return true
  }
}

export interface SearchGroup { kind: SearchKind; label: string; hits: SearchHit[]; more: boolean }

/** Results by kind. A kind with an exact match (a number, a full name) comes first. */
export function groupHits(profile: Profile, hits: SearchHit[]): SearchGroup[] {
  const groups = (Object.keys(SEARCH_LABELS) as SearchKind[]).filter((kind) => mayOpen(profile, kind)).flatMap((kind) => {
    const own = hits.filter((hit) => hit.kind === kind)
    return own.length ? [{ kind, label: SEARCH_LABELS[kind], hits: own, more: own.length >= SEARCH_LIMIT }] : []
  })
  const exact = (group: SearchGroup) => (group.hits.some((hit) => hit.exact) ? 0 : 1)
  return groups.map((group, index) => ({ group, index })).sort((a, b) => exact(a.group) - exact(b.group) || a.index - b.index).map((item) => item.group)
}
