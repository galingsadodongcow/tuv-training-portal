import { describe, expect, it } from 'vitest'
import type { CommercialReservation, OrderLine } from '@/features/sales/types'
import { marginOf, parseAmount, suggestedRevenue, totalCost } from './rules'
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

  it('accepts plain amounts with up to two decimals', () => {
    expect(parseAmount('0')).toBe(0)
    expect(parseAmount('1250.50')).toBe(1250.5)
    for (const raw of ['', '-1', '1,000', '1.234', '1e5']) expect(parseAmount(raw)).toBeNull()
  })
})
