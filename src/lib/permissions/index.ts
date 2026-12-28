import type { Profile, Role } from '@/types/auth'

export type WorkArea = 'administration' | 'my-work' | 'leads' | 'sales' | 'customers' | 'training' | 'participants' | 'overview' | 'audit' | 'pnl' | 'rfq' | 'evaluations' | 'marketing' | 'data-quality' | 'order-queue' | 'approvals'

export interface NavigationItem {
  href: `/${string}`
  label: string
  area: WorkArea
}

export interface RoleCapability {
  area: string
  access: 'manage' | 'approve' | 'view' | 'none'
  detail: string
}

const NAVIGATION: Record<Role, NavigationItem[]> = {
  administrator: [
    { href: '/administration', label: 'Setup', area: 'administration' },
    { href: '/my-work', label: 'My Work', area: 'my-work' },
    { href: '/order-queue', label: 'Order queue', area: 'order-queue' },
    { href: '/leads', label: 'Leads', area: 'leads' },
    { href: '/training', label: 'Training calendar', area: 'training' },
    { href: '/participants', label: 'Participants & certificates', area: 'participants' },
    { href: '/evaluations', label: 'Evaluations', area: 'evaluations' },
    { href: '/sales', label: 'Quotes and orders', area: 'sales' },
    { href: '/rfq', label: 'RFQ and RFP', area: 'rfq' },
    { href: '/customers', label: 'Customers', area: 'customers' },
    { href: '/pnl', label: 'PnL', area: 'pnl' },
    { href: '/overview', label: 'Reports', area: 'overview' },
    { href: '/audit', label: 'Audit trail', area: 'audit' },
    { href: '/data-quality', label: 'Data quality', area: 'data-quality' },
    { href: '/marketing', label: 'Marketing', area: 'marketing' },
  ],
  operations: [
    { href: '/my-work', label: 'My Work', area: 'my-work' },
    { href: '/order-queue', label: 'Order queue', area: 'order-queue' },
    { href: '/leads', label: 'Leads', area: 'leads' },
    { href: '/training', label: 'Training calendar', area: 'training' },
    { href: '/participants', label: 'Participants & certificates', area: 'participants' },
    { href: '/evaluations', label: 'Evaluations', area: 'evaluations' },
    { href: '/pnl', label: 'PnL', area: 'pnl' },
    { href: '/overview', label: 'Delivery reports', area: 'overview' },
    { href: '/customers', label: 'Customers', area: 'customers' },
    { href: '/administration', label: 'Setup', area: 'administration' },
    { href: '/data-quality', label: 'Data quality', area: 'data-quality' },
    { href: '/marketing', label: 'Marketing', area: 'marketing' },
  ],
  sales: [
    { href: '/my-work', label: 'My Work', area: 'my-work' },
    { href: '/leads', label: 'Leads', area: 'leads' },
    { href: '/sales', label: 'Quotes and orders', area: 'sales' },
    { href: '/rfq', label: 'RFQ and RFP', area: 'rfq' },
    { href: '/training', label: 'Training calendar', area: 'training' },
    { href: '/participants', label: 'Participants & certificates', area: 'participants' },
    { href: '/customers', label: 'Customers', area: 'customers' },
    { href: '/marketing', label: 'Marketing', area: 'marketing' },
  ],
  manager: [
    { href: '/overview', label: 'Management reports', area: 'overview' },
    { href: '/approvals', label: 'Approvals', area: 'approvals' },
    { href: '/leads', label: 'Leads', area: 'leads' },
    { href: '/pnl', label: 'PnL', area: 'pnl' },
    { href: '/rfq', label: 'RFQ and RFP', area: 'rfq' },
    { href: '/training', label: 'Training calendar', area: 'training' },
    { href: '/participants', label: 'Participants & certificates', area: 'participants' },
    { href: '/evaluations', label: 'Evaluations', area: 'evaluations' },
    { href: '/data-quality', label: 'Data quality', area: 'data-quality' },
    { href: '/marketing', label: 'Marketing', area: 'marketing' },
  ],
  auditor: [
    { href: '/overview', label: 'Reports', area: 'overview' },
    { href: '/leads', label: 'Leads', area: 'leads' },
    { href: '/pnl', label: 'PnL', area: 'pnl' },
    { href: '/rfq', label: 'RFQ and RFP', area: 'rfq' },
    { href: '/audit', label: 'Audit trail', area: 'audit' },
    { href: '/training', label: 'Training calendar', area: 'training' },
    { href: '/participants', label: 'Participants & certificates', area: 'participants' },
    { href: '/evaluations', label: 'Evaluations', area: 'evaluations' },
    { href: '/data-quality', label: 'Data quality', area: 'data-quality' },
    { href: '/marketing', label: 'Marketing', area: 'marketing' },
  ],
}

