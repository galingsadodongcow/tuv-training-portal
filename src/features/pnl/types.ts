export type PnlStatus = 'draft' | 'pending_approval' | 'returned' | 'signed'

export interface SessionPnl {
  session_id: string
  currency: string
  status: PnlStatus
  revenue: number | null
  revenue_confirmed_by: string | null
  revenue_confirmed_at: string | null
  trainer_cost: number | null
  venue_cost: number | null
  materials_cost: number | null
  other_cost: number | null
  costs_confirmed_by: string | null
  costs_confirmed_at: string | null
  signed_by: string | null
  signed_at: string | null
  return_reason: string | null
  version: number
}
