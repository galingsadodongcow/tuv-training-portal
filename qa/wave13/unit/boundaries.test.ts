import { describe, expect, it } from 'vitest'
import { DEFAULT_THRESHOLDS, promotionIndicators } from '../../../src/features/marketing/priority'
import { dueGroup, isBusinessDay, serviceDueDate } from '../../../src/features/marketing/sla'
import { attribution, campaignRatios } from '../../../src/features/marketing/campaigns'
import { marginOf, parseAmount, totalCost } from '../../../src/features/pnl/rules'
import { buildTrackingUrl } from '../../../src/features/marketing/tracking'

// Expected values in this file are worked out by hand from the approved rules (Marketing settings, 27 December 2026),
// one step below, at and above each limit.

describe('promotion urgency at each day limit (minimum not reached)', () => {
  const at = (days: number) => promotionIndicators({ confirmed: 3, waitlisted: 0, minimum: 8, capacity: 20, days }).urgency
  it.each([
    [61, 'scheduled'], [60, 'promotion_required'], [59, 'promotion_required'],
    [31, 'promotion_required'], [30, 'priority_promotion'], [29, 'priority_promotion'],
    [15, 'priority_promotion'], [14, 'critical_enrollment'], [13, 'critical_enrollment'],
    [8, 'critical_enrollment'], [7, 'go_no_go_review'], [6, 'go_no_go_review'], [0, 'go_no_go_review'], [-1, 'started'],
  ])('%i days before the start is %s', (days, expected) => expect(at(days)).toBe(expected))

  it('stops asking for promotion at the minimum, not one seat before', () => {
    expect(promotionIndicators({ confirmed: 7, waitlisted: 0, minimum: 8, capacity: 20, days: 10 }).urgency).toBe('critical_enrollment')
    expect(promotionIndicators({ confirmed: 8, waitlisted: 0, minimum: 8, capacity: 20, days: 10 }).urgency).toBe('minimum_achieved')
    expect(promotionIndicators({ confirmed: 7, waitlisted: 0, minimum: 8, capacity: 20, days: 10 }).needed).toBe(1)
  })
})

describe('capacity status at 80%, 90% and 100%', () => {
  const at = (confirmed: number, capacity: number) => promotionIndicators({ confirmed, waitlisted: 0, minimum: 1, capacity, days: 40 })
  it.each([
    [15, 20, 'available'], [16, 20, 'nearly_full'], [17, 20, 'nearly_full'], [18, 20, 'last_seats'], [19, 20, 'last_seats'], [20, 20, 'fully_booked'], [21, 20, 'fully_booked'],
  ])('%i of %i seats is %s', (confirmed, capacity, expected) => expect(at(confirmed, capacity).capacity).toBe(expected))

  it('never shows a percent that contradicts the status beside it', () => {
    // 35 of 44 is 79.5%. The status is "available" (below 80%), so the percent on the same line must not read 80%.
    const result = at(35, 44)
    expect(result.capacity).toBe('available')
    expect(result.why.capacity).not.toContain('(80%)')
  })
})

describe('service due dates in Philippine business days', () => {
  it.each([
    ['critical', '2026-12-28', '2026-12-28'], // Monday, same day
    ['high', '2026-12-28', '2026-12-29'],
    ['normal', '2026-12-28', '2026-12-31'],
    ['low', '2026-12-28', '2027-01-04'], // five business days across the year end, no holiday list
    ['high', '2026-12-25', '2026-12-28'], // Friday to Monday
    ['critical', '2026-12-26', '2026-12-28'], // Saturday request starts on Monday
    ['high', '2026-12-27', '2026-12-29'], // Sunday request starts on Monday, due one business day later
    ['normal', '2028-02-28', '2028-03-02'], // leap year: 29 February counts
  ] as const)('%s from %s is due %s', (priority, from, expected) => expect(serviceDueDate(priority, from)).toBe(expected))

  it('skips recorded non-working days', () => {
    const holidays = new Set(['2026-12-30', '2026-12-31', '2027-01-01'])
    expect(isBusinessDay('2026-12-30', holidays)).toBe(false)
    expect(serviceDueDate('normal', '2026-12-28', holidays)).toBe('2027-01-05')
  })

  it('groups due dates around today', () => {
    expect(dueGroup('2026-12-27', '2026-12-28')).toBe('overdue')
    expect(dueGroup('2026-12-28', '2026-12-28')).toBe('today')
    expect(dueGroup('2027-01-04', '2026-12-28')).toBe('week')
    expect(dueGroup('2027-01-05', '2026-12-28')).toBe('later')
  })
})

