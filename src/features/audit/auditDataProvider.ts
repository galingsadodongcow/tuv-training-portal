import type { CrudFilter, DataProvider, LogicalFilter } from '@refinedev/core'
import { AUDIT_SORT_FIELDS, auditListQueryString, DEFAULT_AUDIT_LIST_QUERY, type AuditSortField } from './listQuery'

function filterValue(filters: CrudFilter[] | undefined, field: string): string {
  const found = filters?.find((item): item is LogicalFilter => 'field' in item && item.field === field)
  return typeof found?.value === 'string' ? found.value : ''
}

const readOnly = async (): Promise<never> => { throw new Error('The audit trail is read-only.') }

/**
 * Refine reads the audit list through the portal's own server, which uses the sign-in
 * cookie it already checks on every page. The browser holds no database client and no token.
 */
export const auditDataProvider: DataProvider = {
  getApiUrl: () => '/api/audit-events',
  async getList({ pagination, sorters, filters }) {
    const sorter = sorters?.[0]
    const response = await fetch(`/api/audit-events?${auditListQueryString({
      page: pagination?.currentPage ?? DEFAULT_AUDIT_LIST_QUERY.page,
      pageSize: pagination?.pageSize ?? DEFAULT_AUDIT_LIST_QUERY.pageSize,
      sort: AUDIT_SORT_FIELDS.includes(sorter?.field as AuditSortField) ? (sorter?.field as AuditSortField) : 'id',
      ascending: sorter?.order === 'asc',
      action: filterValue(filters, 'action'),
      entity: filterValue(filters, 'entity_type'),
    })}`, { headers: { Accept: 'application/json' }, cache: 'no-store' })
    // A sign-in that ran out sends every request to the sign-in page. A reload takes the page there too.
    if (response.status === 401 || response.redirected) {
      window.location.reload()
      throw new Error('Authentication required.')
    }
    if (!response.ok) throw new Error('Audit history could not be loaded.')
    return response.json()
  },
  getOne: readOnly,
  create: readOnly,
  update: readOnly,
  deleteOne: readOnly,
}
