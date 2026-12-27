import { createClient } from '@/lib/supabase/server'
import type { MarketingChange } from './today'

/** Marks this visit and gives the end of the last one. `ready` is false until the database holds the update. */
export async function recordMarketingVisit(): Promise<{ ready: boolean; since: string | null }> {
  const { data, error } = await (await createClient()).rpc('marketing_visit')
  return error ? { ready: false, since: null } : { ready: true, since: data as string | null }
}

export async function getMarketingChanges(since: string): Promise<MarketingChange[]> {
  const { data, error } = await (await createClient()).rpc('marketing_changes', { p_since: since })
  if (error) throw new Error('The changes could not be loaded.')
  return (data ?? []) as MarketingChange[]
}