export function canManageTraining(role: Role): boolean {
  return role === 'administrator' || role === 'operations'
}

export function canViewDelivery(role: Role): boolean {
  return ['administrator', 'operations', 'sales', 'manager', 'auditor'].includes(role)
}

export function canManageDelivery(role: Role): boolean {
  return role === 'administrator' || role === 'operations'
}

export function hasActionQueue(role: Role): boolean {
  return role === 'administrator' || role === 'operations' || role === 'sales'
}

export function navigationForRole(role: Role): NavigationItem[] {
  return NAVIGATION[role]
}

export function navigationForProfile(profile: Profile): NavigationItem[] {
  const navigation = navigationForRole(profile.role)
  if (profile.role === 'sales' && profile.is_sales_supervisor) {
    const salesIndex = navigation.findIndex((item) => item.area === 'sales')
    return withMarketingPages(profile, [...navigation.slice(0, salesIndex + 1), { href: '/overview', label: 'Team reports', area: 'overview' }, { href: '/pnl', label: 'PnL', area: 'pnl' }, ...navigation.slice(salesIndex + 1)])
  }
  return withMarketingPages(profile, navigation)
}

// The Marketing capability opens the Data quality page for its Marketing findings. The menu shows what the page allows.
function withMarketingPages(profile: Profile, navigation: NavigationItem[]): NavigationItem[] {
  if (!canViewDataQuality(profile) || navigation.some((item) => item.area === 'data-quality')) return navigation
  const marketingIndex = navigation.findIndex((item) => item.area === 'marketing')
  const entry: NavigationItem = { href: '/data-quality', label: 'Data quality', area: 'data-quality' }
  return marketingIndex < 0 ? [...navigation, entry] : [...navigation.slice(0, marketingIndex), entry, ...navigation.slice(marketingIndex)]
}

export interface NavigationGroup {
  label: string
  items: NavigationItem[]
}

const GROUP_ORDER = ['My Work', 'Sales', 'Training', 'Finance and reports', 'Setup'] as const

const AREA_GROUP: Record<WorkArea, (typeof GROUP_ORDER)[number]> = {
  'my-work': 'My Work',
  'order-queue': 'My Work',
  leads: 'Sales',
  sales: 'Sales',
  rfq: 'Sales',
  customers: 'Sales',
  training: 'Training',
  participants: 'Training',
  evaluations: 'Training',
  approvals: 'Finance and reports',
  pnl: 'Finance and reports',
  overview: 'Finance and reports',
  audit: 'Finance and reports',
  administration: 'Setup',
  'data-quality': 'Finance and reports',
  marketing: 'Setup',
}

// The menu shows the same pages as navigationForProfile, in groups. It grants nothing: pages and the database decide access.
export function navigationGroupsForProfile(profile: Profile): NavigationGroup[] {
  const items = navigationForProfile(profile)
  const leadsMarketing = profile.role === 'administrator'
  const groups: NavigationGroup[] = GROUP_ORDER
    .map((label) => ({ label: label as string, items: items.filter((item) => AREA_GROUP[item.area] === label && !(leadsMarketing && item.area === 'marketing')) }))
    .filter((group) => group.items.length > 0)
    .map((group) => group.items.every((item) => item.area === 'marketing') ? { ...group, label: 'Marketing' } : group)
  if (leadsMarketing) {
    const marketing = items.filter((item) => item.area === 'marketing')
    return marketing.length > 0 ? [{ label: 'Marketing', items: marketing }, ...groups] : groups
  }
  // The group that holds the role's home page comes first.
  const home = homePath(profile.role)
  const homeIndex = groups.findIndex((group) => group.items.some((item) => item.href === home))
  return homeIndex > 0 ? [groups[homeIndex], ...groups.slice(0, homeIndex), ...groups.slice(homeIndex + 1)] : groups
}

export function homePath(role: Role): NavigationItem['href'] {
  return NAVIGATION[role][0].href
}

/**
 * Where a person lands. A chosen start page counts while it is in the person's menu. Without a choice, a person
 * with the Marketing capability lands on Marketing, and everybody else on the first page of the role.
 */
export function startPath(profile: Profile, chosen?: string | null): NavigationItem['href'] {
  const pages = navigationForProfile(profile).map((item) => item.href)
  return pages.find((href) => href === chosen) ?? (profile.is_marketing && profile.role !== 'auditor' ? '/marketing' : homePath(profile.role))
}

