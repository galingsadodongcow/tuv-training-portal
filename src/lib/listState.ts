/** Sorting and paging for a server-rendered list. The state lives in the address. */

export const PAGE_SIZE = 50

export interface ListState<Key extends string> {
  sort: Key
  dir: 'asc' | 'desc'
  page: number
}

type Query = Record<string, string | undefined>

export function readListState<Key extends string>(query: Query, keys: readonly Key[], fallback: { sort: Key; dir: 'asc' | 'desc' }): ListState<Key> {
  const sort = keys.includes(query.sort as Key) ? query.sort as Key : fallback.sort
  const dir = query.dir === 'asc' || query.dir === 'desc' ? query.dir : sort === fallback.sort ? fallback.dir : 'asc'
  const page = Number(query.page)
  return { sort, dir, page: Number.isInteger(page) && page > 0 ? page : 1 }
}

type Sortable = string | number | null | undefined

/** Sorts a copy. Empty values go last in both directions, and equal rows keep their order. */
export function sortRows<Row>(rows: Row[], value: (row: Row) => Sortable, dir: 'asc' | 'desc'): Row[] {
  const sign = dir === 'asc' ? 1 : -1
  return rows.map((row, index) => ({ row, index, key: value(row) })).sort((left, right) => {
    const a = left.key, b = right.key
    const emptyA = a === null || a === undefined || a === ''
    const emptyB = b === null || b === undefined || b === ''
    if (emptyA || emptyB) return emptyA === emptyB ? left.index - right.index : emptyA ? 1 : -1
    const order = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' })
    return order === 0 ? left.index - right.index : order * sign
  }).map((item) => item.row)
}

export interface Page<Row> {
  rows: Row[]
  page: number
  pages: number
  total: number
  from: number
  to: number
}

/** One page of rows. A page number past the end shows the last page. */
export function pageRows<Row>(rows: Row[], page: number, size = PAGE_SIZE): Page<Row> {
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const current = Math.min(Math.max(1, page), pages)
  const start = (current - 1) * size
  const slice = rows.slice(start, start + size)
  return { rows: slice, page: current, pages, total: rows.length, from: slice.length ? start + 1 : 0, to: start + slice.length }
}

/** One page that the database cut: the rows of that page and the count of all matching rows. */
export function serverPage<Row>(rows: Row[], total: number, page: number, size = PAGE_SIZE): Page<Row> {
  const pages = Math.max(1, Math.ceil(total / size))
  const current = Math.min(Math.max(1, page), pages)
  const start = (current - 1) * size
  return { rows, page: current, pages, total, from: rows.length ? start + 1 : 0, to: start + rows.length }
}

/** The address of the same list with some values changed. Empty values and page 1 are left out. */
export function listHref(path: string, query: Query, changes: Query = {}): string {
  const params = new URLSearchParams()
  for (const [key, raw] of Object.entries({ ...query, ...changes })) {
    if (!raw || key === 'message' || key === 'error' || key === 'open' || (key === 'page' && raw === '1')) continue
    params.set(key, raw)
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}
