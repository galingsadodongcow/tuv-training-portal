import type { Profile } from '../../types/auth'

// Absence and cover. The database holds the rule: a cover never gives more than the role of the covering person.

export const COVER_SCOPES = {
  sales: { label: 'Sales work', effect: 'The colleague works on the leads, quotations and orders of the absent person.' },
  operations: { label: 'Operations work', effect: 'Operations shares its queue already. The cover shows who watches it.' },
  approvals: { label: 'Approvals', effect: 'Each manager signs already. The cover shows who watches the inbox.' },
  marketing: { label: 'Marketing work', effect: 'Marketing shares its requests already. The cover shows who watches them.' },
} as const
export type CoverScope = keyof typeof COVER_SCOPES

/** No entry for sickness: the portal stores no health detail. */
export const COVER_REASONS = { leave: 'Leave', travel: 'Business travel', training: 'Training', other: 'Other' } as const
export type CoverReason = keyof typeof COVER_REASONS

export interface Delegation {
  id: string
  owner_id: string
  delegate_id: string
  scope: CoverScope
  starts_on: string
  ends_on: string
  reason: CoverReason
  created_by: string
  ended_at: string | null
}

export type CoverPerson = Pick<Profile, 'id' | 'full_name' | 'role' | 'is_active' | 'is_sales_supervisor' | 'is_marketing'>
export type CoverState = 'running' | 'planned' | 'ended'

export function coverState(item: Pick<Delegation, 'starts_on' | 'ends_on' | 'ended_at'>, today: string): CoverState {
  if (item.ended_at || item.ends_on < today) return 'ended'
  return item.starts_on > today ? 'planned' : 'running'
}

export function holdsScope(person: CoverPerson, scope: CoverScope): boolean {
  if (!person.is_active) return false
  switch (scope) {
    case 'sales': return person.role === 'sales'
    case 'operations': return person.role === 'operations'
    case 'approvals': return person.role === 'manager'
    case 'marketing': return person.role === 'administrator' || (person.is_marketing === true && person.role !== 'auditor')
  }
}

/** The scopes this person plans, and the absent people per scope. The own absence, or a colleague for an administrator or the Sales Supervisor. */
export function plannableOwners(profile: Profile, people: CoverPerson[], scope: CoverScope): CoverPerson[] {
  const all = profile.role === 'administrator' || (scope === 'sales' && profile.role === 'sales' && profile.is_sales_supervisor)
  return people.filter((person) => holdsScope(person, scope) && (all || person.id === profile.id))
}

export function plannableScopes(profile: Profile, people: CoverPerson[]): CoverScope[] {
  if (profile.role === 'auditor') return []
  // A scope that one person holds alone has nobody to cover it.
  return (Object.keys(COVER_SCOPES) as CoverScope[]).filter((scope) => plannableOwners(profile, people, scope).some((owner) => people.some((person) => person.id !== owner.id && holdsScope(person, scope))))
}

export function mayEnd(profile: Profile, item: Delegation): boolean {
  if (profile.role === 'auditor') return false
  return profile.role === 'administrator' || [item.owner_id, item.delegate_id, item.created_by].includes(profile.id) || (item.scope === 'sales' && profile.is_sales_supervisor)
}

/** Running first, then planned by first day, then ended by last day, newest first. */
export function sortCovers(items: Delegation[], today: string): Delegation[] {
  const rank = { running: 0, planned: 1, ended: 2 }
  return [...items].sort((a, b) => {
    const state = coverState(a, today)
    return rank[state] - rank[coverState(b, today)] || (state === 'ended' ? b.ends_on.localeCompare(a.ends_on) : a.starts_on.localeCompare(b.starts_on)) || a.id.localeCompare(b.id)
  })
}
