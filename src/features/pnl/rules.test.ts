import { describe, expect, it } from 'vitest'
import type { CommercialReservation, OrderLine } from '@/features/sales/types'
import { figuresBasis, marginOf, parseAmount, pnlStage, pnlStatusLabel, signOffGaps, suggestedRevenue, totalCost } from './rules'
import type { SessionPnl } from './types'

const pnl = { revenue: 100000, trainer_cost: 24000, venue_cost: 10000, materials_cost: 5000, other_cost: 1000 } as SessionPnl
const line = (id: string, unit_price: number, participant_count: number, currency = 'PHP') => ({ id, unit_price, participant_count, currency }) as OrderLine
const seats = (order_line_id: string, confirmed_seats: number, status = 'confirmed') => ({ session_id: 's1', order_line_id, confirmed_seats, status }) as CommercialReservation

describe('session PnL rules', () => {
  it('calculates cost and margin only when every figure exists', () => {
    expect(totalCost(pnl)).toBe(40000)
    expect(marginOf(pnl)).toEqual({ amount: 60000, percent: 60 })
    expect(totalCost({ ...pnl, venue_cost: null })).toBeNull()
    expect(marginOf({ ...pnl, revenue: null })).toBeNull()
    expect(marginOf({ ...pnl, revenue: 0 })).toEqual({ amount: -40000, percent: null })
  })

  it('suggests revenue from confirmed seats, not waitlisted or released ones', () => {
    const lines = [line('a', 15000, 10), line('b', 12000, 4)]
    expect(suggestedRevenue({ id: 's1', order_line_id: null }, lines, [seats('a', 8), seats('b', 0, 'released')])).toBe(120000)
  })

  it('counts a private order line once, with or without a reservation', () => {
    const lines = [line('a', 15000, 10)]
    expect(suggestedRevenue({ id: 's1', order_line_id: 'a' }, lines, [])).toBe(150000)
    expect(suggestedRevenue({ id: 's1', order_line_id: 'a' }, lines, [seats('a', 9)])).toBe(135000)
    expect(suggestedRevenue({ id: 's1', order_line_id: 'a' }, [line('a', 500, 10, 'USD')], [])).toBe(0)
  })

  it('accepts plain and formatted amounts with up to two decimals', () => {
    expect(parseAmount('0')).toBe(0)
    expect(parseAmount('1250.50')).toBe(1250.5)
    // Section 3E of the Wave 13 directive: an amount pasted from a spreadsheet keeps its value.
    expect(parseAmount('1,000')).toBe(1000)
    expect(parseAmount(' 1,250,000.50 ')).toBe(1250000.5)
    expect(parseAmount('PHP 12,500')).toBe(12500)
    expect(parseAmount('₱12,500.00')).toBe(12500)
    for (const raw of ['', '-1', '1,00', '1,2,3', '12,5000', '1.234', '1e5', '1 000', '12abc']) expect(parseAmount(raw)).toBeNull()
  })

  it('names the stage of a PnL from delivery and confirmations', () => {
    const none = undefined
    const forecast = { ...pnl, status: 'draft', revenue_basis: 'forecast', costs_basis: 'forecast' } as SessionPnl
    const actual = { ...pnl, status: 'pending_approval', revenue_basis: 'actual', costs_basis: 'actual' } as SessionPnl
    expect(pnlStage(none, 'scheduled')).toBe('estimated')
    expect(pnlStage(forecast, 'scheduled')).toBe('forecast')
    expect(pnlStage(forecast, 'in_progress')).toBe('forecast')
    // Delivery is over: forecast figures wait for the actual confirmation.
    expect(pnlStage(forecast, 'completed')).toBe('pending_confirmation')
    expect(pnlStage(none, 'completed')).toBe('pending_confirmation')
    expect(pnlStage(actual, 'completed')).toBe('pending_manager')
    expect(pnlStage({ ...actual, status: 'signed' }, 'completed')).toBe('approved')
    expect(pnlStage({ ...forecast, status: 'returned' }, 'completed')).toBe('returned')
    expect(pnlStatusLabel({ ...actual, status: 'signed' }, 'completed')).toBe('Approved final PnL')
    expect(pnlStatusLabel(actual, 'completed')).toBe('Pending Manager approval')
  })

  it('separates estimate, forecast and actual figures', () => {
    expect(figuresBasis(undefined)).toBe('Estimated PnL')
    expect(figuresBasis({ ...pnl, status: 'draft', revenue_basis: 'forecast', costs_basis: 'forecast' } as SessionPnl)).toBe('Forecast PnL')
    expect(figuresBasis({ ...pnl, status: 'draft', revenue_basis: 'actual', costs_basis: 'forecast' } as SessionPnl)).toBe('Forecast PnL')
    expect(figuresBasis({ ...pnl, status: 'draft', revenue_basis: 'actual', costs_basis: 'actual' } as SessionPnl)).toBe('Actual PnL')
    expect(figuresBasis({ ...pnl, status: 'signed' } as SessionPnl)).toBe('Actual PnL')
  })

  it('lists what is missing before a Manager signs', () => {
    expect(signOffGaps(undefined, 'scheduled')).toHaveLength(3)
    expect(signOffGaps({ ...pnl, status: 'draft', revenue_basis: 'actual', costs_basis: 'forecast' } as SessionPnl, 'completed')).toEqual(['Operations confirms the actual costs after delivery.'])
    expect(signOffGaps({ ...pnl, status: 'pending_approval' } as SessionPnl, 'completed')).toEqual([])
  })
})
