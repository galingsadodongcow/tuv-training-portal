interface Page<T> { data: T[] | null; error: unknown }

// The Supabase API returns at most 1,000 rows per request.
const PAGE_SIZE = 1000

// Reads every row of a query. The query needs a fixed order, ending on a unique column.
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Page<T>>): Promise<{ data: T[]; error: unknown }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) return { data: [], error }
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < PAGE_SIZE) return { data: rows, error: null }
  }
}
