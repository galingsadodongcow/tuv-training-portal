import { currentManilaDate } from '@/features/delivery/calendar'
import { pageRows, readListState, type ListState } from '@/lib/listState'
import { readListPage, readWholeList, type ListResult } from '@/lib/supabase/listPage'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { LEAD_COLUMNS, LEAD_PAGE_SIZE, ownerView, type LeadColumn, type LeadQuery } from './leadList'
import { CUSTOMER_COLUMNS, type CustomerColumn } from '@/features/customers/customerList'
import { isOverdueInquiry } from './rules'
import type { Inquiry } from './types'
import { duplicateLeadsSince, OPEN_LEAD_STATUSES, similarLeads, type SimilarLead } from './duplicateLeads'
import { getCustomerLookup } from './customerLookup'
import { getRegistrationLeads } from '@/features/salesForm/queries'

type Query = Record<string, string | undefined>

export interface LeadRow extends Inquiry { customer_name: string | null; contact_name: string | null; course_label: string | null; owner_name: string | null; quotation_id: string | null; quotation_number: number | null; import_kind: 'order' | 'enquiry' | null; is_registration?: boolean }
export interface LeadCounts { desk: number; mine: number; unassigned: number; open: number; all: number }
export interface LeadListData extends ListResult<LeadRow, LeadCounts> { state: ListState<LeadColumn>; owner: string; salesProfiles: { id: string; full_name: string }[] }

const leadState = (query: Query) => readListState(query, LEAD_COLUMNS, { sort: 'lead', dir: 'desc' })
const quotationState = (query: Query) => readListState(query, QUOTATION_COLUMNS, { sort: 'quotation', dir: 'desc' })
const orderState = (query: Query) => readListState(query, ORDER_COLUMNS, { sort: 'order', dir: 'desc' })
const directoryState = (query: Query) => readListState(query, CUSTOMER_COLUMNS, { sort: 'customer', dir: 'asc' })

// What a view asks the database for. The page on screen and its export use the same values.
const common = (query: Query, state: ListState<string>) => ({ p_search: query.q?.trim() ?? '', p_sort: state.sort, p_dir: state.dir })
const leadArgs = (query: Query, profile: Profile) => ({ ...common(query, leadState(query)), p_owner: ownerView(query, profile), p_status: query.status === OVERDUE ? '' : query.status ?? '' })
const quotationArgs = (query: Query) => ({ ...common(query, quotationState(query)), p_status: query.status ?? '' })
const orderArgs = (query: Query) => ({ ...common(query, orderState(query)), p_status: query.status ?? '' })
const directoryArgs = (query: Query) => ({ ...common(query, directoryState(query)), p_stage: query.stage ?? '', p_industry: query.industry ?? '', p_missing_sap: query.sap === 'missing' })

/** Open leads whose follow-up date has passed. The database lists the open ones, the date rule is the one of My Work. */
const OVERDUE = 'overdue'

export async function exportLeads(query: Query, profile: Profile): Promise<LeadRow[]> {
  const rows = await readWholeList<LeadRow>('lead_list', leadArgs(query, profile))
  const today = currentManilaDate()
  return query.status === OVERDUE ? rows.filter((row) => isOverdueInquiry(row, today)) : rows
}
export const exportQuotations = (query: Query) => readWholeList<QuotationRow>('quotation_list', quotationArgs(query))
export const exportOrders = (query: Query) => readWholeList<OrderRow>('order_list', orderArgs(query))
export const exportCustomers = (query: Query) => readWholeList<DirectoryRow>('customer_directory', directoryArgs(query))

/** One page of leads for the view in the address. Search, owner view, status, sorting and counts come from the database. */
export async function getLeadList(query: LeadQuery, profile: Profile): Promise<LeadListData> {
  const state = leadState(query)
  const owner = ownerView(query, profile)
  const supabase = await createClient()
  const [result, people] = await Promise.all([
    readListPage<LeadRow, LeadCounts>('lead_list', leadArgs(query, profile), state.page, LEAD_PAGE_SIZE),
    supabase.from('profiles').select('id, full_name').eq('is_active', true).eq('role', 'sales').order('full_name'),
  ])
  if (people.error) throw new Error('The sales team could not be loaded.')
  const page = query.status === OVERDUE ? pageRows(await exportLeads(query, profile), state.page, LEAD_PAGE_SIZE) : result.page
  const registrations = await getRegistrationLeads(page.rows.filter((row) => row.channel === 'sales_form').map((row) => row.id))
  const rows = page.rows.map((row) => registrations.has(row.id) ? { ...row, is_registration: true } : row)
  return { ...result, page: { ...page, rows }, state, owner, salesProfiles: people.data ?? [] }
}

