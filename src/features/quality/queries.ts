import { sessionDateKey } from '@/features/delivery/calendar'
import { displaySessionNumber } from '@/features/delivery/rules'
import { hasMarketingOps } from '@/features/marketing/opsQueries'
import { displayNumber } from '@/features/sales/rules'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { QualityData } from './rules'

type Result<Row> = { data: Row[] | null; error: unknown }

function need<Row>(result: Result<Row>, what: string): Row[] {
  if (result.error) throw new Error(`${what} could not be loaded.`)
  return result.data ?? []
}

/** A role without access to a table reads no rows of that table. The finding then stays empty for that role. */
const soft = <Row,>(result: Result<Row>): Row[] => (result.error ? [] : result.data ?? [])

/**
 * Reads the columns the data quality rules need, under the signed-in role. Every growing table is read in full, in a fixed order.
 * This page is a whole-catalogue check, so a page of rows is not enough here.
 */
export async function getQualityData(): Promise<QualityData> {
  const supabase = await createClient()
  const ops = await hasMarketingOps()
  const [courses, categories, prices, trainers, qualifications, sessions, blocks, customers, contacts, leads, drafts, orders, sessionListings, courseListings, campaigns, touches] = await Promise.all([
    supabase.from('courses').select('id, code, title, category_id, duration_minutes, default_capacity, default_min_participants, is_active, webshop_url').order('code').limit(1000),
    supabase.from('categories').select('id, is_active').limit(1000),
    fetchAll<QualityData['prices'][number]>((from, to) => supabase.from('course_prices').select('course_id, is_active').order('id').range(from, to)),
    supabase.from('trainers').select('id, name, is_active').order('name').limit(1000),
    fetchAll<QualityData['qualifications'][number]>((from, to) => supabase.from('trainer_courses').select('trainer_id, course_id, qualified_until, is_active').order('id').range(from, to)),
    fetchAll<{ id: string; session_number: number; course_id: string; trainer_id: string | null; status: string; offering_type: string; publication_status: string; starts_at: string }>((from, to) => supabase.from('sessions').select('id, session_number, course_id, trainer_id, status, offering_type, publication_status, starts_at').order('starts_at').order('id').range(from, to)),
    fetchAll<QualityData['blocks'][number]>((from, to) => supabase.from('session_schedule_blocks').select('session_id, trainer_id, starts_at, ends_at').not('trainer_id', 'is', null).order('starts_at').order('id').range(from, to)),
    fetchAll<QualityData['customers'][number]>((from, to) => supabase.from('customers').select('id, name, status, sap_customer_number').order('name').order('id').range(from, to)),
    fetchAll<QualityData['contacts'][number]>((from, to) => supabase.from('contacts').select('id, customer_id, full_name, email, phone, is_active').order('id').range(from, to)),
    fetchAll<{ id: string; inquiry_number: number; customer_id: string; owner_id: string | null; status: string; channel: string | null; follow_up_on: string | null }>((from, to) => supabase.from('inquiries').select('id, inquiry_number, customer_id, owner_id, status, channel, follow_up_on').order('inquiry_number').range(from, to)),
    fetchAll<{ id: string; quotation_number: number; status: string; quotation_lines: { count: number }[] }>((from, to) => supabase.from('quotations').select('id, quotation_number, status, quotation_lines(count)').eq('status', 'draft').order('quotation_number').range(from, to)),
    fetchAll<{ id: string; order_number: number; customer_id: string; status: string }>((from, to) => supabase.from('orders').select('id, order_number, customer_id, status').order('order_number').range(from, to)),
    fetchAll<QualityData['sessionListings'][number]>((from, to) => supabase.from('session_webshop').select(ops ? 'session_id, docebo_id, discrepancy_status' : 'session_id, docebo_id').order('session_id').range(from, to) as unknown as PromiseLike<Result<QualityData['sessionListings'][number]>>),
    supabase.from('course_webshop').select(ops ? 'course_id, pimcore_id, discrepancy_status' : 'course_id, pimcore_id').limit(1000) as unknown as PromiseLike<Result<QualityData['courseListings'][number]>>,
    ops ? supabase.from('campaigns').select('id, code, name, status, owner_id, tracking_url, utm_campaign').order('code').limit(1000) : Promise.resolve({ data: null, error: null }),
    ops ? fetchAll<{ inquiry_id: string }>((from, to) => supabase.from('lead_campaign_touches').select('inquiry_id').order('inquiry_id').order('campaign_id').range(from, to)) : Promise.resolve({ data: null, error: null }),
  ])
  return {
    courses: need(courses, 'Courses'),
    categories: need(categories, 'Categories'),
    prices: soft(prices),
    trainers: need(trainers, 'Trainers'),
    qualifications: soft(qualifications),
    sessions: need(sessions, 'Sessions').map((session) => ({ ...session, session_number: displaySessionNumber(session.session_number), starts_on: sessionDateKey(session) })),
    blocks: soft(blocks),
    customers: soft(customers),
    contacts: soft(contacts),
    leads: soft(leads).map((lead) => ({ ...lead, inquiry_number: displayNumber('INQ', lead.inquiry_number) })),
    quotations: soft(drafts).map((item) => ({ id: item.id, quotation_number: displayNumber('Q', item.quotation_number), status: item.status, lines: item.quotation_lines?.[0]?.count ?? 0 })),
    orders: soft(orders).map((order) => ({ ...order, order_number: displayNumber('ORD', order.order_number) })),
    sessionListings: soft(sessionListings),
    courseListings: soft(courseListings),
    // A role without campaign access reads an empty list, and the campaign findings stay empty.
    campaigns: ops ? soft(campaigns as Result<NonNullable<QualityData['campaigns']>[number]>) : null,
    leadsWithCampaign: ops ? soft(touches as Result<{ inquiry_id: string }>).map((item) => item.inquiry_id) : null,
  }
}
