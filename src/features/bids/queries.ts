import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { BidRequest } from './types'

export async function getBidRequests(): Promise<BidRequest[]> {
  const supabase = await createClient()
  const { data, error } = await fetchAll((from, to) => supabase.from('bid_requests')
    .select('id, request_number, inquiry_id, kind, customer_reference, scope, due_on, currency, response_amount, document_url, status, decided_by, decided_at, return_reason, submitted_at, outcome_reason, version, created_at')
    .order('due_on').order('id').range(from, to))
  if (error) throw new Error('RFQ and RFP data could not be loaded.')
  return (data ?? []) as BidRequest[]
}
