import { averageRating, netPromoterScore } from '../evaluations/rules'
import type { SurveyResponse } from '../evaluations/types'
import { totalCost } from '../pnl/rules'
import type { SessionPnl } from '../pnl/types'
import { LEAD_CHANNELS } from '../sales/rules'
import type { Inquiry, LeadChannel } from '../sales/types'

export interface ChannelRow {
  key: LeadChannel | 'unrecorded'
  label: string
  leads: number
  open: number
  won: number
  lost: number
  /** Won leads divided by closed leads; null while no lead has closed. */
  conversion: number | null
}

export function channelPerformance(inquiries: Pick<Inquiry, 'channel' | 'status'>[]): ChannelRow[] {
  const keys: ChannelRow['key'][] = [...(Object.keys(LEAD_CHANNELS) as LeadChannel[]), 'unrecorded']
  return keys
    .map((key) => {
      const rows = inquiries.filter((item) => (item.channel ?? 'unrecorded') === key)
      const won = rows.filter((item) => item.status === 'won').length
      const lost = rows.filter((item) => item.status === 'lost').length
      return {
        key,
        label: key === 'unrecorded' ? 'Channel not recorded' : LEAD_CHANNELS[key],
        leads: rows.length,
        open: rows.length - won - lost,
        won,
        lost,
        conversion: won + lost ? won / (won + lost) : null,
      }
    })
    .filter((row) => row.key !== 'unrecorded' || row.leads > 0)
}

export interface PnlSummaryRow {
  currency: string
  signed: number
  waiting: number
  revenue: number
  cost: number
  margin: number
  marginPercent: number | null
}

/** Totals use signed PnLs only, grouped by currency. */
export function pnlSummary(pnls: SessionPnl[]): PnlSummaryRow[] {
  const currencies = Array.from(new Set(pnls.map((item) => item.currency))).sort()
  return currencies.map((currency) => {
    const rows = pnls.filter((item) => item.currency === currency)
    const signed = rows.filter((item) => item.status === 'signed')
    const revenue = signed.reduce((sum, item) => sum + Number(item.revenue ?? 0), 0)
    const cost = signed.reduce((sum, item) => sum + (totalCost(item) ?? 0), 0)
    return {
      currency,
      signed: signed.length,
      waiting: rows.filter((item) => item.status === 'pending_approval').length,
      revenue,
      cost,
      margin: revenue - cost,
      marginPercent: revenue > 0 ? (revenue - cost) / revenue : null,
    }
  })
}

export interface FeedbackSummary {
  responses: number
  sessions: number
  course: number | null
  trainer: number | null
  materials: number | null
  logistics: number | null
  nps: number | null
}

export function feedbackSummary(responses: SurveyResponse[]): FeedbackSummary {
  return {
    responses: responses.length,
    sessions: new Set(responses.map((item) => item.session_id)).size,
    course: averageRating(responses, 'course_rating'),
    trainer: averageRating(responses, 'trainer_rating'),
    materials: averageRating(responses, 'materials_rating'),
    logistics: averageRating(responses, 'logistics_rating'),
    nps: netPromoterScore(responses),
  }
}
