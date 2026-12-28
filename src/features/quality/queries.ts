import { manilaDateKey, sessionDateKey } from '@/features/delivery/calendar'
import { displaySessionNumber } from '@/features/delivery/rules'
import { hasMarketingOps } from '@/features/marketing/opsQueries'
import { displayNumber } from '@/features/sales/rules'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import { sourceStateOf, type QualityData, type SourceKey, type SourceStates } from './rules'

type Result<Row> = { data: Row[] | null; error: unknown }

export interface QualityRead { data: QualityData; sources: SourceStates }

/**
 * Reads the columns the data quality rules need, under the signed-in role. Every table is read in full, in a fixed order,
 * so nothing is cut at 1,000 rows. This page is a whole-catalogue check, so a page of rows is not enough here.
 * Each read reports its own state. A failed read gives no rows and the state says so: the checks that need it get no answer.
 */
export async function getQualityData(): Promise<QualityRead> {
  const supabase = await createClient()
  const ops = await hasMarketingOps()
  const sources = {} as SourceStates
  const read = async <Row,>(key: SourceKey, run: () => PromiseLike<Result<Row>>): Promise<Row[]> => {
    try {
      const result = await run()
      sources[key] = sourceStateOf(result.error, result.data?.length ?? 0)
      return result.error ? [] : result.data ?? []
    } catch (error) {
      sources[key] = sourceStateOf(error ?? new Error('fetch failed'), 0)
      return []
    }
  }
  const absent = (key: SourceKey) => { sources[key] = 'update_required'; return null }
  const [courses, categories, prices, trainers, qualifications, sessions, blocks, customers, contacts, leads, drafts, orders, sessionListings, courseListings, campaigns, touches] = await Promise.all([
    read('courses', () => fetchAll<QualityData['courses'][number]>((from, to) => supabase.from('courses').select('id, code, title, category_id, duration_minutes, default_capacity, default_min_participants, is_active, webshop_url').order('code').order('id').range(from, to))),
    read('categories', () => fetchAll<QualityData['categories'][number]>((from, to) => supabase.from('categories').select('id, is_active').order('id').range(from, to))),
    read('prices', () => fetchAll<QualityData['prices'][number]>((from, to) => supabase.from('course_prices').select('course_id, is_active').order('id').range(from, to))),
    read('trainers', () => fetchAll<QualityData['trainers'][number]>((from, to) => supabase.from('trainers').select('id, name, is_active').order('name').order('id').range(from, to))),
    read('qualifications', () => fetchAll<QualityData['qualifications'][number]>((from, to) => supabase.from('trainer_courses').select('trainer_id, course_id, qualified_until, is_active').order('id').range(from, to))),
    read('sessions', () => fetchAll<{ id: string; session_number: number; course_id: string; trainer_id: string | null; status: string; offering_type: string; publication_status: string; starts_at: string; ends_at: string }>((from, to) => supabase.from('sessions').select('id, session_number, course_id, trainer_id, status, offering_type, publication_status, starts_at, ends_at').order('starts_at').order('id').range(from, to))),
    read('blocks', () => fetchAll<QualityData['blocks'][number]>((from, to) => supabase.from('session_schedule_blocks').select('session_id, trainer_id, starts_at, ends_at').not('trainer_id', 'is', null).order('starts_at').order('id').range(from, to))),
    read('customers', () => fetchAll<QualityData['customers'][number]>((from, to) => supabase.from('customers').select('id, name, status, sap_customer_number, is_own_company').order('name').order('id').range(from, to))),
    read('contacts', () => fetchAll<QualityData['contacts'][number]>((from, to) => supabase.from('contacts').select('id, customer_id, full_name, email, phone, is_active').order('id').range(from, to))),
    read('leads', () => fetchAll<{ id: string; inquiry_number: number; customer_id: string; owner_id: string | null; status: string; channel: string | null; follow_up_on: string | null }>((from, to) => supabase.from('inquiries').select('id, inquiry_number, customer_id, owner_id, status, channel, follow_up_on').order('inquiry_number').range(from, to))),
    read('quotations', () => fetchAll<{ id: string; quotation_number: number; status: string; quotation_lines: { count: number }[] }>((from, to) => supabase.from('quotations').select('id, quotation_number, status, quotation_lines(count)').eq('status', 'draft').order('quotation_number').range(from, to))),
    read('orders', () => fetchAll<{ id: string; order_number: number; customer_id: string; status: string }>((from, to) => supabase.from('orders').select('id, order_number, customer_id, status').order('order_number').range(from, to))),
    read('sessionListings', () => fetchAll<QualityData['sessionListings'][number]>((from, to) => supabase.from('session_webshop').select(ops ? 'session_id, docebo_id, discrepancy_status' : 'session_id, docebo_id').order('session_id').range(from, to) as unknown as PromiseLike<Result<QualityData['sessionListings'][number]>>)),
    read('courseListings', () => fetchAll<QualityData['courseListings'][number]>((from, to) => supabase.from('course_webshop').select(ops ? 'course_id, pimcore_id, discrepancy_status' : 'course_id, pimcore_id').order('course_id').range(from, to) as unknown as PromiseLike<Result<QualityData['courseListings'][number]>>)),
    ops ? read('campaigns', () => fetchAll<NonNullable<QualityData['campaigns']>[number]>((from, to) => supabase.from('campaigns').select('id, code, name, status, owner_id, tracking_url, utm_campaign').order('code').order('id').range(from, to))) : absent('campaigns'),
    ops ? read('leadsWithCampaign', () => fetchAll<{ inquiry_id: string }>((from, to) => supabase.from('lead_campaign_touches').select('inquiry_id').order('inquiry_id').order('campaign_id').range(from, to))) : absent('leadsWithCampaign'),
  ])
  const data: QualityData = {
    courses, categories, prices, trainers, qualifications,
    sessions: sessions.map((session) => ({ ...session, session_number: displaySessionNumber(session.session_number), starts_on: sessionDateKey(session), ends_on: manilaDateKey(session.ends_at) })),
    blocks: blocks.map((block) => ({ ...block, starts_on: manilaDateKey(block.starts_at) })),
    customers, contacts,
    leads: leads.map((lead) => ({ ...lead, inquiry_number: displayNumber('INQ', lead.inquiry_number) })),
    quotations: drafts.map((item) => ({ id: item.id, quotation_number: displayNumber('Q', item.quotation_number), status: item.status, lines: item.quotation_lines?.[0]?.count ?? 0 })),
    orders: orders.map((order) => ({ ...order, order_number: displayNumber('ORD', order.order_number) })),
    sessionListings, courseListings,
    campaigns,
    leadsWithCampaign: touches ? touches.map((item) => item.inquiry_id) : null,
  }
  return { data, sources }
}
