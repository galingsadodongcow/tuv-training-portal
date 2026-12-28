import type { Profile } from '@/types/auth'
import { canTakeLeads } from '../../lib/permissions'
import { displayNumber, isUnassignedLead, LEAD_CHANNELS } from './rules'
import type { Inquiry } from './types'

/** Columns a lead list sorts by. */
export const LEAD_COLUMNS = ['lead', 'customer', 'owner', 'follow_up', 'status', 'priority'] as const
export type LeadColumn = (typeof LEAD_COLUMNS)[number]

/** "Sort by" on the lead list. The most urgent lead is the open one with the earliest follow-up date, so overdue ones lead. */
export const LEAD_ORDERS = [['lead.desc', 'Newest first'], ['lead.asc', 'Oldest first'], ['priority.asc', 'Most urgent first']] as const

export type LeadQuery = Record<string, string | undefined>

const CLOSED = ['won', 'lost']

/** A sales member starts on their own leads plus the ones nobody owns. Everyone else starts on all. */
export function defaultOwnerView(profile: Profile): 'desk' | 'all' {
  return canTakeLeads(profile) ? 'desk' : 'all'
}

/** The owner view in force: what the address asks for, or the default of the role. */
export function ownerView(query: LeadQuery, profile: Profile): string {
  return query.owner || defaultOwnerView(profile)
}

/** Leads per page. Fewer than other lists, since each row carries a requirement and a next step. */
export const LEAD_PAGE_SIZE = 20

export function matchesOwner(inquiry: Inquiry, view: string, profile: Profile): boolean {
  if (view === 'all') return true
  if (view === 'unassigned') return inquiry.owner_id === null
  if (view === 'mine') return inquiry.owner_id === profile.id
  if (view === 'desk') return inquiry.owner_id === profile.id || isUnassignedLead(inquiry)
  return inquiry.owner_id === view
}

/** No status asked: open leads only. "all" shows won and lost too. */
export function matchesStatus(inquiry: Inquiry, status: string | undefined): boolean {
  if (!status) return !CLOSED.includes(inquiry.status)
  return status === 'all' || inquiry.status === status
}

/** Finds a lead by its number, customer, contact person, course, channel or requirement text. */
export function matchesSearch(inquiry: Inquiry, search: string, names: { customer?: string; contact?: string; course?: string }): boolean {
  if (!search) return true
  const needle = search.toLowerCase()
  return [displayNumber('INQ', inquiry.inquiry_number), names.customer, names.contact, names.course, inquiry.requirement_summary,
    inquiry.channel ? LEAD_CHANNELS[inquiry.channel] : null, inquiry.next_action]
    .some((value) => value?.toLowerCase().includes(needle))
}
