import { PAGE_SIZE, serverPage, type Page } from '@/lib/listState'
import { createClient } from './server'

export interface ListResult<Row, Counts> { page: Page<Row>; counts: Counts; raw: Record<string, unknown> }

/**
 * Reads one page of a list from a database function that searches, filters, sorts, counts and cuts the page itself.
 * The portal never holds more than the rows of that page. A page number past the end gives the last page.
 */
export async function readListPage<Row, Counts>(fn: string, args: Record<string, unknown>, page: number, size = PAGE_SIZE): Promise<ListResult<Row, Counts>> {
  const supabase = await createClient()
  const read = async (number: number) => {
    const { data, error } = await supabase.rpc(fn, { ...args, p_limit: size, p_offset: (number - 1) * size })
    if (error || !data) throw new Error('The list could not be loaded.')
    return data as { total: number; rows: Row[]; counts: Counts } & Record<string, unknown>
  }
  const asked = Number.isInteger(page) && page > 0 ? page : 1
  let data = await read(asked)
  const pages = Math.max(1, Math.ceil(data.total / size))
  if (asked > pages) data = await read(pages)
  return { page: serverPage(data.rows, data.total, asked, size), counts: data.counts, raw: data }
}

/** The largest page the list functions of the database give. */
const EXPORT_PAGE = 200

/**
 * Every row of a list view, for an export: the same search, filters and order as on screen.
 * The first page tells the total, the rest is read a few pages at a time.
 * A record that moved between two pages while the export ran is kept once.
 */
export async function readWholeList<Row extends { id: string }>(fn: string, args: Record<string, unknown>): Promise<Row[]> {
  const supabase = await createClient()
  const read = async (offset: number) => {
    const { data, error } = await supabase.rpc(fn, { ...args, p_limit: EXPORT_PAGE, p_offset: offset })
    if (error || !data) throw new Error('The export could not be read.')
    return data as { total: number; rows: Row[] }
  }
  const first = await read(0)
  const rows = [...first.rows]
  const offsets = Array.from({ length: Math.max(0, Math.ceil(first.total / EXPORT_PAGE) - 1) }, (_, index) => (index + 1) * EXPORT_PAGE)
  for (let start = 0; start < offsets.length; start += 6) {
    for (const page of await Promise.all(offsets.slice(start, start + 6).map(read))) rows.push(...page.rows)
  }
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}
