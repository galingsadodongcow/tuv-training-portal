import { fetchAll } from '@/lib/supabase/fetchAll'
import { readCommercialList, type CommercialListName } from '@/lib/supabase/commercialList'
import { createClient } from '@/lib/supabase/server'
import type { CommercialWorkspace, Contact, Customer } from './types'

// The effective-discount columns arrive with the Wave 13A database update. Until then the lists read without them.
let pricingKnown: boolean | null = null
let pricingCheckedAt = 0

export async function hasEffectivePricing(): Promise<boolean> {
  if (pricingKnown === true || (pricingKnown === false && Date.now() - pricingCheckedAt < 60_000)) return pricingKnown
  const supabase = await createClient()
  const { error } = await supabase.from('quotation_lines').select('list_price').limit(1)
  pricingCheckedAt = Date.now()
  pricingKnown = !error
  return pricingKnown
}

type CommercialPart = keyof CommercialWorkspace

/**
 * The commercial lists this person sees. A page names the lists it needs, for example `getCommercialWorkspace('orders', 'customers')`,
 * and the types refuse a list that was not read. Without names it reads all of them.
 */
export async function getCommercialWorkspace(): Promise<CommercialWorkspace>
export async function getCommercialWorkspace<Part extends CommercialPart>(...parts: Part[]): Promise<Pick<CommercialWorkspace, Part>>
export async function getCommercialWorkspace(...parts: CommercialPart[]): Promise<Partial<CommercialWorkspace>> {
  const supabase = await createClient()
  const needs = (part: CommercialPart) => parts.length === 0 || parts.includes(part)
  // One request returns at most 1,000 rows, so every list that grows is read in pages.
  const quotationColumns = async () => await hasEffectivePricing() ? ', effective_discount_percent, approval_basis, complimentary_reason' : ''
  const lineColumns = async () => await hasEffectivePricing() ? ', list_price' : ''
  // The long lists come whole. Reading them in pages works out the access rules again for every page.
  const whole = async (part: CommercialListName, inPages: () => PromiseLike<{ data: unknown; error: unknown }>) => {
    const data = await readCommercialList(part)
    return data ? { data, error: null } : inPages()
  }
  const reads: Record<CommercialPart, () => PromiseLike<{ data: unknown; error: unknown }>> = {
    customers: () => whole('customers', () => fetchAll((from, to) => supabase.from('customers').select('id, name, email_domain, industry, address, sap_customer_number, status, is_own_company').order('name').order('id').range(from, to))),
    contacts: () => fetchAll((from, to) => supabase.from('contacts').select('id, customer_id, full_name, job_title, email, phone, is_active, created_at').order('full_name').order('id').range(from, to)),
    inquiries: () => whole('inquiries', () => fetchAll((from, to) => supabase.from('inquiries').select('id, inquiry_number, customer_id, contact_id, course_id, owner_id, channel, status, requirement_summary, participant_estimate, next_action, follow_up_on, created_at').order('created_at', { ascending: false }).order('id').range(from, to))),
    quotations: () => whole('quotations', async () => {
      const quotationExtra = await quotationColumns()
      return fetchAll((from, to) => supabase.from('quotations').select('id, quotation_number, inquiry_id, customer_id, contact_id, owner_id, status, discount_percent, approval_status, approved_by, approved_at, issued_at, valid_until, created_at' + quotationExtra).order('created_at', { ascending: false }).order('id').range(from, to))
    }),
    quotationLines: () => whole('quotationLines', async () => {
      const lineExtra = await lineColumns()
      return fetchAll((from, to) => supabase.from('quotation_lines').select('id, quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id' + lineExtra).order('id').range(from, to))
    }),
    orders: () => whole('orders', () => fetchAll((from, to) => supabase.from('orders').select('id, order_number, quotation_id, inquiry_id, customer_id, contact_id, sales_owner_id, operations_owner_id, operations_target_id, status, requested_start_date, delivery_notes, operations_note, handoff_sent_at, reviewed_at, created_at').order('created_at', { ascending: false }).order('id').range(from, to))),
    orderLines: () => whole('orderLines', () => fetchAll((from, to) => supabase.from('order_lines').select('id, order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id').order('id').range(from, to))),
    profiles: () => supabase.from('profiles').select('id, full_name, role, is_sales_supervisor').eq('is_active', true).order('full_name'),
    courses: () => fetchAll((from, to) => supabase.from('courses').select('id, code, title').eq('is_active', true).order('title').order('id').range(from, to)),
    prices: () => fetchAll((from, to) => supabase.from('course_prices').select('course_id, learning_type, amount, currency').eq('is_active', true).order('id').range(from, to)),
    sessions: () => fetchAll((from, to) => supabase.from('sessions').select('id, session_number, course_id, learning_type, starts_at, capacity, minimum_participants, status, offering_type, publication_status').order('starts_at').order('id').range(from, to)),
    reservations: () => fetchAll((from, to) => supabase.from('session_reservations').select('id, session_id, order_line_id, requested_seats, confirmed_seats, waitlisted_seats, status').order('id').range(from, to)),
  }
  const wanted = (Object.keys(reads) as CommercialPart[]).filter(needs)
  const results = await Promise.all(wanted.map((part) => reads[part]()))
  if (results.some((result) => result.error)) throw new Error('Commercial workspace data could not be loaded.')
  return Object.fromEntries(wanted.map((part, index) => [part, results[index].data ?? []])) as Partial<CommercialWorkspace>
}