/** The shared Operations queue. Operations and the Administrator act. Manager and Auditor read. */
export function canViewOrderQueue(role: Role): boolean {
  return role === 'operations' || role === 'administrator' || role === 'manager' || role === 'auditor'
}

export function canViewMyWork(role: Role): boolean {
  return role === 'administrator' || role === 'operations' || role === 'sales'
}

export function canViewSales(role: Role): boolean {
  return role === 'administrator' || role === 'sales'
}

export function canViewCustomers(role: Role): boolean {
  return role === 'administrator' || role === 'operations' || role === 'sales' || role === 'manager' || role === 'auditor'
}

export function canWriteSales(profile: Profile): boolean {
  return profile.role === 'administrator' || profile.role === 'sales'
}

export function canApproveDiscount(profile: Profile): boolean {
  return profile.role === 'manager'
}

export function canAssignLeads(profile: Profile): boolean {
  return profile.role === 'administrator' || (profile.role === 'sales' && profile.is_sales_supervisor)
}

export function canTakeLeads(profile: Profile): boolean {
  return profile.role === 'sales'
}

// Every role sees every lead. Its owner, the colleague who covers for the owner, a Sales Supervisor or an Administrator works on it.
export function canManageLead(profile: Profile, ownerId: string | null): boolean {
  return canAssignLeads(profile) || (profile.role === 'sales' && ownerId !== null && (profile.id === ownerId || (profile.covers ?? []).includes(ownerId)))
}

export function canConfirmRevenue(profile: Profile): boolean {
  return profile.role === 'administrator' || (profile.role === 'sales' && profile.is_sales_supervisor)
}

export function canConfirmCosts(profile: Profile): boolean {
  return profile.role === 'administrator' || profile.role === 'operations'
}

/** The Business Owner and the Operations Manager hold the manager role. One signature clears a sign-off. */
export function canSignCertificates(profile: Profile): boolean {
  return profile.role === 'manager'
}

export function canSignPnl(profile: Profile): boolean {
  return profile.role === 'manager'
}

export function canViewPnl(profile: Profile): boolean {
  return profile.role !== 'sales' || profile.is_sales_supervisor
}

export function canApproveBids(profile: Profile): boolean {
  return profile.role === 'manager'
}

/** The approval inbox holds the decisions of the manager role. It grants no decision: every record page keeps its own rule. */
export function canViewApprovals(profile: Profile): boolean {
  return profile.role === 'manager'
}

export function canViewBids(role: Role): boolean {
  return role !== 'operations'
}

export function canViewEvaluations(role: Role): boolean {
  return role !== 'sales'
}

export function canManageMarketing(role: Role): boolean {
  return role === 'administrator'
}

/**
 * Marketing work is open to an administrator and to anyone with the Marketing capability.
 * The capability adds Marketing work only. It gives no user administration, no finance and no approval right.
 */
export function canManageMarketingAs(profile: { role: Role; is_marketing?: boolean; is_active?: boolean }): boolean {
  if (profile.is_active === false) return false
  return profile.role === 'administrator' || (profile.is_marketing === true && profile.role !== 'auditor')
}

/** Campaign budgets and spend: Marketing, management and audit. */
export function canViewCampaigns(profile: { role: Role; is_marketing?: boolean }): boolean {
  return canManageMarketingAs(profile) || profile.role === 'manager' || profile.role === 'auditor'
}

/**
 * True when the person reads every quotation and order, so that a total over them is complete.
 * A Sales account with the Marketing capability reads only its own, and Operations only the ones handed over.
 */
export function readsEveryOrder(profile: { role: Role; is_sales_supervisor?: boolean }): boolean {
  return ['administrator', 'manager', 'auditor'].includes(profile.role) || (profile.role === 'sales' && Boolean(profile.is_sales_supervisor))
}

/** The data quality page is read only. Sales reads it only with the Marketing capability, for the Marketing findings. */
export function canViewDataQuality(profile: { role: Role; is_marketing?: boolean; is_active?: boolean }): boolean {
  return profile.role !== 'sales' || canManageMarketingAs(profile)
}

