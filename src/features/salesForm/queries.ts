import { createClient } from '@/lib/supabase/server'
import type { StoredBilling, StoredFormRequest } from './types'

/** The tables arrive with a database update. Until then, the pages work as before. */
const MISSING_TABLE = new Set(['42P01', 'PGRST205'])
const REQUEST_COLUMNS = 'id, request_type, inquiry_id, order_line_id, received_at, training_title, course_id, learning_type, session_id, starts_on, preferred_schedule, participant_count, rep_code, rep_name, source, contact_in_form, billing_left, created_at'

/** The form requests of a lead: the one that opened it, and later registrations that brought names for its order. */
export async function getFormRequests(inquiryId: string): Promise<StoredFormRequest[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('sales_form_requests').select(REQUEST_COLUMNS).eq('inquiry_id', inquiryId).order('created_at').order('id')
  if (error && MISSING_TABLE.has(error.code)) return []
  if (error) throw new Error('The sales form request could not be loaded.')
  const requests = (data ?? []) as Omit<StoredFormRequest, 'participants' | 'notes' | 'roster'>[]
  if (!requests.length) return []
  const ids = requests.map((request) => request.id)
  // The database returns no names and no remarks to a role that may not read them.
  const [people, notes, rosters] = await Promise.all([
    supabase.from('sales_form_participants').select('request_id, position, full_name, email, participant_id').in('request_id', ids).order('position'),
    supabase.from('sales_form_notes').select('request_id, food_restrictions, other_requests').in('request_id', ids),
    Promise.all(requests.map((request) => request.request_type === 'registration' ? supabase.rpc('sales_form_roster', { p_request_id: request.id }) : { data: null, error: null })),
  ])
  if (people.error || notes.error || rosters.some((roster) => roster.error)) throw new Error('The names of the sales form request could not be loaded.')
  return requests.map((request, index) => ({
    ...request,
    participants: (people.data ?? []).filter((person) => person.request_id === request.id),
    notes: (notes.data ?? []).find((note) => note.request_id === request.id) ?? null,
    roster: (rosters[index].data ?? null) as StoredFormRequest['roster'],
  }))
}

/** Whether a lead came from a registration. A registration needs no Qualify step. */
export async function getRegistrationLeads(inquiryIds: string[]): Promise<Set<string>> {
  if (!inquiryIds.length) return new Set()
  const supabase = await createClient()
  const { data } = await supabase.from('sales_form_requests').select('inquiry_id').eq('request_type', 'registration').is('order_line_id', null).in('inquiry_id', inquiryIds)
  return new Set((data ?? []).map((row) => row.inquiry_id as string))
}

const BILLING_COLUMNS = 'customer_id, contact_id, registered_name, tin, branch_code, tax_classification, tax_agency, tax_certificate_number, address, city, postal_code, country, finance_copied_at, finance_copied_by, updated_at'

/** Null: no details on record. Undefined: the database holds no billing details yet, so the panel stays away. */
export async function getBilling(customerId: string): Promise<StoredBilling | null | undefined> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('customer_billing').select(BILLING_COLUMNS).eq('customer_id', customerId).maybeSingle()
  if (error && MISSING_TABLE.has(error.code)) return undefined
  if (error) throw new Error('The billing details could not be loaded.')
  return data as StoredBilling | null
}