export interface CustomerDirectoryData {
  customers: Customer[]
  contacts: Contact[]
  inquiries: { id: string; customer_id: string; status: string }[]
  orders: { customer_id: string }[]
}

/** The customer list needs four tables, not the whole commercial workspace. */
export async function getCustomerDirectoryData(): Promise<CustomerDirectoryData> {
  const supabase = await createClient()
  const [customers, contacts, inquiries, orders] = await Promise.all([
    fetchAll((from, to) => supabase.from('customers').select('id, name, email_domain, industry, address, sap_customer_number, status, is_own_company').order('name').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('contacts').select('id, customer_id, full_name, job_title, email, phone, is_active, created_at').order('full_name').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('inquiries').select('id, customer_id, status').order('created_at', { ascending: false }).order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('orders').select('id, customer_id').order('created_at', { ascending: false }).order('id').range(from, to)),
  ])
  if (customers.error || contacts.error || inquiries.error || orders.error) throw new Error('Customer directory data could not be loaded.')

  return {
    customers: (customers.data ?? []) as Customer[],
    contacts: (contacts.data ?? []) as Contact[],
    inquiries: (inquiries.data ?? []) as CustomerDirectoryData['inquiries'],
    orders: (orders.data ?? []) as CustomerDirectoryData['orders'],
  }
}

/** Orders that wait for an Operations person to accept them: the first figure of the order queue. */
export async function getWaitingOrderCount(): Promise<number> {
  const supabase = await createClient()
  const { count, error } = await supabase.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'pending_operations')
  if (error || count === null) throw new Error('The order count could not be loaded.')
  return count
}

/** Every company with the fields the duplicate check reads. Asked for only while a new company is being typed. */
export async function getCustomerNames(): Promise<Customer[]> {
  const supabase = await createClient()
  const { data, error } = await fetchAll((from, to) => supabase.from('customers').select('id, name, email_domain, industry, address, sap_customer_number, status, is_own_company').order('name').order('id').range(from, to))
  if (error) throw new Error('The companies could not be loaded.')
  return (data ?? []) as Customer[]
}

/** The moment of the last change of a quotation. A Manager's decision carries it back. */
export async function getQuotationMoment(quotationId: string): Promise<string | null> {
  const supabase = await createClient()
  const { data } = await supabase.from('quotations').select('updated_at').eq('id', quotationId).maybeSingle()
  return data?.updated_at ?? null
}

export interface QuotationRejection { reason: string; decidedAt: string; decidedBy: string | null; discountPercent: number | null }

/**
 * The latest rejection of a quotation's discount, for people who read the quotation.
 * Null when there is none, and null while the database does not hold the function yet.
 */
export async function getQuotationRejection(quotationId: string): Promise<QuotationRejection | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('quotation_rejection', { p_quotation_id: quotationId })
  const row = error ? null : (Array.isArray(data) ? data[0] : data) as { reason: string | null; decided_at: string; decided_by: string | null; discount_percent: number | null } | null
  if (!row?.reason) return null
  return { reason: row.reason, decidedAt: row.decided_at, decidedBy: row.decided_by, discountPercent: row.discount_percent === null ? null : Number(row.discount_percent) }
}
