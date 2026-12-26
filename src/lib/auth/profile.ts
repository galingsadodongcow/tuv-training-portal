import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import type { Profile, Role } from '@/types/auth'
import { ROLES } from '@/types/auth'

const COLUMNS = 'id, full_name, role, is_active, is_sales_supervisor'
const RECHECK_MS = 5 * 60_000
let marketingColumn: boolean | null = null
let checkedAt = 0

function isRole(value: unknown): value is Role {
  return typeof value === 'string' && ROLES.includes(value as Role)
}

export const getCurrentProfile = cache(async (): Promise<Profile | null> => {
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const userId = claimsData?.claims?.sub
  if (!userId) return null

  // The Marketing capability column arrives with a later database update. Until then the profile is read without it.
  const read = (columns: string) => supabase.from('profiles').select(columns).eq('id', userId).maybeSingle()
  const useColumn = marketingColumn !== false || Date.now() - checkedAt > RECHECK_MS
  let { data, error } = await read(useColumn ? `${COLUMNS}, is_marketing` : COLUMNS) as { data: Record<string, unknown> | null; error: { code?: string } | null }
  if (useColumn) {
    checkedAt = Date.now()
    marketingColumn = !(error && ['42703', 'PGRST204'].includes(error.code ?? ''))
    if (!marketingColumn) ({ data, error } = await read(COLUMNS) as { data: Record<string, unknown> | null; error: { code?: string } | null })
  }

  if (error || !data || !isRole(data.role)) return null
  return data as unknown as Profile
})
