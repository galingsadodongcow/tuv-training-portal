import type { Profile } from '../../types/auth'
import { canManageTraining, canRequestMarketing, canViewApprovals, canViewDelivery, canViewSales, canWriteSales, navigationGroupsForProfile } from '../../lib/permissions'
import { hiddenMarketingPages } from '../marketing/access'
import { MARKETING_GROUPS } from '../marketing/MarketingNav'
import { SETUP_TABS } from '../training/setup'
import type { JumpItem } from './match'
import { groupHits, hitHref, hitNumber, SEARCH_LABELS, type SearchHit } from './results'

/** The pages and tasks this person reaches from the search field. The menu decides which areas are in it. */
export function jumpPages(profile: Profile): JumpItem[] {
  const groups = navigationGroupsForProfile(profile)
  const menu = groups.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })))
  const has = (area: string) => menu.some((item) => item.area === area)
  const items: JumpItem[] = []
  const add = (when: boolean, label: string, detail: string, href: string, words?: string) => { if (when) items.push({ label, detail, href, words }) }

  add(canWriteSales(profile), 'New inquiry', 'Task', '/sales?new=1', 'lead add create record')
  add(canWriteSales(profile), 'New customer', 'Task', '/customers?new=1', 'company add create')
  add(canWriteSales(profile), 'Import Outlook email', 'Task', '/leads/import', 'webshop order enquiry upload')
  add(canWriteSales(profile), 'New RFQ or RFP', 'Task', '/rfq?new=1', 'bid tender add create')
  add(canManageTraining(profile.role), 'New session', 'Task', '/training#catalogue-session-title', 'training public internal add create schedule')
  add(canManageTraining(profile.role), 'Assign trainers', 'Task', '/training/assign', 'trainer sessions')
  add(canRequestMarketing(profile.role), 'New Marketing request', 'Task', '/marketing/requests?new=1', 'ask marketing add create')

  for (const item of menu) add(item.area !== 'marketing' && item.area !== 'administration', item.label, item.group === item.label ? 'Menu' : item.group, item.href)
  add(canViewSales(profile.role), 'Pipeline', 'Quotes and orders', '/sales', 'sales open leads')
  add(canViewSales(profile.role), 'Quotations', 'Quotes and orders', '/sales?tab=quotations', 'offers price quote')
  add(canViewSales(profile.role), 'Orders', 'Quotes and orders', '/sales?tab=orders')
  add(canViewApprovals(profile), 'Price approvals', 'Approvals', '/approvals?kind=discount', 'discount quotation')
  add(canViewDelivery(profile.role), 'Certificate register', 'Training', '/certificates', 'certificates number')
  add(canViewDelivery(profile.role), 'Session readiness', 'Training', '/training/readiness', 'trainer venue seats missing')
  add(canViewDelivery(profile.role), 'Session list', 'Training calendar', '/training?view=list', 'all sessions')
  add(has('overview') && profile.role !== 'operations' && profile.role !== 'sales', 'Report figures', 'Finance and reports', '/overview?tab=reports', 'reports dashboard revenue simulation')
  if (has('administration')) {
    for (const tab of SETUP_TABS) {
      if (tab.key === 'users' && profile.role !== 'administrator') continue
      for (const view of tab.views) add(true, view.label, 'Setup', `/administration?tab=${tab.key}&view=${view.key}`, tab.label)
    }
    add(true, 'Setup imports', 'Setup', '/administration/imports', 'import file template csv')
  }
  if (has('marketing')) {
    const hidden = hiddenMarketingPages(profile)
    for (const group of MARKETING_GROUPS) for (const page of group.pages) if (!hidden.includes(page.key)) add(true, page.key === 'overview' ? 'Marketing' : page.label, page.key === 'overview' ? 'Setup' : 'Marketing', page.key === 'queue' ? '/marketing/requests' : page.href, `${page.label} marketing`)
  }
  add(true, 'Notifications', 'Your account', '/notifications', 'bell messages')
  add(true, 'Your preferences', 'Your account', '/preferences', 'settings cover absence password')
  return items
}

const ONE: Record<SearchHit['kind'], string> = {
  customer: 'Customer', session: 'Session', lead: 'Lead', quotation: 'Quotation', order: 'Order', participant: 'Participant', bid: 'RFQ or RFP', campaign: 'Campaign', marketing_request: 'Marketing request',
}

/** The best records for the line under the search field: exact matches first, then one of each kind in turn. */
export function jumpRecords(profile: Profile, hits: SearchHit[], limit = 6): JumpItem[] {
  const groups = groupHits(profile, hits).map((group) => [...group.hits].sort((a, b) => Number(b.exact) - Number(a.exact)))
  const exact = groups.flatMap((group) => group.filter((hit) => hit.exact))
  const rest = groups.map((group) => group.filter((hit) => !hit.exact))
  const turns = Array.from({ length: Math.max(0, ...rest.map((group) => group.length)) }, (_, turn) => rest.flatMap((group) => group[turn] ? [group[turn]] : [])).flat()
  return [...exact, ...turns].slice(0, limit).map((hit) => {
    const number = hitNumber(hit)
    return { label: number ? `${number} · ${hit.title}` : hit.title, detail: [ONE[hit.kind] ?? SEARCH_LABELS[hit.kind], hit.status?.replaceAll('_', ' ')].filter(Boolean).join(', '), href: hitHref(hit) }
  })
}
