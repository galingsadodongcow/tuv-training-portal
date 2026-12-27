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
  /** Null until the database update of Wave 13B is applied, or while a figure is not confirmed. */
  revenue_basis?: 'forecast' | 'actual' | null
  costs_basis?: 'forecast' | 'actual' | null
  /** Order value of the session when Sales confirmed revenue. */
  order_value?: number | null
  revenue_difference_reason?: string | null
}

export type PnlStage = 'estimated' | 'forecast' | 'pending_confirmation' | 'pending_manager' | 'returned' | 'approved'
