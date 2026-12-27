'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { MARKETING_LISTS, SETTING_FIELDS, SETTING_KEYS, SETTING_LABELS, settingFault, type MarketingList, type SettingKey } from './settings'
import { hasMarketingSettings } from './settingsQueries'

const PATH = '/marketing/settings'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()

function finish(kind: 'message' | 'error', message: string, query: Record<string, string> = {}): never {
  const params = new URLSearchParams(query)
  params.set(kind, message)
  redirect(`${PATH}?${params}`)
}

function databaseMessage(error: { code?: string; message: string }): string {
  if (['23514', 'P0002'].includes(error.code ?? '') && !error.message.includes('violates')) return `${error.message.split('\n')[0]}.`
  if (error.code === '42501') return 'Marketing access is needed for this change.'
  if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')) return 'This needs a database update that is waiting.'
  return 'The change could not be saved.'
}

async function allowed(query: Record<string, string> = {}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageMarketingAs(profile)) finish('error', 'Marketing access is needed for this change.', query)
  if (!(await hasMarketingSettings())) finish('error', 'Settings need a database update that is waiting.', query)
}

function done(): void {
  // Indicators on the Marketing, Training and Overview pages follow the settings.
  revalidatePath('/marketing', 'layout')
  revalidatePath('/training', 'layout')
  revalidatePath('/overview')
  revalidatePath('/my-work')
}

export async function saveSettingAction(formData: FormData) {
  const key = text(formData, 'key') as SettingKey
  if (!SETTING_KEYS.includes(key)) finish('error', 'Choose a setting.')
  const here = { edit: key }
  await allowed(here)
  const value: Record<string, number> = {}
  for (const field of SETTING_FIELDS[key]) {
    const raw = text(formData, field.name)
    if (!/^\d{1,3}$/.test(raw)) finish('error', `${field.label}: enter a whole number.`, here)
    value[field.name] = Number(raw)
  }
  const fault = settingFault(key, value)
  if (fault) finish('error', fault, here)
  const reason = text(formData, 'reason')
  if (reason.length < 5) finish('error', 'Give a reason for the change.', here)
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_marketing_setting', { p_key: key, p_value: value, p_version: Number(text(formData, 'version')) || 0, p_reason: reason })
  if (error) finish('error', databaseMessage(error), here)
  done()
  finish('message', key === 'service_days'
    ? 'Service levels saved. Dates already on requests stay. Use the recalculation below to move them.'
    : `${SETTING_LABELS[key]} saved. The pages use the new values from now on.`)
}

export async function recalculateDueDatesAction(formData: FormData) {
  const here = { recalculate: '1' }
  await allowed(here)
  const reason = text(formData, 'reason')
  if (reason.length < 5) finish('error', 'Give a reason for the recalculation.', here)
  if (text(formData, 'confirm') !== 'yes') finish('error', 'Confirm the recalculation first.', here)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('recalculate_marketing_due_dates', { p_reason: reason })
  if (error) finish('error', databaseMessage(error), here)
  done()
  const moved = Number(data) || 0
  finish('message', moved === 0 ? 'Recalculated. Every date already matched the service levels.' : `Recalculated. ${moved} due ${moved === 1 ? 'date' : 'dates'} moved. Each request shows the move in its history.`)
}

export async function saveListValueAction(formData: FormData) {
  const list = text(formData, 'list') as MarketingList
  const id = text(formData, 'id')
  const here: Record<string, string> = MARKETING_LISTS.includes(list) ? { list } : {}
  await allowed(here)
  const supabase = await createClient()
  if (id) {
    if (!UUID.test(id)) finish('error', 'Value not found.', here)
    const active = text(formData, 'is_active') === 'true'
    const { error } = await supabase.rpc('save_marketing_list_value', { p_id: id, p_list: null, p_label: null, p_is_active: active })
    if (error) finish('error', databaseMessage(error), here)
    revalidatePath('/marketing', 'layout')
    finish('message', active ? 'Value switched on.' : 'Value switched off. Campaigns that hold it keep it.', here)
  }
  if (!MARKETING_LISTS.includes(list)) finish('error', 'Choose a list.')
  const label = text(formData, 'label').replace(/\s+/g, ' ')
  if (label.length < 2 || label.length > 60) finish('error', 'A value has 2 to 60 characters.', here)
  const { error } = await supabase.rpc('save_marketing_list_value', { p_id: null, p_list: list, p_label: label, p_is_active: null })
  if (error) finish('error', databaseMessage(error), here)
  revalidatePath('/marketing', 'layout')
  finish('message', 'Value added.', here)
}
