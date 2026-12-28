import { describe, expect, it } from 'vitest'
import type { SurveyResponse } from '@/features/evaluations/types'
import type { SessionPnl } from '@/features/pnl/types'
import type { Inquiry } from '@/features/sales/types'
import { channelPerformance, feedbackSummary, pnlSummary } from './scorecard'

const lead = (channel: Inquiry['channel'], status: Inquiry['status']) => ({ channel, status })
const pnl = (status: SessionPnl['status'], revenue: number, cost: number, currency = 'PHP') =>
  ({ status, currency, revenue, trainer_cost: cost, venue_cost: 0, materials_cost: 0, other_cost: 0 }) as SessionPnl
const answer = (session_id: string, rating: number, recommend_score: number) =>
  ({ session_id, course_rating: rating, trainer_rating: rating, materials_rating: rating, logistics_rating: rating, recommend_score }) as SurveyResponse

describe('management scorecard', () => {
  it('counts leads and conversion for each channel', () => {
    const rows = channelPerformance([
      lead('webshop', 'won'), lead('webshop', 'lost'), lead('webshop', 'new'),
      lead('referral', 'won'), lead('social_media', 'qualified'),
    ])
    expect(rows.map((row) => row.key)).toEqual(['webshop', 'shared_mailbox', 'referral', 'social_media', 'sales_form'])
    expect(rows[0]).toMatchObject({ leads: 3, open: 1, won: 1, lost: 1, conversion: 0.5 })
    expect(rows[1]).toMatchObject({ leads: 0, conversion: null })
    expect(rows[2]).toMatchObject({ leads: 1, conversion: 1 })
    expect(rows[3]).toMatchObject({ leads: 1, open: 1, conversion: null })
  })

  it('lists older leads without a channel only when some exist', () => {
    expect(channelPerformance([lead(null, 'won')]).at(-1)).toMatchObject({ key: 'unrecorded', leads: 1 })
  })

  it('totals signed PnLs only, for each currency', () => {
    const rows = pnlSummary([
      pnl('signed', 100000, 40000), pnl('signed', 50000, 35000),
      pnl('pending_approval', 80000, 10000), pnl('draft', 70000, 10000), pnl('signed', 2000, 500, 'USD'),
    ])
    expect(rows[0]).toEqual({ currency: 'PHP', signed: 2, waiting: 1, revenue: 150000, cost: 75000, margin: 75000, marginPercent: 0.5 })
    expect(rows[1]).toMatchObject({ currency: 'USD', signed: 1, margin: 1500 })
    expect(pnlSummary([pnl('draft', 0, 0)])[0].marginPercent).toBeNull()
  })

  it('summarises survey answers across sessions', () => {
    expect(feedbackSummary([answer('s1', 5, 10), answer('s1', 4, 9), answer('s2', 3, 6)])).toMatchObject({
      responses: 3, sessions: 2, course: 4, nps: 33,
    })
    expect(feedbackSummary([])).toMatchObject({ responses: 0, course: null, nps: null })
  })
})
