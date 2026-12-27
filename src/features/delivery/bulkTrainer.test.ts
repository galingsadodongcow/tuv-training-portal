import { describe, expect, it } from 'vitest'
import { bulkSummary, type BulkOutcome } from './bulkTrainer'

const rows = (...outcomes: BulkOutcome[]) => outcomes.map((outcome, index) => ({ sessionId: String(index), outcome, reason: null, note: null }))

describe('bulkSummary', () => {
  it('counts every chosen session and says whether anything is saved', () => {
    expect(bulkSummary(rows('ready', 'ready', 'conflict', 'already'), false)).toBe('2 sessions ready, 1 with a conflict, 1 already assigned. Nothing is saved yet.')
    expect(bulkSummary(rows('assigned', 'conflict'), true)).toBe('1 session assigned, 1 not changed.')
    expect(bulkSummary(rows('conflict'), false)).toBe('0 sessions ready, 1 with a conflict. Nothing is saved yet.')
  })
})