/** True when the page behind an address opens for this person. A link to any other page shows as plain text. */
export function opensPath(profile: Profile, href: string): boolean {
  const path = href.split(/[?#]/)[0]
  if (path.startsWith('/sales/orders/')) return true
  if (path.startsWith('/sales/quotes/')) return canViewSales(profile.role) || canApproveDiscount(profile)
  if (path.startsWith('/customers')) return canViewCustomers(profile.role)
  if (path.startsWith('/certificates')) return canViewDelivery(profile.role)
  return navigationForProfile(profile).some((item) => path === item.href || path.startsWith(`${item.href}/`))
}

/** The remediation register is changed by the roles that own the corrections. The auditor reads it. */
export function canManageRemediation(profile: { role: Role; is_marketing?: boolean; is_active?: boolean }): boolean {
  return canViewDataQuality(profile) && profile.role !== 'auditor'
}

export function canRequestMarketing(role: Role): boolean {
  return role === 'administrator' || role === 'operations' || role === 'sales'
}

export function canViewOverview(role: Role): boolean {
  return role === 'administrator' || role === 'manager' || role === 'auditor'
}

export function canViewAudit(role: Role): boolean {
  return role === 'administrator' || role === 'auditor'
}

export function canViewReporting(profile: Profile): boolean {
  return canViewOverview(profile.role) || profile.role === 'operations' || (profile.role === 'sales' && profile.is_sales_supervisor)
}

export function capabilitiesForProfile(profile: Profile): RoleCapability[] {
  return [
    { area: 'Training catalogue', access: canManageTraining(profile.role) ? 'manage' : 'view', detail: canManageTraining(profile.role) ? 'Create and maintain courses, prices, trainers, and venues.' : 'Use active catalogue facts in permitted workflows.' },
    { area: 'Sales pipeline', access: canWriteSales(profile) ? 'manage' : canViewSales(profile.role) ? 'view' : 'none', detail: canWriteSales(profile) ? 'Own inquiries, quotes, orders, and operations handoff.' : 'No commercial write authority.' },
    { area: 'Lead assignment', access: canAssignLeads(profile) || canTakeLeads(profile) ? 'manage' : 'view', detail: canAssignLeads(profile) ? 'Assign and reassign leads across the Sales team.' : canTakeLeads(profile) ? 'Take unassigned leads and see who owns the others.' : 'See every lead and its Sales owner.' },
    { area: 'Discount exception', access: canApproveDiscount(profile) ? 'approve' : 'none', detail: canApproveDiscount(profile) ? 'Approve or reject discounts above 10%.' : 'Cannot approve pricing exceptions.' },
    { area: 'Training delivery', access: canManageDelivery(profile.role) ? 'manage' : canViewDelivery(profile.role) ? 'view' : 'none', detail: canManageDelivery(profile.role) ? 'Schedule, register, record outcomes, and issue certificates.' : 'Read-only, database-scoped delivery evidence.' },
    { area: 'Customers', access: canViewCustomers(profile.role) ? 'view' : 'none', detail: canViewCustomers(profile.role) ? 'See customer records permitted by database scope.' : 'No customer access.' },
    { area: 'Session PnL', access: canSignPnl(profile) ? 'approve' : canConfirmRevenue(profile) || canConfirmCosts(profile) ? 'manage' : canViewPnl(profile) ? 'view' : 'none', detail: canSignPnl(profile) ? 'Sign or return session PnL.' : canConfirmCosts(profile) && canConfirmRevenue(profile) ? 'Confirm session revenue and costs.' : canConfirmCosts(profile) ? 'Confirm session costs.' : canConfirmRevenue(profile) ? 'Confirm session revenue.' : canViewPnl(profile) ? 'Read session PnL.' : 'No access to costs or margin.' },
    { area: 'RFQ and RFP', access: canApproveBids(profile) ? 'approve' : canWriteSales(profile) ? 'manage' : canViewBids(profile.role) ? 'view' : 'none', detail: canApproveBids(profile) ? 'Approve or return responses before submission.' : canWriteSales(profile) ? 'Record requests, prepare responses, and record outcomes.' : canViewBids(profile.role) ? 'Read requests and responses.' : 'No access to customer requests.' },
    { area: 'Evaluations', access: canManageDelivery(profile.role) ? 'manage' : canViewEvaluations(profile.role) ? 'view' : 'none', detail: canManageDelivery(profile.role) ? 'Run participant surveys and record session evaluations.' : canViewEvaluations(profile.role) ? 'Read survey results and evaluations.' : 'No access to survey answers.' },
    { area: 'Marketing', access: canManageMarketing(profile.role) ? 'manage' : 'view', detail: canManageMarketing(profile.role) ? 'Record webshop readiness and answer requests.' : canRequestMarketing(profile.role) ? 'See webshop readiness and send requests.' : 'See webshop readiness and requests.' },
    { area: 'Reporting', access: canViewReporting(profile) ? 'view' : 'none', detail: canViewReporting(profile) ? 'See the role-appropriate reporting scope.' : 'No management reporting access.' },
  ]
}
