import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { DEFAULT_SETTINGS, readSettings, type ListValue, type MarketingSettings, type SettingValue } from './settings'

const RECHECK_MS = 5 * 60_000
let known: boolean | null = null
let checkedAt = 0

/** True when the database holds the Marketing settings update. Until then the approved values apply and nothing is editable. */
export async function hasMarketingSettings(): Promise<boolean> {
  if (process.env.MARKETING_SETTINGS === 'off') return false
  if (known === true || (known === false && Date.now() - checkedAt < RECHECK_MS)) return known
  const supabase = await createClient()
  const { error } = await supabase.from('marketing_settings').select('key').limit(1)
  checkedAt = Date.now()
  known = !error
  return known
}

/**
 * The settings in use, once per request. Without the database update the approved values apply.
 * With it, a failed read is an error: a page never shows indicators from thresholds it could not read.
 */
export const getMarketingSettings = cache(async (): Promise<MarketingSettings> => {
  if (!(await hasMarketingSettings())) return DEFAULT_SETTINGS
  const supabase = await createClient()
  const { data, error } = await supabase.from('marketing_settings').select('key, value, version')
  if (error) throw new Error('The Marketing settings could not be loaded.')
  return readSettings(data ?? [])
})

export interface SettingChange { id: number; key: string; old_value: SettingValue | null; new_value: SettingValue; reason: string; changed_by: string | null; changed_at: string }

export async function getSettingHistory(limit = 50): Promise<SettingChange[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('marketing_setting_history').select('id, key, old_value, new_value, reason, changed_by, changed_at').order('changed_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error) throw new Error('The history of the settings could not be loaded.')
  return (data ?? []) as SettingChange[]
}

export async function getListValues(): Promise<ListValue[]> {
  if (!(await hasMarketingSettings())) return []
  const supabase = await createClient()
  const { data, error } = await supabase.from('marketing_list_values').select('id, list, label, is_active').order('list').order('label').limit(1000)
  if (error) throw new Error('The Marketing lists could not be loaded.')
  return (data ?? []) as ListValue[]
}

/** Open requests whose date came from the service level: the ones a recalculation looks at. */
export async function countServiceLevelRequests(): Promise<number> {
  const supabase = await createClient()
  const { count, error } = await supabase.from('marketing_requests').select('id', { count: 'exact', head: true }).in('status', ['new', 'in_progress', 'awaiting_info']).eq('due_agreed', false)
  if (error) throw new Error('The open requests could not be counted.')
  return count ?? 0
}
