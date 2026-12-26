import { describe, expect, it } from 'vitest'
import { auditListQueryString, containsPattern, DEFAULT_AUDIT_LIST_QUERY, parseAuditListQuery } from './listQuery'

const parse = (text: string) => parseAuditListQuery(new URLSearchParams(text))

describe('audit list query', () => {
  it('reads back what it wrote', () => {
    const query = { page: 3, pageSize: 50, sort: 'action' as const, ascending: true, action: 'session.', entity: 'venue_rooms' }
    expect(parse(auditListQueryString(query))).toEqual(query)
  })

  it('falls back to the newest first page for an empty request', () => {
    expect(parse('')).toEqual(DEFAULT_AUDIT_LIST_QUERY)
  })

  it('refuses a sort column outside the list', () => {
    expect(parse('sort=details').sort).toBe('id')
  })

  it('caps the page size and ignores pages that are not whole numbers', () => {
    expect(parse('pageSize=100000').pageSize).toBe(100)
    expect(parse('page=0').page).toBe(1)
    expect(parse('page=2.5').page).toBe(1)
    expect(parse('page=abc&pageSize=-4')).toMatchObject({ page: 1, pageSize: 25 })
  })

  it('treats typed wildcards as plain characters', () => {
    expect(containsPattern('50%_done')).toBe('%50\\%\\_done%')
  })
})