/** Open leads that nobody owns, counted by the same function as the list. */
export async function getUnassignedLeadCount(): Promise<number> {
  const args = { p_search: '', p_sort: 'lead', p_dir: 'desc', p_owner: 'unassigned', p_status: '' }
  return (await readListPage<LeadRow, LeadCounts>('lead_list', args, 1, 1)).counts.unassigned
}

export const QUOTATION_COLUMNS = ['quotation', 'customer', 'owner', 'discount', 'approval', 'status', 'priority'] as const
export const ORDER_COLUMNS = ['order', 'customer', 'owner', 'requested', 'status', 'priority'] as const
/** "Sort by": the most urgent quotation is the open one that ends soonest, the most urgent order the active one that starts soonest. */
export const QUOTATION_ORDERS = [['quotation.desc', 'Newest first'], ['quotation.asc', 'Oldest first'], ['priority.asc', 'Most urgent first']] as const
export const ORDER_ORDERS = [['order.desc', 'Newest first'], ['order.asc', 'Oldest first'], ['priority.asc', 'Most urgent first']] as const
export interface QuotationRow { id: string; quotation_number: number; customer_id: string; owner_id: string; status: string; valid_until: string | null; discount_percent: number; effective_discount_percent?: number | null; approval_status: string; customer_name: string | null; owner_name: string | null }
export interface QuotationCounts { open: number; pending: number; accepted: number; all: number }
export interface OrderRow { id: string; order_number: number; customer_id: string; sales_owner_id: string; status: string; requested_start_date: string | null; customer_name: string | null; owner_name: string | null }
export interface OrderCounts { active: number; draft: number; returned: number; all: number }
export type QuotationListData = ListResult<QuotationRow, QuotationCounts> & { state: ListState<(typeof QUOTATION_COLUMNS)[number]> }
export type OrderListData = ListResult<OrderRow, OrderCounts> & { state: ListState<(typeof ORDER_COLUMNS)[number]> }

export async function getQuotationList(query: Query): Promise<QuotationListData> {
  const state = quotationState(query)
  return { ...await readListPage<QuotationRow, QuotationCounts>('quotation_list', quotationArgs(query), state.page), state }
}

export async function getOrderList(query: Query): Promise<OrderListData> {
  const state = orderState(query)
  return { ...await readListPage<OrderRow, OrderCounts>('order_list', orderArgs(query), state.page), state }
}

export async function getSalesCounts(): Promise<{ pipeline: number; quotations: number; orders: number }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('sales_counts')
  if (error || !data) throw new Error('The sales counts could not be loaded.')
  return data as { pipeline: number; quotations: number; orders: number }
}

/** What the "New inquiry" form needs. Read only when the form is open. */
export async function getInquiryFormOptions(customerId?: string) {
  const { fetchAll } = await import('@/lib/supabase/fetchAll')
  const supabase = await createClient()
  const [lookup, courses, people] = await Promise.all([
    getCustomerLookup(customerId),
    fetchAll((from, to) => supabase.from('courses').select('id, code, title').eq('is_active', true).order('title').order('id').range(from, to)),
    supabase.from('profiles').select('id, full_name').eq('is_active', true).eq('role', 'sales').order('full_name'),
  ])
  if (courses.error || people.error) throw new Error('The form data could not be loaded.')
  return {
    lookup,
    courses: (courses.data ?? []) as { id: string; code: string; title: string }[],
    salesProfiles: people.data ?? [],
  }
}

/** Open leads of the last 30 days that a new inquiry of this customer possibly repeats, newest first. */
export async function getSimilarLeads(customerId: string, courseId: string | null): Promise<SimilarLead[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('inquiries').select('id, inquiry_number, course_id, owner_id, status, requirement_summary, created_at')
    .eq('customer_id', customerId).in('status', [...OPEN_LEAD_STATUSES]).gte('created_at', duplicateLeadsSince(new Date())).order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error('The open leads of this customer could not be read.')
  return similarLeads((data ?? []) as SimilarLead[], courseId)
}

export interface DirectoryRow { id: string; name: string; is_own_company?: boolean; email_domain: string | null; industry: string | null; address: string | null; sap_customer_number: string | null; status: string; active_contacts: number; first_contact: string | null; open_leads: number; first_open_lead: string | null; orders: number; stage: 'prospect' | 'customer' | 'archived' }
export interface DirectoryCounts { companies: number; customers: number; prospects: number; without_sap: number; archived: number; all: number }
export type DirectoryData = ListResult<DirectoryRow, DirectoryCounts> & { state: ListState<CustomerColumn>; industries: string[] }

export async function getCustomerDirectory(query: Query): Promise<DirectoryData> {
  const state = directoryState(query)
  const result = await readListPage<DirectoryRow, DirectoryCounts>('customer_directory', directoryArgs(query), state.page)
  return { ...result, state, industries: (result.raw.industries ?? []) as string[] }
}
