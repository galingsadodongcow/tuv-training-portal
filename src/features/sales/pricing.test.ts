import { describe, expect, it } from 'vitest'
import { lineDiscount, netUnitPrice, quotationPricing } from './rules'

const line = (unit_price: number, list_price: number | null) => ({ unit_price, list_price })

describe('effective discount (Alan, 27 Dec 2026: a price below the approved list price counts as a discount)', () => {
  it('counts a lower unit price with no percent discount', () => {
    expect(lineDiscount(line(8000, 10000), 0)).toBe(20)
    expect(quotationPricing([line(8000, 10000)], 0).basis).toBe('discount_above_limit')
  })

  it('lets exactly 10% pass and stops the next cent', () => {
    expect(quotationPricing([line(9000, 10000)], 0)).toMatchObject({ effective: 10, basis: 'within_limit' })
    expect(quotationPricing([line(10000, 10000)], 10)).toMatchObject({ effective: 10, basis: 'within_limit' })
    expect(quotationPricing([line(8999.99, 10000)], 0).basis).toBe('discount_above_limit')
    expect(quotationPricing([line(10000, 10000)], 10.01).basis).toBe('discount_above_limit')
  })

  it('counts a price cut and a percent discount once, as one net price', () => {
    // 5% off the list, then 5% discount: 9,025 net, 9.75% below list.
    expect(quotationPricing([line(9500, 10000)], 5)).toMatchObject({ effective: 9.75, basis: 'within_limit' })
    // 5% off the list, then 6% discount: 8,930 net, 10.7% below list.
    expect(quotationPricing([line(9500, 10000)], 6)).toMatchObject({ effective: 10.7, basis: 'discount_above_limit' })
  })

  it('uses the worst line', () => {
    expect(quotationPricing([line(10000, 10000), line(4000, 5000)], 0)).toMatchObject({ effective: 20, basis: 'discount_above_limit' })
  })

  it('treats a price above list as no discount', () => {
    expect(quotationPricing([line(12000, 10000)], 0)).toMatchObject({ effective: 0, basis: 'within_limit' })
    expect(quotationPricing([line(12000, 10000)], 10).effective).toBe(0)
  })

  it('sends a zero price to the Manager as complimentary training', () => {
    expect(quotationPricing([line(0, 10000)], 0)).toMatchObject({ complimentary: true, basis: 'complimentary' })
    expect(quotationPricing([line(10000, 10000)], 100).basis).toBe('complimentary')
  })

  it('sends a line without an approved list price to the Manager', () => {
    expect(quotationPricing([line(5000, null)], 0)).toMatchObject({ missingReference: true, basis: 'no_list_price' })
  })

  it('rounds the net price to cents like the database', () => {
    expect(netUnitPrice(3333.33, 10)).toBe(3000)
    expect(netUnitPrice(9999.99, 10)).toBe(8999.99)
  })
})
