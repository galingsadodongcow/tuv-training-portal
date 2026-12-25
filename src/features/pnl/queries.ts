import { createClient } from '@/lib/supabase/server'
import type { SessionPnl } from './types'

export async function getSessionPnls(): Promise<SessionPnl[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('session_pnl')
    .select('session_id, currency, status, revenue, revenue_confirmed_by, revenue_confirmed_at, trainer_cost, venue_cost, materials_cost, other_cost, costs_confirmed_by, costs_confirmed_at, signed_by, signed_at, return_reason, version')
  if (error) throw new Error('PnL data could not be loaded.')
  return (data ?? []) as SessionPnl[]
}
