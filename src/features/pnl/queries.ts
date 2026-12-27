import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { SessionPnl } from './types'

const BASE = 'session_id, currency, status, revenue, revenue_confirmed_by, revenue_confirmed_at, trainer_cost, venue_cost, materials_cost, other_cost, costs_confirmed_by, costs_confirmed_at, signed_by, signed_at, return_reason, version'
const CONDITIONS = ', revenue_basis, costs_basis, order_value, revenue_difference_reason'

export async function getSessionPnls(): Promise<SessionPnl[]> {
  const supabase = await createClient()
  const read = (columns: string) => fetchAll((from, to) => supabase.from('session_pnl').select(columns).order('session_id').range(from, to))
  let { data, error } = await read(BASE + CONDITIONS)
  // The sign-off columns arrive with a database update. Until then the earlier columns are read.
  if ((error as { code?: string } | null)?.code === '42703') ({ data, error } = await read(BASE))
  if (error) throw new Error('PnL data could not be loaded.')
  return (data ?? []) as unknown as SessionPnl[]
}

/** Order value of one session in PHP. Null when the database update is not applied yet or the read fails. */
export async function getSessionOrderValue(sessionId: string): Promise<number | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('session_order_value', { p_session_id: sessionId })
  if (error || data == null) return null
  return Number(data)
}
