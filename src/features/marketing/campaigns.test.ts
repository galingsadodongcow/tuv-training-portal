import { describe, expect, it } from 'vitest'
import { attribution, campaignCode, campaignRatios, type CampaignTouch } from './campaigns'

const campaigns = [{ id: 'A' }, { id: 'B' }]
const touch = (inquiry_id: string, campaign_id: string, touch_type: 'primary' | 'subsequent'): CampaignTouch => ({ inquiry_id, campaign_id, touch_type, note: null, created_at: '2027-01-01T00:00:00Z' })
const leads = [{ id: 'L1', status: 'won' }, { id: 'L2', status: 'new' }, { id: 'L3', status: 'qualified' }, { id: 'L4', status: 'won' }]
const quotations = [{ id: 'Q1', inquiry_id: 'L1', status: 'accepted' }, { id: 'Q2', inquiry_id: 'L3', status: 'draft' }, { id: 'Q4', inquiry_id: 'L4', status: 'accepted' }]
const orders = [{ id: 'O1', inquiry_id: 'L1', status: 'with_operations' }, { id: 'O2', inquiry_id: 'L1', status: 'cancelled' }, { id: 'O4', inquiry_id: 'L4', status: 'completed' }]
const lines = [
  { order_id: 'O1', participant_count: 2, unit_price: 10_000, currency: 'PHP' }, { order_id: 'O1', participant_count: 1, unit_price: 150, currency: 'USD' },
  { order_id: 'O2', participant_count: 5, unit_price: 10_000, currency: 'PHP' }, { order_id: 'O4', participant_count: 1, unit_price: 7_000, currency: 'PHP' },
]
const touches = [touch('L1', 'A', 'primary'), touch('L1', 'B', 'subsequent'), touch('L2', 'A', 'primary'), touch('L3', 'B', 'primary')]

describe('campaign attribution', () => {
  const report = attribution(campaigns, touches, leads, quotations, orders, lines)
  const a = report.byCampaign.get('A')!
  const b = report.byCampaign.get('B')!

  it('gives an order to the primary campaign of its lead only', () => {
    expect([a.leads, a.qualifiedLeads, a.quotations, a.orders]).toEqual([2, 1, 1, 1])
    expect(a.bookingValue).toEqual({ PHP: 20_000, USD: 150 })
    expect([b.leads, b.orders, b.bookingValue]).toEqual([1, 0, {}])
  })

  it('shows later contacts as influence, outside every total', () => {
    expect([b.influencedLeads, b.influencedOrders]).toEqual([1, 1])
    expect([a.influencedLeads, a.influencedOrders]).toEqual([0, 0])
  })

  it('counts every committed order once across campaigns and unattributed', () => {
    expect(report.unattributed).toMatchObject({ leads: 1, orders: 1, bookingValue: { PHP: 7_000 } })
    expect(a.orders + b.orders + report.unattributed.orders).toBe(report.totalOrders)
    expect(report.totalOrders).toBe(2)
  })

  it('leaves cancelled orders and draft quotations out', () => {
    expect(a.bookingValue.PHP).toBe(20_000)
    expect(b.quotations).toBe(0)
  })

  it('ignores a contact of a campaign the reader is not shown', () => {
    const hidden = attribution([{ id: 'B' }], touches, leads, quotations, orders, lines)
    expect(hidden.unattributed.orders).toBe(2)
  })
})

describe('lead-to-customer conversion and orders per lead', () => {
  it('counts a lead with several orders once in the conversion, and every order in orders per lead', () => {
    const report = attribution([{ id: 'Z' }], [{ inquiry_id: 'z1', campaign_id: 'Z', touch_type: 'primary', note: null, created_at: '2027-01-01T00:00:00Z' }, { inquiry_id: 'z2', campaign_id: 'Z', touch_type: 'primary', note: null, created_at: '2027-01-01T00:00:00Z' }],
      [{ id: 'z1', status: 'won' }, { id: 'z2', status: 'new' }] as never,
      [], [{ id: 'o1', inquiry_id: 'z1', status: 'fulfillment' }, { id: 'o2', inquiry_id: 'z1', status: 'completed' }, { id: 'o3', inquiry_id: 'z1', status: 'with_operations' }, { id: 'o4', inquiry_id: 'z2', status: 'cancelled' }] as never, [])
    const result = report.byCampaign.get('Z')!
    expect(result).toMatchObject({ leads: 2, orders: 3, convertedLeads: 1 })
    const ratios = campaignRatios({ actual_spend: null, currency: 'PHP' }, result)
    expect(ratios.conversion.value).toBe(0.5)
    expect(ratios.ordersPerLead.value).toBe(1.5)
  })

  it('gives a reason in place of a figure when the campaign has no lead', () => {
    const ratios = campaignRatios({ actual_spend: null, currency: 'PHP' }, { campaignId: 'Z', leads: 0, qualifiedLeads: 0, quotations: 0, orders: 0, convertedLeads: 0, bookingValue: {}, influencedLeads: 0, influencedOrders: 0 })
    expect(ratios.conversion).toEqual({ value: null, reason: 'No lead is linked to this campaign.' })
    expect(ratios.ordersPerLead.value).toBeNull()
  })
})

describe('cost and return', () => {
  const result = attribution(campaigns, touches, leads, quotations, orders, lines).byCampaign.get('A')!
  it('needs spend on record', () => {
    expect(campaignRatios({ actual_spend: null, currency: 'PHP' }, result).costPerLead).toEqual({ value: null, reason: 'No actual spend on record.' })
    expect(campaignRatios({ actual_spend: 0, currency: 'PHP' }, result).bookingReturn.reason).toBe('Actual spend is zero.')
  })

  it('uses the campaign currency only and says what it left out', () => {
    const ratios = campaignRatios({ actual_spend: 4_000, currency: 'PHP' }, result)
    expect([ratios.costPerLead.value, ratios.costPerOrder.value, ratios.bookingReturn.value, ratios.conversion.value]).toEqual([2_000, 4_000, 5, 0.5])
    expect(ratios.bookingReturn.reason).toBe('Value in USD is left out. No exchange rate is approved.')
    expect(campaignRatios({ actual_spend: 100, currency: 'EUR' }, result).bookingReturn).toEqual({ value: null, reason: 'Booking value is in PHP, USD, spend is in EUR. No exchange rate is approved.' })
  })
})

describe('campaign code', () => {
  it('is upper case with hyphens', () => {
    expect(campaignCode(' ISO 9001 / Q1 launch ')).toBe('ISO-9001-Q1-LAUNCH')
  })
})
