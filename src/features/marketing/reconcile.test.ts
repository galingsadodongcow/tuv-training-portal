import { describe, expect, it } from 'vitest'
import { reconciliationClass, verificationState, type ReconciliationInput, type VerificationInput } from './reconcile'

const record = (changes: Partial<VerificationInput> = {}): VerificationInput => ({ sellable: true, externalId: 'D-1', live: true, lastVerifiedOn: '2026-12-27', method: 'manual', discrepancyOpen: false, datesDiffer: false, removal: false, days: 40, ...changes })
const state = (changes: Partial<VerificationInput>, today = '2026-12-27') => verificationState(record(changes), today).state

describe('verification state', () => {
  it('never says verified without a check on record', () => {
    expect(state({ lastVerifiedOn: null, method: null })).toBe('recorded_published')
    expect(state({ method: null })).toBe('recorded_published')
  })

  it('tells a person check from an export file', () => {
    expect(state({})).toBe('manually_verified')
    expect(state({ method: 'external' })).toBe('externally_verified')
  })

  it('is overdue daily for sessions that start within 14 days, weekly for others, monthly for products', () => {
    expect(state({ days: 10, lastVerifiedOn: '2026-12-26' })).toBe('verification_overdue')
    expect(state({ days: 10, lastVerifiedOn: '2026-12-27' })).toBe('manually_verified')
    expect(state({ days: 40, lastVerifiedOn: '2026-12-21' })).toBe('manually_verified')
    expect(state({ days: 40, lastVerifiedOn: '2026-12-20' })).toBe('verification_overdue')
    expect(state({ days: null, lastVerifiedOn: '2026-11-28' })).toBe('manually_verified')
    expect(state({ days: null, lastVerifiedOn: '2026-11-27' })).toBe('verification_overdue')
  })

  it('puts work before the verified states', () => {
    expect(state({ removal: true, sellable: false })).toBe('removal_required')
    expect(state({ discrepancyOpen: true })).toBe('publication_discrepancy')
    expect(state({ datesDiffer: true })).toBe('publication_discrepancy')
    expect(state({ externalId: null, live: false })).toBe('missing_reference')
    expect(state({ live: false })).toBe('pending_publication')
    expect(state({ sellable: false })).toBe('not_applicable')
  })
})

const session = (changes: Partial<ReconciliationInput> = {}): ReconciliationInput => ({ offering: 'public', status: 'scheduled', publication: 'published', started: false, externalId: null, live: false, discrepancyOpen: false, datesDiffer: false, unmatchedImport: false, ...changes })

describe('reconciliation class', () => {
  it('counts a missing listing only for a public, published, coming session', () => {
    expect(reconciliationClass(session())).toBe('missing_listing')
    expect(reconciliationClass(session({ offering: 'private' }))).toBe('private')
    expect(reconciliationClass(session({ offering: 'internal' }))).toBe('internal')
    expect(reconciliationClass(session({ publication: 'draft' }))).toBe('unpublished_public')
    expect(reconciliationClass(session({ status: 'cancelled' }))).toBe('cancelled')
    expect(reconciliationClass(session({ status: 'completed' }))).toBe('completed')
    expect(reconciliationClass(session({ started: true, status: 'in_progress' }))).toBe('completed')
  })

  it('follows the record of the listing', () => {
    expect(reconciliationClass(session({ externalId: 'D-1', live: true }))).toBe('published_public')
    expect(reconciliationClass(session({ externalId: 'D-1' }))).toBe('pending_publication')
    expect(reconciliationClass(session({ unmatchedImport: true }))).toBe('awaiting_matching')
    expect(reconciliationClass(session({ externalId: 'D-1', live: true, datesDiffer: true }))).toBe('publication_discrepancy')
    expect(reconciliationClass(session({ externalId: 'D-1', live: true, status: 'cancelled' }))).toBe('removal_required')
    expect(reconciliationClass(session({ externalId: 'D-1', live: true, publication: 'closed' }))).toBe('removal_required')
  })
})
