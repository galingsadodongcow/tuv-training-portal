import { describe, expect, it } from 'vitest'
import {
  opensPath,
  canApproveDiscount,
  canManageDelivery,
  canManageMarketing,
  canRequestMarketing,
  canManageTraining,
  canViewCustomers,
  canViewMyWork,
  canViewOverview,
  canViewDelivery,
  canViewSales,
  canViewReporting,
  canViewAudit,
  homePath,
  startPath,
  navigationForProfile,
  navigationGroupsForProfile,
  navigationForRole,
  canAssignLeads,
  canManageLead,
  canTakeLeads,
  canConfirmCosts,
  canConfirmRevenue,
  canApproveBids,
  canSignPnl,
  canViewBids,
  canViewEvaluations,
  canViewPnl,
  capabilitiesForProfile,
} from './index'
import type { Profile } from '@/types/auth'
import * as access from './index'

describe('permissions', () => {
  it('limits catalogue writes to operations and administrators', () => {
    expect(canManageTraining('administrator')).toBe(true)
    expect(canManageTraining('operations')).toBe(true)
    expect(canManageTraining('sales')).toBe(false)
    expect(canManageTraining('manager')).toBe(false)
    expect(canManageTraining('auditor')).toBe(false)
  })

  it('uses a materially different home for each responsibility', () => {
    expect(homePath('administrator')).toBe('/administration')
    expect(homePath('operations')).toBe('/my-work')
    expect(homePath('sales')).toBe('/my-work')
    expect(homePath('manager')).toBe('/overview')
    expect(homePath('auditor')).toBe('/overview')
  })

  it('opens the chosen start page while the menu holds it, and Marketing for the Marketing capability', () => {
    const profile = (role: Profile['role'], marketing = false) => ({ id: '1', full_name: 'User', role, is_active: true, is_sales_supervisor: false, is_marketing: marketing }) as Profile
    expect(startPath(profile('administrator'))).toBe('/administration')
    expect(startPath(profile('administrator', true))).toBe('/marketing')
    expect(startPath(profile('administrator', true), '/administration')).toBe('/administration')
    expect(startPath(profile('operations'), '/training')).toBe('/training')
    // A page that left the menu, or never was in it, falls back to the page of the role.
    expect(startPath(profile('sales'), '/audit')).toBe('/my-work')
    expect(startPath(profile('sales'), 'https://elsewhere.example')).toBe('/my-work')
  })

  it('keeps role navigation small and authority-aligned', () => {
    expect(navigationForRole('sales').map((item) => item.href)).toEqual(['/my-work', '/leads', '/sales', '/rfq', '/training', '/participants', '/customers', '/marketing'])
    expect(canViewMyWork('operations')).toBe(true)
    expect(canViewMyWork('sales')).toBe(true)
    expect(canViewSales('sales')).toBe(true)
    expect(canViewSales('auditor')).toBe(false)
    expect(canViewCustomers('operations')).toBe(true)
    expect(canViewOverview('manager')).toBe(true)
    expect(canViewOverview('operations')).toBe(false)
    expect(canViewDelivery('sales')).toBe(true)
    expect(canViewDelivery('auditor')).toBe(true)
    expect(canManageDelivery('operations')).toBe(true)
    expect(canManageDelivery('sales')).toBe(false)
    expect(canViewAudit('administrator')).toBe(true)
    expect(canViewAudit('auditor')).toBe(true)
    expect(canViewAudit('manager')).toBe(false)
    expect(navigationForRole('auditor').map((item) => item.href)).toContain('/audit')
  })

  it('groups the menu without adding or dropping a page', () => {
    const profile = (role: Profile['role'], supervisor = false) => ({ id: '1', full_name: 'User', role, is_active: true, is_sales_supervisor: supervisor }) as Profile
    for (const who of [profile('administrator'), profile('operations'), profile('sales'), profile('sales', true), profile('manager'), profile('auditor')]) {
      const grouped = navigationGroupsForProfile(who).flatMap((group) => group.items.map((item) => item.href)).sort()
      expect(grouped).toEqual(navigationForProfile(who).map((item) => item.href).sort())
    }
    expect(navigationGroupsForProfile(profile('administrator')).map((group) => group.label)).toEqual(['Marketing', 'My Work', 'Sales', 'Training', 'Finance and reports', 'Setup'])
    expect(navigationGroupsForProfile(profile('operations')).map((group) => group.label)).toEqual(['My Work', 'Sales', 'Training', 'Finance and reports', 'Setup'])
    expect(navigationGroupsForProfile(profile('operations')).at(-1)?.items.map((item) => item.label)).toEqual(['Setup', 'Marketing'])
    expect(navigationGroupsForProfile(profile('sales')).map((group) => group.label)).toEqual(['My Work', 'Sales', 'Training', 'Marketing'])
    expect(navigationGroupsForProfile(profile('manager'))[0].label).toBe('Finance and reports')
    expect(navigationGroupsForProfile(profile('auditor'))[0].label).toBe('Finance and reports')
  })

  it('models Sales Supervisor as a scope rather than a sixth role', () => {
    const base = { id: '1', full_name: 'Sales user', role: 'sales', is_active: true } as Profile
    expect(canApproveDiscount({ ...base, is_sales_supervisor: false })).toBe(false)
    expect(canApproveDiscount({ ...base, is_sales_supervisor: true })).toBe(false)
    expect(canApproveDiscount({ ...base, role: 'administrator', is_sales_supervisor: false })).toBe(false)
    expect(canApproveDiscount({ ...base, role: 'manager', is_sales_supervisor: false })).toBe(true)
    expect(canViewReporting({ ...base, is_sales_supervisor: false })).toBe(false)
    expect(canViewReporting({ ...base, is_sales_supervisor: true })).toBe(true)
    expect(navigationForProfile({ ...base, is_sales_supervisor: true }).find((item) => item.area === 'overview')?.label).toBe('Team reports')
    expect(canViewReporting({ ...base, role: 'operations', is_sales_supervisor: false })).toBe(true)
  })

  it('lets any sales member take a lead and only its owner or a supervisor work on it', () => {
    const rep = { id: 'rep', full_name: 'Rep', role: 'sales', is_active: true, is_sales_supervisor: false } as Profile
    const supervisor = { ...rep, id: 'supervisor', is_sales_supervisor: true }
    expect(canTakeLeads(rep)).toBe(true)
    expect(canTakeLeads({ ...rep, role: 'operations' })).toBe(false)
    expect(canManageLead(rep, 'rep')).toBe(true)
    expect(canManageLead(rep, 'someone-else')).toBe(false)
    expect(canManageLead(rep, null)).toBe(false)
    expect(canManageLead(supervisor, 'rep')).toBe(true)
    // A cover opens the leads of that one colleague, and only for a sales member.
    expect(canManageLead({ ...rep, covers: ['away'] }, 'away')).toBe(true)
    expect(canManageLead({ ...rep, covers: ['away'] }, 'someone-else')).toBe(false)
    expect(canManageLead({ ...rep, role: 'operations', covers: ['away'] }, 'away')).toBe(false)
  })

  it('lets only administrators and sales supervisors assign leads', () => {
    const profile = (role: Profile['role'], is_sales_supervisor = false): Profile => ({ id: role, full_name: role, role, is_active: true, is_sales_supervisor })
    expect(canAssignLeads(profile('administrator'))).toBe(true)
    expect(canAssignLeads(profile('sales', true))).toBe(true)
    expect(canAssignLeads(profile('sales'))).toBe(false)
    expect(canAssignLeads(profile('operations'))).toBe(false)
    expect(canAssignLeads(profile('manager'))).toBe(false)
  })

  it('opens the approval inbox for the manager role only', () => {
    const profile = (role: Profile['role'], is_sales_supervisor = false): Profile => ({ id: role, full_name: role, role, is_active: true, is_sales_supervisor })
    for (const who of [profile('administrator'), profile('operations'), profile('sales'), profile('sales', true), profile('auditor')]) {
      expect(access.canViewApprovals(who)).toBe(false)
      expect(navigationForProfile(who).some((item) => item.area === 'approvals')).toBe(false)
    }
    expect(access.canViewApprovals(profile('manager'))).toBe(true)
    expect(navigationForProfile(profile('manager')).map((item) => item.href)).toContain('/approvals')
  })

  it('separates PnL confirmation from sign-off and hides margin from sales reps', () => {
    const profile = (role: Profile['role'], is_sales_supervisor = false): Profile => ({ id: role, full_name: role, role, is_active: true, is_sales_supervisor })
    expect(canSignPnl(profile('manager'))).toBe(true)
    expect(canSignPnl(profile('administrator'))).toBe(false)
    expect(canConfirmCosts(profile('operations'))).toBe(true)
    expect(canConfirmRevenue(profile('operations'))).toBe(false)
    expect(canConfirmRevenue(profile('sales', true))).toBe(true)
    expect(canConfirmRevenue(profile('manager'))).toBe(false)
    expect(canViewPnl(profile('sales'))).toBe(false)
    expect(navigationForProfile(profile('sales')).some((item) => item.area === 'pnl')).toBe(false)
    expect(navigationForProfile(profile('sales', true)).some((item) => item.area === 'pnl')).toBe(true)
  })

  it('keeps RFQ approval with managers and requests away from operations', () => {
    const profile = (role: Profile['role']): Profile => ({ id: role, full_name: role, role, is_active: true, is_sales_supervisor: false })
    expect(canApproveBids(profile('manager'))).toBe(true)
    expect(canApproveBids(profile('administrator'))).toBe(false)
    expect(canApproveBids(profile('sales'))).toBe(false)
    expect(canViewBids('operations')).toBe(false)
    expect(navigationForProfile(profile('operations')).some((item) => item.area === 'rfq')).toBe(false)
    expect(navigationForProfile(profile('sales')).some((item) => item.area === 'rfq')).toBe(true)
  })

  it('keeps survey answers with operations and oversight roles', () => {
    expect(canViewEvaluations('operations')).toBe(true)
    expect(canViewEvaluations('manager')).toBe(true)
    expect(canViewEvaluations('sales')).toBe(false)
    expect(navigationForRole('sales').some((item) => item.area === 'evaluations')).toBe(false)
  })

  it('lets sales and operations ask marketing, which administrators run', () => {
    expect(canManageMarketing('administrator')).toBe(true)
    expect(canManageMarketing('operations')).toBe(false)
    expect(canRequestMarketing('sales')).toBe(true)
    expect(canRequestMarketing('manager')).toBe(false)
  })

  it('describes each role with backend-aligned workflow capabilities', () => {
    const profile = (role: Profile['role'], is_sales_supervisor = false): Profile => ({ id: role, full_name: role, role, is_active: true, is_sales_supervisor })
    expect(capabilitiesForProfile(profile('administrator')).find((item) => item.area === 'Training delivery')?.access).toBe('manage')
    expect(capabilitiesForProfile(profile('operations')).find((item) => item.area === 'Sales pipeline')?.access).toBe('none')
    expect(capabilitiesForProfile(profile('sales')).find((item) => item.area === 'Training delivery')?.access).toBe('view')
    expect(capabilitiesForProfile(profile('manager')).find((item) => item.area === 'Discount exception')?.access).toBe('approve')
    expect(capabilitiesForProfile(profile('sales', true)).find((item) => item.area === 'Discount exception')?.access).toBe('none')
    expect(capabilitiesForProfile(profile('manager')).find((item) => item.area === 'Reporting')?.access).toBe('view')
    expect(capabilitiesForProfile(profile('auditor')).find((item) => item.area === 'Sales pipeline')?.access).toBe('none')
  })
})

