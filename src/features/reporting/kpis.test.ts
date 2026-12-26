import { describe, expect, it } from 'vitest'
import { ownerRows } from './derive'
import { datePresets, KPIS, kpisFor, reportView } from './kpis'

describe('KPI dictionary', () => {
  it('describes every figure in full and names each one once', () => {
    expect(new Set(KPIS.map((item) => item.key)).size).toBe(KPIS.length)
    for (const item of KPIS) for (const field of ['definition', 'formula', 'source', 'includes', 'excludes', 'dateBasis', 'currency', 'refresh', 'permissions', 'owner', 'validation'] as const) expect(item[field], `${item.key}.${field}`).not.toBe('')
  })
  it('gives each report view its figures', () => {
    for (const view of ['summary', 'sales', 'training', 'marketing', 'finance'] as const) expect(kpisFor(view).length).toBeGreaterThan(0)
    expect(kpisFor('finance').map((item) => item.key)).toEqual(['pnl'])
  })
  it('keeps finance from roles without PnL access', () => {
    expect(reportView('finance', false)).toBe('summary')
    expect(reportView('finance', true)).toBe('finance')
    expect(reportView('unknown', true)).toBe('summary')
  })
})

describe('datePresets', () => {
  const range = (today: string, key: string) => { const item = datePresets(today).find((entry) => entry.key === key); return [item?.from, item?.to] }
  it('covers month ends, a leap February and year end', () => {
    expect(range('2027-03-10', 'month')).toEqual(['2027-03-01', '2027-03-31'])
    expect(range('2028-02-10', 'month')).toEqual(['2028-02-01', '2028-02-29'])
    expect(range('2027-02-10', 'month')).toEqual(['2027-02-01', '2027-02-28'])
    expect(range('2026-12-31', 'ytd')).toEqual(['2026-01-01', '2026-12-31'])
    expect(range('2027-01-01', 'last')).toEqual(['2026-01-01', '2026-12-31'])
    expect(range('2027-01-01', 'all')).toEqual(['', ''])
  })
})

describe('ownerRows', () => {
  it('counts leads per owner and keeps unowned leads on their own line', () => {
    const rows = ownerRows([
      { owner_id: 'a', status: 'won' }, { owner_id: 'a', status: 'lost' }, { owner_id: 'a', status: 'new' },
      { owner_id: null, status: 'new' }, { owner_id: 'b', status: 'qualified' },
    ], [{ id: 'a', full_name: 'Rep A' }, { id: 'b', full_name: 'Rep B' }])
    expect(rows[0]).toEqual({ id: 'a', name: 'Rep A', leads: 3, open: 1, won: 1, lost: 1, conversion: 0.5 })
    expect(rows.find((row) => row.id === 'unassigned')).toMatchObject({ name: 'No owner yet', leads: 1, conversion: null })
    expect(rows.find((row) => row.id === 'b')?.conversion).toBeNull()
  })
})
