/**
 * The request the audit list sends to the server, as a query string.
 * The browser writes it, the server reads it, and the server trusts none of it.
 */
export const AUDIT_SORT_FIELDS = ['id', 'action', 'entity_type'] as const
export type AuditSortField = (typeof AUDIT_SORT_FIELDS)[number]

export const AUDIT_PAGE_SIZES = [25, 50, 100] as const
const MAX_PAGE_SIZE = 100
const MAX_FILTER_LENGTH = 100

export interface AuditListQuery {
  page: number
  pageSize: number
  sort: AuditSortField
  ascending: boolean
  action: string
  entity: string
}

export const DEFAULT_AUDIT_LIST_QUERY: AuditListQuery = {
  page: 1, pageSize: AUDIT_PAGE_SIZES[0], sort: 'id', ascending: false, action: '', entity: '',
}

function wholeNumber(value: string | null, fallback: number, max: number): number {
  const number = Number(value)
  return Number.isInteger(number) && number >= 1 ? Math.min(number, max) : fallback
}

export function parseAuditListQuery(params: URLSearchParams): AuditListQuery {
  const sort = params.get('sort')
  return {
    page: wholeNumber(params.get('page'), 1, Number.MAX_SAFE_INTEGER),
    pageSize: wholeNumber(params.get('pageSize'), DEFAULT_AUDIT_LIST_QUERY.pageSize, MAX_PAGE_SIZE),
    sort: AUDIT_SORT_FIELDS.includes(sort as AuditSortField) ? (sort as AuditSortField) : 'id',
    ascending: params.get('order') === 'asc',
    action: (params.get('action') ?? '').trim().slice(0, MAX_FILTER_LENGTH),
    entity: (params.get('entity') ?? '').trim().slice(0, MAX_FILTER_LENGTH),
  }
}

export function auditListQueryString(query: AuditListQuery): string {
  const params = new URLSearchParams({
    page: String(query.page), pageSize: String(query.pageSize), sort: query.sort, order: query.ascending ? 'asc' : 'desc',
  })
  if (query.action) params.set('action', query.action)
  if (query.entity) params.set('entity', query.entity)
  return params.toString()
}

/** `%` and `_` are wildcards in a "contains" search. A typed one means the character itself. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`
}
