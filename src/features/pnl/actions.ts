'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canConfirmCosts, canConfirmRevenue, canSignPnl } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { parseAmount } from './rules'

function finish(path: string, kind: 'message' | 'error', message: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(message)}`)
}

function value(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function databaseMessage(code: string, message: string): string {
  if (['23514', 'P0002'].includes(code)) return message.split('\n')[0]
  if (code === '42501') return 'Your role does not allow this action.'
  return 'The PnL could not be saved.'
}

async function requireAccess(path: string, allowed: (profile: Profile) => boolean) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !allowed(profile)) finish(path, 'error', 'Your role does not allow this action.')
}

/** Before delivery a save is a forecast, so the message does not call it confirmed. */
async function isDelivered(supabase: Awaited<ReturnType<typeof createClient>>, sessionId: string): Promise<boolean> {
  const { data } = await supabase.from('sessions').select('status').eq('id', sessionId).maybeSingle()
  return data?.status === 'completed'
}

function refresh(path: string) {
  revalidatePath('/pnl')
  revalidatePath('/my-work')
  revalidatePath(path)
}

export async function confirmRevenueAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const path = `/pnl/${sessionId}`
  await requireAccess(path, canConfirmRevenue)
  const revenue = parseAmount(value(formData, 'revenue'))
  if (revenue === null) finish(path, 'error', 'Enter the revenue as a number with up to two decimals, for example 125000 or 125,000.50.')
  const supabase = await createClient()
  const reason = value(formData, 'difference_reason')
  // The reason argument arrives with the Wave 13B database update. Without a reason the earlier call still works.
  const { data, error } = await supabase.rpc('confirm_session_revenue', reason
    ? { p_session_id: sessionId, p_revenue: revenue, p_reason: reason }
    : { p_session_id: sessionId, p_revenue: revenue })
  if (error) finish(path, 'error', databaseMessage(error.code, error.message))
  refresh(path)
  finish(path, 'message', data === 'pending_approval' ? 'Revenue confirmed. The PnL is ready for sign-off.' : await isDelivered(supabase, sessionId) ? 'Revenue confirmed. Sign-off opens when both teams confirm the actual figures.' : 'Revenue forecast saved. Confirm the actual figures after delivery.')
}

export async function confirmCostsAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const path = `/pnl/${sessionId}`
  await requireAccess(path, canConfirmCosts)
  const [trainer, venue, materials, other] = ['trainer_cost', 'venue_cost', 'materials_cost', 'other_cost'].map((key) => parseAmount(value(formData, key)))
  if ([trainer, venue, materials, other].includes(null)) finish(path, 'error', 'Enter every cost as a number with up to two decimals, for example 24000 or 24,000.50. Use 0 when there is no cost.')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('confirm_session_costs', {
    p_session_id: sessionId, p_trainer: trainer, p_venue: venue, p_materials: materials, p_other: other,
  })
  if (error) finish(path, 'error', databaseMessage(error.code, error.message))
  refresh(path)
  finish(path, 'message', data === 'pending_approval' ? 'Costs confirmed. The PnL is ready for sign-off.' : await isDelivered(supabase, sessionId) ? 'Costs confirmed. Sign-off opens when both teams confirm the actual figures.' : 'Cost forecast saved. Confirm the actual figures after delivery.')
}

export async function decidePnlAction(formData: FormData) {
  const sessionId = value(formData, 'session_id')
  const path = `/pnl/${sessionId}`
  await requireAccess(path, canSignPnl)
  const decision = value(formData, 'decision')
  const supabase = await createClient()
  const { error } = await supabase.rpc('decide_session_pnl', {
    p_session_id: sessionId,
    p_decision: decision,
    p_version: Number(value(formData, 'version')),
    p_reason: value(formData, 'reason') || null,
  })
  if (error) finish(path, 'error', databaseMessage(error.code, error.message))
  refresh(path)
  finish(path, 'message', decision === 'sign' ? 'PnL signed. This is the approved final PnL.' : 'PnL returned to Sales and Operations.')
}
