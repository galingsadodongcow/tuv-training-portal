import Link from 'next/link'
import type { ReactNode } from 'react'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { columnChoices, listHref, pageRows, readListState, sortRows, type Sortable, type SortChoice, type SortKind } from '@/lib/listState'
import { setupRowAction } from './actions'
import { matchesActive, matchesText } from './setup'

const PATH = '/administration'

export interface SetupColumn<Row> {
  key: string
  label: string
  /** What the column sorts and searches by. */
  value: (row: Row) => Sortable
  /** What the column holds. A date column gets its own orders in "Sort by". */
  kind?: SortKind
  cell?: (row: Row) => ReactNode
}

/**
 * One Setup list: search, status filter, "Sort by", sortable columns, 50 rows per page and one form
 * for the activate and deactivate buttons of all rows.
 */
export function SetupList<Row extends { id: string; is_active: boolean; created_at?: string }>({ rows, columns, entity, noun, name, query, place, filterNote, actions, placeholder }: {
  rows: Row[]
  columns: SetupColumn<Row>[]
  /** Database list the activate and deactivate buttons act on. */
  entity: string
  noun: string
  /** What a row is called in a button name for screen readers. */
  name: (row: Row) => string
  query: Record<string, string | undefined>
  place: Record<string, string | undefined>
  /** Shown when the list is narrowed to one course, trainer or venue. */
  filterNote?: ReactNode
  actions?: (row: Row) => ReactNode
  placeholder: string
}) {
  const usual = `${columns[0].key}.asc`
  const orders: SortChoice[] = [[usual, `${columns[0].label}, A to Z`], ['added.desc', 'Newest first'], ['added.asc', 'Oldest first'],
    ...columns.flatMap((column) => column.kind === 'date' || column.kind === 'due' ? columnChoices(column.key, column.label, column.kind) : [])]
  const state = readListState(query, [...columns.map((column) => column.key), 'added'], { sort: columns[0].key, dir: 'asc' })
  const search = query.q?.trim() ?? ''
  const status = query.status ?? ''
  const matching = rows.filter((row) => matchesActive(row.is_active, status) && matchesText(columns.map((column) => column.value(row)), search))
  const value = state.sort === 'added' ? (row: Row) => row.created_at : (columns.find((item) => item.key === state.sort) ?? columns[0]).value
  const page = pageRows(sortRows(matching, value, state.dir), state.page)
  const list = { ...place, q: query.q, status: query.status, sort: query.sort, dir: query.dir, page: query.page }
  const sortProps = { path: PATH, query: list, state }
  const inactive = rows.filter((row) => !row.is_active).length

  return (
    <>
      <AutoFilters path={PATH} keep={place} label={`Find ${noun}`}>
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder={placeholder} /></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Active</option><option value="inactive">Inactive ({inactive})</option><option value="all">All</option></select></label>
        <SortSelect state={state} usual={usual} choices={orders} />
        {search || status ? <Link className="button button-secondary" href={listHref(PATH, { ...place, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
      </AutoFilters>
      {filterNote}
      {page.total === 0 ? <EmptyState>{rows.length === 0 ? `No ${noun} yet.` : `No ${noun} match this view.`}</EmptyState> : (
        <ActionForm name={`setup-${entity}`} action={setupRowAction}>
          <input type="hidden" name="return_to" value={listHref(PATH, list)} />
          <div className="table-wrap"><table className="stack-table"><thead><tr>
            {columns.map((item) => <SortHeader key={item.key} {...sortProps} column={item.key} kind={item.kind}>{item.label}</SortHeader>)}
            <th scope="col">Status</th>
            <th scope="col">Actions</th>
          </tr></thead><tbody>{page.rows.map((row) => (
            <tr key={row.id}>
              {columns.map((item) => <td key={item.key} data-label={item.label}>{item.cell ? item.cell(row) : item.value(row) ?? <span className="muted">—</span>}</td>)}
              <td data-label="Status"><StatusBadge active={row.is_active} /></td>
              <td data-label="Actions"><span className="row-actions">{actions?.(row)}<SubmitButton name="do" value={`${row.is_active ? 'deactivate' : 'activate'}:${entity}:${row.id}`} className="button-quiet button-small" aria-label={`${row.is_active ? 'Deactivate' : 'Activate'} ${name(row)}`}>{row.is_active ? 'Deactivate' : 'Activate'}</SubmitButton></span></td>
            </tr>
          ))}</tbody></table></div>
        </ActionForm>
      )}
      <Pager path={PATH} query={list} page={page} noun={noun} />
    </>
  )
}