describe('Marketing capability', () => {
  const person = (changes: Partial<Profile>): Profile => ({ id: 'p', full_name: 'Test Person', role: 'sales', is_active: true, is_sales_supervisor: false, ...changes })

  it('opens Marketing work to an administrator and to people with the capability', () => {
    expect(access.canManageMarketingAs(person({ is_marketing: true }))).toBe(true)
    expect(access.canManageMarketingAs(person({ is_marketing: false }))).toBe(false)
    expect(access.canManageMarketingAs(person({}))).toBe(false)
    expect(access.canManageMarketingAs(person({ role: 'administrator' }))).toBe(true)
    expect(access.canManageMarketingAs(person({ role: 'auditor', is_marketing: true }))).toBe(false)
    expect(access.canManageMarketingAs(person({ is_marketing: true, is_active: false }))).toBe(false)
  })

  it('shows Data quality in the menu of a sales account with the capability, and nothing else new', () => {
    const plain = access.navigationForProfile(person({})).map((item) => item.href)
    const marketer = access.navigationForProfile(person({ is_marketing: true })).map((item) => item.href)
    expect(plain).not.toContain('/data-quality')
    expect(marketer).toEqual([...plain.slice(0, plain.indexOf('/marketing')), '/data-quality', ...plain.slice(plain.indexOf('/marketing'))])
    // A supervisor keeps the supervisor pages and gets the one page more.
    const supervisor = access.navigationForProfile(person({ is_marketing: true, is_sales_supervisor: true })).map((item) => item.href)
    expect(supervisor).toContain('/pnl')
    expect(supervisor.filter((href) => href === '/data-quality')).toHaveLength(1)
    // Roles that hold the page already keep one entry.
    expect(access.navigationForProfile(person({ role: 'operations', is_marketing: true })).filter((item) => item.href === '/data-quality')).toHaveLength(1)
    expect(access.navigationGroupsForProfile(person({ is_marketing: true })).flatMap((group) => group.items).some((item) => item.href === '/data-quality')).toBe(true)
  })

  it('shows campaigns to Marketing, management and audit', () => {
    expect(access.canViewCampaigns(person({ role: 'manager' }))).toBe(true)
    expect(access.canViewCampaigns(person({ role: 'auditor' }))).toBe(true)
    expect(access.canViewCampaigns(person({ role: 'operations' }))).toBe(false)
  })

  it('adds no finance, approval or sign-off right', () => {
    const marketer = person({ is_marketing: true })
    const plain = person({})
    for (const rule of [access.canViewPnl, access.canSignPnl, access.canApproveDiscount, access.canSignCertificates, access.canApproveBids, access.canAssignLeads, access.canConfirmCosts]) {
      expect(rule(marketer)).toBe(rule(plain))
    }
    expect(access.canViewAudit(marketer.role)).toBe(access.canViewAudit(plain.role))
  })
})

describe('links a role is able to open', () => {
  const who = (role: 'sales' | 'operations' | 'auditor' | 'administrator') => ({ role, is_active: true, is_marketing: false, is_sales_supervisor: false }) as Parameters<typeof opensPath>[0]
  it('gives no link to a page that refuses the role', () => {
    expect(opensPath(who('operations'), '/customers/1')).toBe(canViewCustomers('operations'))
    expect(opensPath(who('auditor'), '/customers/1?x=1')).toBe(canViewCustomers('auditor'))
    expect(opensPath(who('sales'), '/administration?tab=trainers')).toBe(false)
    expect(opensPath(who('administrator'), '/administration?tab=trainers')).toBe(true)
    expect(opensPath(who('operations'), '/sales/orders/1')).toBe(true)
  })
})
