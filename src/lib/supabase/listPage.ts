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
