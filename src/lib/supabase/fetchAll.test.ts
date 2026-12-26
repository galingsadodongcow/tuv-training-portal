import { describe, expect, it, vi } from 'vitest'
import { fetchAll } from './fetchAll'

const table = (size: number) => vi.fn(async (from: number, to: number) => ({
  data: Array.from({ length: size }, (_, index) => index).slice(from, to + 1),
  error: null,
}))

describe('fetchAll', () => {
  it('reads past the 1,000-row limit of one request', async () => {
    const page = table(1159)
    expect((await fetchAll(page)).data).toHaveLength(1159)
    expect(page).toHaveBeenCalledTimes(2)
  })

  it('stops after a table that fills whole pages', async () => {
    expect((await fetchAll(table(2000))).data).toHaveLength(2000)
  })

  it('returns the error instead of part of the rows', async () => {
    const result = await fetchAll(async (from) => from ? { data: null, error: 'failed' } : { data: Array(1000).fill(0), error: null })
    expect(result).toEqual({ data: [], error: 'failed' })
  })
})
