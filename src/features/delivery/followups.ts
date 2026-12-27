import { createClient } from '@/lib/supabase/server'

/** A person released by a cancelled session, or left on the waitlist of a completed one, with who must hear about it. */
export interface CancellationFollowup {
  participant_id: string
  participant_number: number
  full_name: string
  status_before_release: string | null
  followup_status: 'open' | 'rebooked' | 'customer_declined' | 'not_required'
  followup_note: string | null
  followup_at: string | null
  session_id: string
  session_number: number
  course_name: string
  starts_at: string
  cancellation_reason: string | null
  released_at: string
  customer_id: string | null
  customer_name: string | null
  order_id: string | null
  order_number: number | null
  sales_owner_id: string | null
}

export const FOLLOWUP_TEXT: Record<CancellationFollowup['followup_status'], string> = {
  open: 'Follow-up open',
  rebooked: 'Rebooked',
  customer_declined: 'Customer declined',
  not_required: 'No follow-up needed',
}

/**
 * The people released by cancelled sessions that this person may see.
 * Null means the list could not be read (for example before the database update), never "nobody".
 */
export async function getCancellationFollowups(): Promise<CancellationFollowup[] | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('cancellation_followups')
  if (error) return null
  return (data ?? []) as CancellationFollowup[]
}
