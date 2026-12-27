/**
 * Campaign records and commercial attribution.
 * One rule keeps totals honest: an order belongs to the primary campaign of its lead, and to no other.
 * Later campaign contacts of the same lead count as influence and never add to a value total.
 * A lead without a campaign on record is Unattributed. Nothing is inferred from the lead's channel.
 */
export const CAMPAIGN_STATUSES = ['draft', 'planned', 'scheduled', 'active', 'paused', 'completed', 'cancelled', 'archived'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = { draft: 'Draft', planned: 'Planned', scheduled: 'Scheduled', active: 'Active', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled', archived: 'Archived' }
export const CAMPAIGN_STATUS_CLASS: Record<CampaignStatus, string> = { draft: 'draft', planned: 'pending', scheduled: 'open', active: 'active', paused: 'pending', completed: 'completed', cancelled: 'cancelled', archived: 'cancelled' }
export const OPEN_CAMPAIGN_STATUSES: CampaignStatus[] = ['draft', 'planned', 'scheduled', 'active', 'paused']

export const CAMPAIGN_CHANNELS = {
  email: 'Email marketing', linkedin: 'LinkedIn', facebook: 'Facebook', organic_search: 'Organic search', paid_search: 'Paid search', display: 'Display advertising',
  webshop: 'Webshop', website: 'Corporate website', landing_page: 'Landing pages', webinar: 'Webinars', event: 'Events', referral: 'Referrals', personal_selling: 'Personal selling', other: 'Other',
} as const
export type CampaignChannel = keyof typeof CAMPAIGN_CHANNELS

export interface Campaign {
  id: string
  campaign_number: number
  code: string
  name: string
  description: string | null
  objective: string | null
  campaign_type: string | null
  market: string | null
  business_stream: string | null
  target_audience: string | null
  channel: CampaignChannel
  owner_id: string | null
  starts_on: string | null
  ends_on: string | null
  status: CampaignStatus
  planned_budget: number | null
  actual_spend: number | null
  currency: string
  landing_url: string | null
  tracking_url: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  eloqua_ref: string | null
  salesforce_ref: string | null
  external_ref: string | null
  remarks: string | null
  version: number
  created_by: string | null
  created_at: string
  updated_by: string | null
  updated_at: string
}

export interface CampaignTouch { inquiry_id: string; campaign_id: string; touch_type: 'primary' | 'subsequent'; note: string | null; created_at: string }

export const displayCampaignNumber = (value: number) => `CMP-${String(value).padStart(5, '0')}`

export function campaignCode(raw: string): string {
  return raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim().replace(/[^A-Z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

interface Lead { id: string; status: string }
interface Quote { id: string; inquiry_id: string; status: string }
interface Order { id: string; inquiry_id: string; status: string }
interface Line { order_id: string; participant_count: number; unit_price: number; currency: string }

/** The same order statuses the management reports call committed. */
export const COMMITTED_ORDER_STATUSES = ['pending_operations', 'with_operations', 'fulfillment', 'completed']
const QUALIFIED_LEAD_STATUSES = ['qualified', 'quoted', 'won']

export interface CampaignResult {
  campaignId: string | null
  leads: number
  qualifiedLeads: number
  quotations: number
  orders: number
  /** Leads with at least one committed order. A lead with three orders counts once. */
  convertedLeads: number
  /** Committed order value by currency. Currencies are never added together. */
  bookingValue: Record<string, number>
  /** Leads this campaign reached after another campaign had already won them. Not part of any total. */
  influencedLeads: number
  influencedOrders: number
}

export interface AttributionReport {
  byCampaign: Map<string, CampaignResult>
  unattributed: CampaignResult
  /** Every committed order once: the attributed ones plus the unattributed ones. */
  totalOrders: number
}

const empty = (campaignId: string | null): CampaignResult => ({ campaignId, leads: 0, qualifiedLeads: 0, quotations: 0, orders: 0, convertedLeads: 0, bookingValue: {}, influencedLeads: 0, influencedOrders: 0 })

export function attribution(campaigns: Pick<Campaign, 'id'>[], touches: CampaignTouch[], leads: Lead[], quotations: Quote[], orders: Order[], lines: Line[]): AttributionReport {
  const byCampaign = new Map(campaigns.map((campaign) => [campaign.id, empty(campaign.id)]))
  const unattributed = empty(null)
  const primary = new Map<string, string>()
  const influence = new Map<string, Set<string>>()
  for (const touch of touches) {
    if (!byCampaign.has(touch.campaign_id)) continue
    if (touch.touch_type === 'primary') primary.set(touch.inquiry_id, touch.campaign_id)
    else influence.set(touch.inquiry_id, new Set([...(influence.get(touch.inquiry_id) ?? []), touch.campaign_id]))
  }
  const bucket = (inquiryId: string) => byCampaign.get(primary.get(inquiryId) ?? '') ?? unattributed
  const committed = orders.filter((order) => COMMITTED_ORDER_STATUSES.includes(order.status))
  const committedLeads = new Set(committed.map((order) => order.inquiry_id))
  for (const lead of leads) {
    const target = bucket(lead.id)
    target.leads += 1
    if (QUALIFIED_LEAD_STATUSES.includes(lead.status)) target.qualifiedLeads += 1
    if (committedLeads.has(lead.id)) target.convertedLeads += 1
    for (const campaignId of influence.get(lead.id) ?? []) {
      if (campaignId === primary.get(lead.id)) continue
      const other = byCampaign.get(campaignId)
      if (!other) continue
      other.influencedLeads += 1
      if (committedLeads.has(lead.id)) other.influencedOrders += committed.filter((order) => order.inquiry_id === lead.id).length
    }
  }
  for (const quotation of quotations) if (quotation.status !== 'draft') bucket(quotation.inquiry_id).quotations += 1
  const orderLead = new Map(committed.map((order) => [order.id, order.inquiry_id]))
  for (const order of committed) bucket(order.inquiry_id).orders += 1
  for (const line of lines) {
    const inquiryId = orderLead.get(line.order_id)
    if (!inquiryId) continue
    const target = bucket(inquiryId)
    target.bookingValue[line.currency] = (target.bookingValue[line.currency] ?? 0) + line.participant_count * line.unit_price
  }
  return { byCampaign, unattributed, totalOrders: committed.length }
}

export interface Ratio { value: number | null; reason: string | null }

const ratio = (value: number | null, reason: string | null = null): Ratio => ({ value, reason })

/**
 * Cost and return figures. Each needs spend on record, and a count or value in the campaign's own currency.
 * The return is booking value over spend. It is not revenue and not profit.
 */
export function campaignRatios(campaign: Pick<Campaign, 'actual_spend' | 'currency'>, result: CampaignResult): { conversion: Ratio; ordersPerLead: Ratio; costPerLead: Ratio; costPerOrder: Ratio; bookingReturn: Ratio } {
  const spend = campaign.actual_spend
  const noSpend = spend === null ? 'No actual spend on record.' : spend <= 0 ? 'Actual spend is zero.' : null
  const value = result.bookingValue[campaign.currency]
  const otherCurrencies = Object.keys(result.bookingValue).filter((currency) => currency !== campaign.currency)
  return {
    // Lead-to-customer conversion: distinct leads with a committed order over the leads of the campaign. Never above 100%.
    conversion: result.leads ? ratio(result.convertedLeads / result.leads) : ratio(null, 'No lead is linked to this campaign.'),
    // A count, not a rate: one lead with several orders lifts it above 1.
    ordersPerLead: result.leads ? ratio(result.orders / result.leads) : ratio(null, 'No lead is linked to this campaign.'),
    costPerLead: noSpend ? ratio(null, noSpend) : result.leads ? ratio((spend as number) / result.leads) : ratio(null, 'No lead is linked to this campaign.'),
    costPerOrder: noSpend ? ratio(null, noSpend) : result.orders ? ratio((spend as number) / result.orders) : ratio(null, 'No committed order is linked to this campaign.'),
    bookingReturn: noSpend ? ratio(null, noSpend)
      : value === undefined ? ratio(null, otherCurrencies.length ? `Booking value is in ${otherCurrencies.join(', ')}, spend is in ${campaign.currency}. No exchange rate is approved.` : 'No committed order value is linked to this campaign.')
      : ratio(value / (spend as number), otherCurrencies.length ? `Value in ${otherCurrencies.join(', ')} is left out. No exchange rate is approved.` : null),
  }
}
