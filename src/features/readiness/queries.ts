import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { WebshopFacts, WebshopKnown } from './readiness'

/** The webshop records the portal holds. Each source says whether it loaded, so a failed read is not taken for "no record". */
export async function getWebshopFacts(): Promise<{ facts: WebshopFacts; known: WebshopKnown }> {
  const supabase = await createClient()
  const [courses, sessions, prices] = await Promise.all([
    fetchAll((from, to) => supabase.from('course_webshop').select('course_id, pimcore_id, is_live').order('course_id').range(from, to)),
    fetchAll((from, to) => supabase.from('session_webshop').select('session_id, docebo_id, is_live, listed_starts_at').order('session_id').range(from, to)),
    fetchAll((from, to) => supabase.from('course_prices').select('course_id, learning_type').eq('is_active', true).order('id').range(from, to)),
  ])
  return {
    facts: { courses: courses.data as WebshopFacts['courses'], sessions: sessions.data as WebshopFacts['sessions'], prices: prices.data as WebshopFacts['prices'] },
    known: { listings: !courses.error && !sessions.error, prices: !prices.error },
  }
}
