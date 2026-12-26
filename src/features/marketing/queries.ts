import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { MarketingWorkspace } from './types'

export async function getMarketingWorkspace(): Promise<MarketingWorkspace> {
  const supabase = await createClient()
  const [courses, sessions, requests, prices] = await Promise.all([
    fetchAll((from, to) => supabase.from('course_webshop').select('course_id, pimcore_id, is_live').order('course_id').range(from, to)),
    fetchAll((from, to) => supabase.from('session_webshop').select('session_id, docebo_id, is_live, listed_starts_at').order('session_id').range(from, to)),
    fetchAll((from, to) => supabase.from('marketing_requests').select('id, request_number, kind, title, details, needed_by, status, response_note, version, requested_by, session_id, created_at, updated_at').order('needed_by').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('course_prices').select('course_id, learning_type').eq('is_active', true).order('id').range(from, to)),
  ])
  if (courses.error || sessions.error || requests.error || prices.error) throw new Error('Marketing data could not be loaded.')
  return {
    courses: (courses.data ?? []) as MarketingWorkspace['courses'],
    sessions: (sessions.data ?? []) as MarketingWorkspace['sessions'],
    requests: (requests.data ?? []) as MarketingWorkspace['requests'],
    prices: (prices.data ?? []) as MarketingWorkspace['prices'],
  }
}
