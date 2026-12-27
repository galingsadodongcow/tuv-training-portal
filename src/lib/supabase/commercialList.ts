import { cache } from 'react'
import { createClient } from './server'

export type CommercialListName = 'customers' | 'inquiries' | 'quotations' | 'quotationLines' | 'orders' | 'orderLines'

/**
 * One whole sales list in one answer, read once per page load even when two readers ask for it.
 * Null before the database holds the function, or when the read fails: the caller then reads in pages.
 */
export const readCommercialList = cache(async (name: CommercialListName): Promise<Record<string, unknown>[] | null> => {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('commercial_list', { p_part: name })
  return !error && Array.isArray(data) ? data as Record<string, unknown>[] : null
})
