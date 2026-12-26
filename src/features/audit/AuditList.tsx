'use client'

import { Refine, useTable, type CrudFilter, type LogicalFilter } from '@refinedev/core'
import { EmptyState } from '@/components/ui/EmptyState'
import { auditDataProvider } from './auditDataProvider'
import { auditRouterProvider } from './auditRouterProvider'
import { AUDIT_PAGE_SIZES, type AuditSortField } from './listQuery'
import type { AuditEvent, AuditProfile } from './types'

const RESOURCE = 'audit_events'
const PAGE_SIZES: number[] = [...AUDIT_PAGE_SIZES]

// The row number follows the time of the event, and no two rows share one. Sorting
// by it keeps rows that were written in the same moment in a fixed order across pages.
const SORTABLE = { when: 'id', action: 'action', entity: 'entity_type' } as const satisfies Record<string, AuditSortField>
type SortKey = keyof typeof SORTABLE

const whenFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })

interface Props {
  profiles: AuditProfile[]
  entities: string[]
}

/**
 * Trial of Refine Core on one list. Refine keeps page, sort and filters and reads the rows
 * from the portal's own server. It has no sign-in of its own.
 */
export function AuditList(props: Props) {
  return (
    <Refine
      dataProvider={auditDataProvider}
      routerProvider={auditRouterProvider}
      resources={[{ name: RESOURCE, list: '/audit' }]}
      options={{ syncWithLocation: true, disableTelemetry: true, warnWhenUnsavedChanges: false }}
    >
      <AuditTable {...props} />
    </Refine>
  )
}

function filterValue(filters: CrudFilter[], field: string): string {
  const found = filters.find((item): item is LogicalFilter => 'field' in item && item.field === field)
  return typeof found?.value === 'string' ? found.value : ''
}

function AuditTable({ profiles, entities }: Props) {
  const { tableQuery, result, sorters, setSorters, filters, setFilters, currentPage, setCurrentPage, pageSize, setPageSize, pageCount } =
    useTable<AuditEvent>({
      resource: RESOURCE,
      pagination: { pageSize: PAGE_SIZES[0] },
      sorters: { initial: [{ field: SORTABLE.when, order: 'desc' }] },
      filters: { defaultBehavior: 'replace' },
    })

  const actorName = new Map(profiles.map((item) => [item.id, item.full_name]))
  const action = filterValue(filters, 'action')
  const entity = filterValue(filters, 'entity_type')
  // A filter value from the address that is not in the list still needs its option.
  const entityOptions = entity && !entities.includes(entity) ? [...entities, entity].sort() : entities
  const sorter = sorters[0]
  const total = result.total ?? 0
  const pages = Math.max(pageCount, 1)

  function applyFilters(form: FormData) {
    const nextAction = String(form.get('action') ?? '').trim()
    const nextEntity = String(form.get('entity') ?? '')
    const next: CrudFilter[] = []
    if (nextAction) next.push({ field: 'action', operator: 'contains', value: nextAction })
    if (nextEntity) next.push({ field: 'entity_type', operator: 'eq', value: nextEntity })
    // A new filter has fewer pages. Staying on a later page would ask for rows that do not exist.
    setCurrentPage(1)
    setFilters(next, 'replace')
  }

  function sortBy(key: SortKey) {
    const field = SORTABLE[key]
    const order = sorter?.field === field && sorter.order === 'asc' ? 'desc' : 'asc'
    setCurrentPage(1)
    setSorters([{ field, order }])
  }

  function sortHeader(key: SortKey, label: string) {
    const active = sorter?.field === SORTABLE[key]
    return (
      <th aria-sort={active ? (sorter.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className="sort-button" onClick={() => sortBy(key)}>
          {label}<span aria-hidden="true">{active ? (sorter.order === 'asc' ? ' ▲' : ' ▼') : ''}</span>
        </button>
      </th>
    )
  }

  return (
    <>
      <form
        className="search-form"
        // The fields start again from the address when it changes, for example on Clear.
        key={`${action}|${entity}`}
        onSubmit={(event) => { event.preventDefault(); applyFilters(new FormData(event.currentTarget)) }}
      >
        <label className="field"><span>Action contains</span><input name="action" defaultValue={action} placeholder="session, order, access…" /></label>
        <label className="field"><span>Entity</span><select name="entity" defaultValue={entity}><option value="">All entities</option>{entityOptions.map((item) => <option value={item} key={item}>{item}</option>)}</select></label>
        <button className="button button-secondary" type="submit">Apply</button>
        <button className="button button-quiet" type="button" onClick={() => { setCurrentPage(1); setFilters([], 'replace') }}>Clear</button>
      </form>

      {tableQuery.isError ? (
        <div className="alert alert-error" role="alert">
          <span>Audit history could not be loaded.</span>{' '}
          <button type="button" className="button button-quiet" onClick={() => tableQuery.refetch()}>Try again</button>
        </div>
      ) : tableQuery.isLoading ? (
        <div className="loading-state" role="status">Loading audit events…</div>
      ) : result.data.length === 0 ? (
        <EmptyState>No audit events match these filters.</EmptyState>
      ) : (
        <div className="table-wrap" aria-busy={tableQuery.isFetching}>
          <table>
            <thead><tr>{sortHeader('when', 'When')}<th>Actor</th>{sortHeader('action', 'Action')}{sortHeader('entity', 'Entity')}<th>Reason</th><th>Evidence</th></tr></thead>
            <tbody>
              {result.data.map((event) => (
                <tr key={event.id}>
                  <td>{whenFormat.format(new Date(event.occurred_at))}</td>
                  <td>{event.actor_id ? actorName.get(event.actor_id) ?? 'Inactive user' : 'System'}</td>
                  <td><span className="code">{event.action}</span></td>
                  <td>{event.entity_type}<span className="cell-subtitle">{event.entity_id}</span></td>
                  <td>{event.reason ?? '—'}</td>
                  <td><code className="audit-details">{JSON.stringify(event.details)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav className="list-pager" aria-label="Audit event pages">
        <p role="status">{tableQuery.isLoading ? 'Counting events…' : `${total.toLocaleString('en-PH')} ${total === 1 ? 'event' : 'events'}, page ${Math.min(currentPage, pages)} of ${pages}`}</p>
        <label className="field list-pager-size"><span>Rows per page</span>
          <select value={pageSize} onChange={(event) => { setCurrentPage(1); setPageSize(Number(event.target.value)) }}>
            {(PAGE_SIZES.includes(pageSize) ? PAGE_SIZES : [...PAGE_SIZES, pageSize]).map((size) => <option value={size} key={size}>{size}</option>)}
          </select>
        </label>
        <button type="button" className="button button-secondary" disabled={currentPage <= 1} onClick={() => setCurrentPage(currentPage - 1)}>Previous</button>
        <button type="button" className="button button-secondary" disabled={currentPage >= pages} onClick={() => setCurrentPage(currentPage + 1)}>Next</button>
      </nav>
    </>
  )
}
