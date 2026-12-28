export type BidKind = 'rfq' | 'rfp'
export type BidStatus = 'received' | 'drafting' | 'pending_approval' | 'approved' | 'submitted' | 'won' | 'lost' | 'no_bid'

export interface BidRequest {
  id: string
  request_number: number
  inquiry_id: string
  kind: BidKind
  customer_reference: string | null
  scope: string
  due_on: string
  currency: string
  response_amount: number | null
  document_url: string | null
  status: BidStatus
  decided_by: string | null
  decided_at: string | null
  return_reason: string | null
  submitted_at: string | null
  outcome_reason: string | null
  version: number
  created_at?: string
}
