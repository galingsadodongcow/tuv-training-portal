'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isDateKey } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageRemediation } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { mayOwnItem, REMEDIATION_STATUSES, trackedKey, trackPayload, validationResults, type RemediationStatus } from './remediation'
import { getPeople, getQualityNow, getRemediationItems, hasRemediation } from './remediationQueries'

const REGISTER = '/data-quality/remediation'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A save returns to the page it came from, inside the Data Quality pages only. */
function returnPath(raw: string): string {
  return /^\/data-quality(\/remediation)?(\?[^#\s]*)?$/.test(raw) ? raw : REGISTER
}

function finish(kind: 'message' | 'error', message: string, back: string, extra: Record<string, string> = {}): never {
  const [path, query = ''] = returnPath(back).split('?')
  const params = new URLSearchParams(query)
  params.delete('message')
  params.delete('error')
  params.delete('stale')
  for (const [key, value] of Object.entries(extra)) params.set(key, value)
  params.set(kind, message)
  redirect(`${path}?${params}`)
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()

function databaseMessage(error: { code?: string; message: string }): string {
  if (['23514', 'P0002', '42501'].includes(error.code ?? '') && !error.message.includes('violates')) return error.message.split('\n')[0]
  if (error.message.includes('violates check constraint')) return 'Check the values and their length, then try again.'
  if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')) return 'This needs a database update that is waiting.'
  return 'The change could not be saved.'
}

async function editor(back: string): Promise<Profile> {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageRemediation(profile)) finish('error', 'Your access does not allow changes to the register.', back)
  if (!(await hasRemediation())) finish('error', 'The register needs a database update that is waiting.', back)
  return profile as Profile
}

/** Puts the records of one finding on the register. The records come from the portal's own check, never from the form. */
export async function trackFindingAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await editor(back)
  const key = text(formData, 'finding')
  const only = text(formData, 'record') || undefined
  const [now, register] = await Promise.all([getQualityNow(profile), getRemediationItems()])
  if (register.failed) finish('error', 'The register could not be read. Nothing was added. Try again.', back)
  const finding = now.findings.find((item) => item.key === key)
  if (!finding) finish('error', 'This finding has no records now.', back)
  const payload = trackPayload(finding!, new Set(register.items.map(trackedKey)), only)
  if (payload.length === 0) finish('message', 'These records are on the register already.', back)
  const supabase = await createClient()
  let added = 0
  for (let from = 0; from < payload.length; from += 500) {
    const { data, error } = await supabase.rpc('track_remediation', { p_items: payload.slice(from, from + 500) })
    if (error) finish('error', added ? `${added} added, then the save stopped. ${databaseMessage(error)}` : databaseMessage(error), back)
    added += Number(data ?? 0)
  }
  revalidatePath('/data-quality', 'layout')
  finish('message', `${added} ${added === 1 ? 'record' : 'records'} put on the remediation register.`, back)
}

export async function updateRemediationAction(formData: FormData) {
  const back = text(formData, 'return_to')
  await editor(back)
  const id = text(formData, 'id')
  const version = Number.parseInt(text(formData, 'version'), 10)
  const status = text(formData, 'status') as RemediationStatus
  const owner = text(formData, 'owner_id')
  const target = text(formData, 'target_date')
  if (!UUID.test(id) || !Number.isInteger(version)) finish('error', 'Open the item again.', back)
  if (!REMEDIATION_STATUSES.includes(status)) finish('error', 'Choose a status.', back)
  if (owner && !UUID.test(owner)) finish('error', 'Choose an owner from the list.', back)
  if (target && !isDateKey(target)) finish('error', 'Enter the target date as a date.', back)
  const reason = text(formData, 'exception_reason')
  if (status === 'approved_exception' && reason.length < 5) finish('error', 'Give the reason for the exception.', back)
  if (owner) {
    const [people, register] = await Promise.all([getPeople(), getRemediationItems()])
    const item = register.items.find((entry) => entry.id === id)
    const person = people.find((entry) => entry.id === owner)
    // An owner on record stays, so that other fields are still saved.
    if (item && item.owner_id !== owner && !(person && mayOwnItem(person, item.area))) finish('error', 'This person does not open the register for this area. Choose another owner.', back)
  }
  const supabase = await createClient()
  const { error } = await supabase.rpc('update_remediation', {
    p_id: id, p_version: version, p_status: status, p_owner: owner || null, p_target: target || null,
    p_remarks: text(formData, 'remarks') || null, p_evidence: text(formData, 'evidence') || null, p_exception_reason: reason || null,
  })
  if (error) {
    const stale = error.message.includes('Someone else changed')
    finish('error', databaseMessage(error), back, stale ? { stale: '1' } : {})
  }
  revalidatePath('/data-quality', 'layout')
  finish('message', 'Item saved.', back)
}

/** Compares every item with the records as they are now. Resolves corrected items and reopens items whose defect is back. */
export async function validateRemediationAction(formData: FormData) {
  const back = text(formData, 'return_to')
  const profile = await editor(back)
  const [now, register] = await Promise.all([getQualityNow(profile), getRemediationItems()])
  if (register.failed) finish('error', 'The register could not be read. Nothing was validated. Try again.', back)
  const only = text(formData, 'id')
  const items = register.items.filter((item) => now.areas.includes(item.area) && (!only || item.id === only))
  if (items.length === 0) finish('message', 'No item to validate.', back)
  const results = validationResults(items, now.current)
  const supabase = await createClient()
  const totals = { resolved: 0, reopened: 0, unchanged: 0, unknown: 0 }
  for (let from = 0; from < results.length; from += 2000) {
    const { data, error } = await supabase.rpc('validate_remediation', { p_results: results.slice(from, from + 2000) })
    if (error) finish('error', databaseMessage(error), back)
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += Number((data as Record<string, number> | null)?.[key] ?? 0)
  }
  revalidatePath('/data-quality', 'layout')
  const parts = [`${totals.resolved} resolved`, `${totals.reopened} reopened`, `${totals.unchanged} unchanged`]
  if (totals.unknown) parts.push(`${totals.unknown} not evaluated, because their check has no answer now`)
  finish('message', `Validation done: ${parts.join(', ')}.`, back)
}
