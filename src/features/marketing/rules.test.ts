import { describe, expect, it } from 'vitest'
import { isSellable, webshopGaps } from './rules'

const now = new Date('2026-12-26T00:00:00Z')
const session = { offering_type: 'public', publication_status: 'published', status: 'open', starts_at: '2027-01-15T01:00:00+00:00' } as const
const product = { course_id: 'c', pimcore_id: 'P1', is_live: true }
const listing = { session_id: 's', docebo_id: 'D1', is_live: true, listed_starts_at: '2027-01-15T01:00:00Z' }

describe('webshop readiness', () => {
  it('sells only future published public sessions', () => {
    expect(isSellable(session, now)).toBe(true)
    expect(isSellable({ ...session, offering_type: 'private' }, now)).toBe(false)
    expect(isSellable({ ...session, publication_status: 'draft' }, now)).toBe(false)
    expect(isSellable({ ...session, starts_at: '2026-12-01T01:00:00Z' }, now)).toBe(false)
  })

  it('lists what is missing before a session sells online', () => {
    expect(webshopGaps(session, undefined, undefined, now)).toEqual(['product', 'listing'])
    expect(webshopGaps(session, product, { ...listing, is_live: false }, now)).toEqual(['listing'])
    expect(webshopGaps(session, product, listing, now)).toEqual([])
  })

  it('flags a rescheduled session as out of date', () => {
    expect(webshopGaps({ ...session, starts_at: '2027-01-16T01:00:00Z' }, product, listing, now)).toEqual(['dates'])
  })

  it('asks to take down a cancelled or withdrawn session, but not a past one', () => {
    expect(webshopGaps({ ...session, status: 'cancelled', publication_status: 'closed' }, product, listing, now)).toEqual(['remove'])
    expect(webshopGaps({ ...session, publication_status: 'draft' }, product, listing, now)).toEqual(['remove'])
    expect(webshopGaps({ ...session, status: 'completed', starts_at: '2026-12-01T01:00:00Z' }, product, listing, now)).toEqual([])
  })
})
