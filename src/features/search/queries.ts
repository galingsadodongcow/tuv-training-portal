import { createClient } from '@/lib/supabase/server'
import { SEARCH_LIMIT, type SearchHit } from './results'

export type SearchAnswer = { state: 'ok'; hits: SearchHit[] } | { state: 'waiting' } | { state: 'failed' }

/** Searches as the signed-in person. "waiting": the database update with the search is not applied yet. */
export async function searchPortal(words: string): Promise<SearchAnswer> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('global_search', { p_q: words, p_limit: SEARCH_LIMIT })
  if (error) return { state: ['PGRST202', '42883'].includes(error.code) ? 'waiting' : 'failed' }
  return { state: 'ok', hits: (data ?? []) as SearchHit[] }
}
