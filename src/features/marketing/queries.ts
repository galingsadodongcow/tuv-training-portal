import { createClient } from '@/lib/supabase/server'
import type { MarketingWorkspace } from './types'

export async function getMarketingWorkspace(): Promise<MarketingWorkspace> {
  const supabase = await createClient()
  const [courses, sessions, requests] = await Promise.all([
    supabase.from('course_webshop').select('course_id, pimcore_id, is_live'),
    supabase.from('session_webshop').select('session_id, docebo_id, is_live, listed_starts_at'),
    supabase.from('marketing_requests').select('id, request_number, kind, title, details, needed_by, status, response_note, version, requested_by, session_id').order('needed_by'),
  ])
  if (courses.error || sessions.error || requests.error) throw new Error('Marketing data could not be loaded.')
  return {
    courses: (courses.data ?? []) as MarketingWorkspace['courses'],
    sessions: (sessions.data ?? []) as MarketingWorkspace['sessions'],
    requests: (requests.data ?? []) as MarketingWorkspace['requests'],
  }
}
