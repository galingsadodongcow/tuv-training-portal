interface Page<T> { data: T[] | null; error: unknown }

// The Supabase API returns at most 1,000 rows per request.
const PAGE_SIZE = 1000
// Most lists fit one or two requests. A long list reads its later pages side by side: as many as it has read so far, up to this.
const MOST_AT_ONCE = 8

// Reads every row of a query. The query needs a fixed order, ending on a unique column.
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Page<T>>): Promise<{ data: T[]; error: unknown }> {
  const rows: T[] = []
  for (let next = 0; ;) {
    const atOnce = Math.min(Math.max(next, 1), MOST_AT_ONCE)
    const batch = await Promise.all(Array.from({ length: atOnce }, (_, index) => {
      const from = (next + index) * PAGE_SIZE
      return page(from, from + PAGE_SIZE - 1)
    }))
    for (const { data, error } of batch) {
      if (error) return { data: [], error }
      for (const row of data ?? []) rows.push(row)
      // A page that is not full is the last one. The pages after it are past the end.
      if ((data?.length ?? 0) < PAGE_SIZE) return { data: rows, error: null }
    }
    next += atOnce
  }
}
