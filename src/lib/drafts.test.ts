import { describe, expect, it } from 'vitest'
import { DRAFT_KEEP_MS, validDrafts } from './drafts'

const now = 1_800_000_000_000
const draft = (user: string, age: number) => ({ user, at: now - age, values: { name: 'x' } })

describe('validDrafts', () => {
  it('keeps the own drafts of the last eight hours and drops the rest', () => {
    const raw = JSON.stringify({ own: draft('a', 1000), old: draft('a', DRAFT_KEEP_MS), other: draft('b', 1000) })
    expect(Object.keys(validDrafts(raw, 'a', now))).toEqual(['own'])
  })
  it('reads broken or empty storage as no draft', () => {
    expect(validDrafts(null, 'a', now)).toEqual({})
    expect(validDrafts('{broken', 'a', now)).toEqual({})
  })
})