describe('campaign attribution against a hand count', () => {
  // Campaign A: four leads. L1 has three committed orders, L2 one draft order, L3 qualified without an order, L4 new.
  // Campaign B: one lead L5 with one committed order in USD. L6 has no campaign and one committed order.
  const lead = (id: string, status: string) => ({ id, status }) as never
  const order = (id: string, inquiry_id: string, status: string) => ({ id, inquiry_id, status }) as never
  const line = (order_id: string, participant_count: number, unit_price: number, currency = 'PHP') => ({ order_id, participant_count, unit_price, currency }) as never
  const touch = (inquiry_id: string, campaign_id: string, touch_type: 'primary' | 'subsequent' = 'primary') => ({ inquiry_id, campaign_id, touch_type, note: null, created_at: '2027-01-01' })
  const report = attribution(
    [{ id: 'A' }, { id: 'B' }],
    [touch('L1', 'A'), touch('L2', 'A'), touch('L3', 'A'), touch('L4', 'A'), touch('L5', 'B'), touch('L1', 'B', 'subsequent')],
    [lead('L1', 'won'), lead('L2', 'quoted'), lead('L3', 'qualified'), lead('L4', 'new'), lead('L5', 'won'), lead('L6', 'won')],
    [{ inquiry_id: 'L1', status: 'accepted' }, { inquiry_id: 'L2', status: 'sent' }, { inquiry_id: 'L3', status: 'draft' }] as never,
    [order('O1', 'L1', 'completed'), order('O2', 'L1', 'with_operations'), order('O3', 'L1', 'pending_operations'), order('O4', 'L2', 'draft'), order('O5', 'L5', 'fulfillment'), order('O6', 'L6', 'completed'), order('O7', 'L1', 'cancelled')],
    [line('O1', 10, 15000), line('O2', 5, 12000), line('O3', 2, 13500), line('O4', 4, 10000), line('O5', 3, 500, 'USD'), line('O6', 1, 9000), line('O7', 9, 9999)],
  )
  const a = report.byCampaign.get('A')!
  const b = report.byCampaign.get('B')!

  it('counts leads, qualified leads, quotations and orders of campaign A', () => {
    expect(a.leads).toBe(4)
    expect(a.qualifiedLeads).toBe(3)
    expect(a.quotations).toBe(2)
    expect(a.orders).toBe(3)
    expect(a.convertedLeads).toBe(1)
    expect(a.bookingValue).toEqual({ PHP: 10 * 15000 + 5 * 12000 + 2 * 13500 })
  })
  it('keeps conversion at one lead in four although the lead placed three orders', () => {
    const ratios = campaignRatios({ actual_spend: 23700, currency: 'PHP' }, a)
    expect(ratios.conversion.value).toBe(0.25)
    expect(ratios.ordersPerLead.value).toBe(0.75)
    expect(ratios.costPerLead.value).toBe(5925)
    expect(ratios.costPerOrder.value).toBe(7900)
    expect(ratios.bookingReturn.value).toBe(10)
  })
  it('never adds USD to PHP and credits influence apart from the totals', () => {
    expect(b.bookingValue).toEqual({ USD: 1500 })
    expect(campaignRatios({ actual_spend: 1000, currency: 'PHP' }, b).bookingReturn.value).toBeNull()
    expect(b.influencedLeads).toBe(1)
    expect(b.orders).toBe(1)
    expect(report.unattributed.orders).toBe(1)
    expect(report.totalOrders).toBe(5)
    expect(a.orders + b.orders + report.unattributed.orders).toBe(report.totalOrders)
  })
})

describe('session PnL figures', () => {
  const pnl = (revenue: number | null, costs: (number | null)[]) => ({ revenue, trainer_cost: costs[0], venue_cost: costs[1], materials_cost: costs[2], other_cost: costs[3] }) as never
  it('margin of 162,000 less 55,500 is 106,500 or 65.74%', () => {
    expect(totalCost(pnl(162000, [40000, 9000, 6500, 0]))).toBe(55500)
    const margin = marginOf(pnl(162000, [40000, 9000, 6500, 0]))!
    expect(margin.amount).toBe(106500)
    expect(margin.percent).toBeCloseTo(65.7407, 3)
  })
  it('shows a loss as a negative margin and no percent on zero revenue', () => {
    expect(marginOf(pnl(10000, [9000, 2000, 0, 0]))!.amount).toBe(-1000)
    expect(marginOf(pnl(0, [100, 0, 0, 0]))!.percent).toBeNull()
    expect(marginOf(pnl(162000, [40000, null, 6500, 0]))).toBeNull()
  })
  it('reads an amount pasted from Excel with thousands separators', () => {
    // People copy 162,000.00 from a spreadsheet. The field should take it or the form should strip the commas first.
    expect(parseAmount('162,000.00')).toBe(162000)
  })
  it('refuses negative and malformed amounts', () => {
    expect(parseAmount('-1')).toBeNull()
    expect(parseAmount('1e5')).toBeNull()
    expect(parseAmount('12.345')).toBeNull()
    expect(parseAmount('0')).toBe(0)
  })
})

describe('tracking address', () => {
  it('builds one address with encoded values and keeps existing parameters', () => {
    const result = buildTrackingUrl('https://academy-ph.tuv.com/course?ref=1', { utm_source: 'linkedin', utm_medium: 'paid social', utm_campaign: 'ISO 9001 Q1/2027' })
    expect(result.errors).toEqual([])
    const url = new URL(result.url!)
    expect(url.searchParams.get('ref')).toBe('1')
    expect(url.searchParams.get('utm_source')).toBe('linkedin')
    expect([...url.searchParams.keys()].filter((key) => key === 'utm_source')).toHaveLength(1)
  })
  it('refuses an address that is not https', () => {
    expect(buildTrackingUrl('http://academy-ph.tuv.com/course', { utm_source: 'x', utm_medium: 'y', utm_campaign: 'z' }).url).toBeNull()
    expect(buildTrackingUrl('javascript:alert(1)', { utm_source: 'x', utm_medium: 'y', utm_campaign: 'z' }).url).toBeNull()
  })
})
void DEFAULT_THRESHOLDS
