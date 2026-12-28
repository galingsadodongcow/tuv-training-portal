/** Sorting and paging for a server-rendered list. The state lives in the address. */

export const PAGE_SIZE = 50

export interface ListState<Key extends string> {
  sort: Key
  dir: Direction
  page: number
}

type Query = Record<string, string | undefined>

export type Direction = 'asc' | 'desc'

/** The value of the "Sort by" list for one order: the column and the direction, such as "lead.desc". */
export const orderValue = (state: { sort: string; dir: Direction }): string => `${state.sort}.${state.dir}`

/** Splits "lead.desc" into its column and its direction. A plain column name has no direction. */
export function splitOrder(value: string | null | undefined): { sort: string; dir: Direction | null } {
  const [sort, dir] = (value ?? '').split('.')
  return { sort, dir: dir === 'asc' || dir === 'desc' ? dir : null }
}

/** Reads "?sort=lead&dir=desc". Without scripts the "Sort by" list sends both in one value, "?sort=lead.desc". */
export function readListState<Key extends string>(query: Query, keys: readonly Key[], fallback: { sort: Key; dir: Direction }): ListState<Key> {
  const asked = splitOrder(query.sort)
  const sort = keys.includes(asked.sort as Key) ? asked.sort as Key : fallback.sort
  const dir = asked.dir ?? (query.dir === 'asc' || query.dir === 'desc' ? query.dir : sort === fallback.sort ? fallback.dir : 'asc')
  const page = Number(query.page)
  return { sort, dir, page: Number.isInteger(page) && page > 0 ? page : 1 }
}

export type Sortable = string | number | null | undefined

/** Sorts a copy. Empty values go last in both directions, and equal rows keep their order. */
export function sortRows<Row>(rows: Row[], value: (row: Row) => Sortable, dir: Direction): Row[] {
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

/**
 * What a column holds. This decides which end comes first and how the order is named.
 * A due date starts with the soonest one, which is the most urgent. A rank starts at 0 for the highest priority.
 */
export type SortKind = 'text' | 'number' | 'date' | 'due' | 'rank'

/** The direction of the first click on a heading: names from A, everything else from its newest, highest or most urgent end. */
export const firstDirection = (kind: SortKind): Direction => kind === 'text' || kind === 'due' ? 'asc' : 'desc'

const ORDER_WORDS: Record<SortKind, Record<Direction, string>> = {
  text: { asc: 'A to Z', desc: 'Z to A' },
  number: { desc: 'highest first', asc: 'lowest first' },
  date: { desc: 'newest first', asc: 'oldest first' },
  due: { asc: 'soonest first', desc: 'latest first' },
  rank: { desc: 'highest first', asc: 'lowest first' },
}

/** One order of the "Sort by" list: its value and its name. */
export type SortChoice = readonly [value: string, label: string]

/** Both orders of a column for the "Sort by" list, the usual one first. */
export function columnChoices(key: string, label: string, kind: SortKind): SortChoice[] {
  const first = firstDirection(kind)
  return [first, first === 'asc' ? 'desc' as const : 'asc' as const].map((dir) => [orderValue({ sort: key, dir }), `${label}, ${ORDER_WORDS[kind][dir]}`])
}

/** Sorts by a column of a known kind. Rank 0 is the highest priority, so "highest first" counts up. */
export function sortByKind<Row>(rows: Row[], value: (row: Row) => Sortable, kind: SortKind, dir: Direction): Row[] {
  return sortRows(rows, value, kind === 'rank' ? (dir === 'desc' ? 'asc' : 'desc') : dir)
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
