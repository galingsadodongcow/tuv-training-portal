import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { CoverPerson, Delegation } from './rules'

/** Null while the database update with the covers is not applied yet. */
export async function getDelegations(): Promise<Delegation[] | null> {
  const supabase = await createClient()
  const { data, error } = await fetchAll<Delegation>((from, to) => supabase.from('delegations')
    .select('id, owner_id, delegate_id, scope, starts_on, ends_on, reason, created_by, ended_at').order('starts_on', { ascending: false }).order('id').range(from, to))
  if (error) {
    if (['42P01', 'PGRST205'].includes((error as { code?: string }).code ?? '')) return null
    throw new Error('Absences could not be loaded.')
  }
  return data
}

export async function getCoverPeople(): Promise<CoverPerson[]> {
  const { data, error } = await (await createClient()).from('profiles').select('id, full_name, role, is_active, is_sales_supervisor, is_marketing').order('full_name')
  if (error) throw new Error('People could not be loaded.')
  return (data ?? []) as CoverPerson[]
}
