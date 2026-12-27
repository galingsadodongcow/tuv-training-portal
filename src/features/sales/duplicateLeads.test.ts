import { describe, expect, it } from 'vitest'
import { tidyName } from '../../lib/text'
import { duplicateLeadsSince, similarLeads, type SimilarLead } from './duplicateLeads'

const lead = (id: string, course: string | null): SimilarLead => ({ id, inquiry_number: 1, course_id: course, owner_id: null, status: 'new', requirement_summary: 'Text', created_at: '2026-12-20T00:00:00Z' })

describe('possible duplicate inquiries', () => {
  it('matches the same course and leads without a course, not another course', () => {
    const leads = [lead('a', 'iso'), lead('b', null), lead('c', 'haccp')]
    expect(similarLeads(leads, 'iso').map((item) => item.id)).toEqual(['a', 'b'])
    expect(similarLeads(leads, null).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
  it('looks back thirty days, across a new year', () => {
    expect(duplicateLeadsSince(new Date('2027-01-10T08:00:00Z'))).toBe('2026-12-11T08:00:00.000Z')
  })
})

describe('names', () => {
  it('collapses spaces, tabs and line breaks from a pasted cell', () => {
    expect(tidyName('  Acme \t  Manufacturing\u00a0\n Inc. ')).toBe('Acme Manufacturing Inc.')
  })
})
