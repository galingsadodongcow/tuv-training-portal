'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { currentManilaDate, isDateKey } from '@/features/delivery/calendar'
import { parseAmount } from '@/features/pnl/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canApproveBids, canWriteSales } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { isDocumentUrl, isPastDue, PAST_DUE_WARNING } from './rules'

const MESSAGES: Record<string, string> = {
  request_approval: 'Sent for approval.',
  approve: 'Response approved. Sales submits it next.',
  return: 'Response returned to Sales.',
  reopen: 'Response reopened. It needs approval again before you submit.',
  submit: 'Marked as submitted.',
  won: 'Request won. Create the quotation from the Sales pipeline.',
  lost: 'Request recorded as lost.',
  no_bid: 'Recorded as no bid.',
}

const pastDue = (dueOn: string) => isPastDue(dueOn, currentManilaDate()) ? ` ${PAST_DUE_WARNING}` : ''

function finish(path: string, kind: 'message' | 'error', message: string): never {
  redirect(`${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(message)}`)
}

function value(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function databaseMessage(error: { code: string; message: string }): string {
  // Check-constraint failures share 23514 with our own messages but expose table names.
  if (error.message.includes('violates check constraint')) return 'Check the scope, amount, reference, and document link.'
  if (['23514', 'P0002'].includes(error.code)) return error.message.split('\n')[0]
  if (error.code === '42501') return 'Your role does not allow this action.'
  return 'The request could not be saved.'
}

async function requireAccess(path: string, allowed: (profile: Profile) => boolean) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !allowed(profile)) finish(path, 'error', 'Your role does not allow this action.')
}

function refresh(path: string) {
  for (const target of ['/rfq', '/my-work', '/sales', '/overview', path]) revalidatePath(target)
}

export async function createBidAction(formData: FormData) {
  await requireAccess('/rfq', canWriteSales)
  const dueOn = value(formData, 'due_on')
  const scope = value(formData, 'scope')
  if (!isDateKey(dueOn) || scope.length < 5) finish('/rfq?new=1', 'error', 'Enter the due date and describe the scope.')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_bid_request', {
    p_inquiry_id: value(formData, 'inquiry_id'),
    p_kind: value(formData, 'kind'),
    p_scope: scope,
    p_due_on: dueOn,
    p_customer_reference: value(formData, 'customer_reference') || null,
  })
  if (error || !data) finish('/rfq?new=1', 'error', error ? databaseMessage(error) : 'The request could not be saved.')
  refresh('/rfq')
  finish(`/rfq/${String(data)}`, 'message', `Request recorded. Prepare the response next.${pastDue(dueOn)}`)
}

export async function saveBidResponseAction(formData: FormData) {
  const id = value(formData, 'request_id')
  const path = `/rfq/${id}`
  await requireAccess(path, canWriteSales)
  const rawAmount = value(formData, 'response_amount')
  const amount = rawAmount ? parseAmount(rawAmount) : null
  if (rawAmount && !amount) finish(path, 'error', 'Enter the amount as a number above zero with up to two decimals.')
  const documentUrl = value(formData, 'document_url')
  if (documentUrl && !isDocumentUrl(documentUrl)) finish(path, 'error', 'Enter a document link that starts with https://')
  const dueOn = value(formData, 'due_on')
  if (!isDateKey(dueOn)) finish(path, 'error', 'Enter the due date.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('save_bid_response', {
    p_request_id: id,
    p_version: Number(value(formData, 'version')),
    p_scope: value(formData, 'scope'),
    p_due_on: dueOn,
    p_customer_reference: value(formData, 'customer_reference') || null,
    p_response_amount: amount,
    p_document_url: documentUrl || null,
  })
  if (error) finish(path, 'error', databaseMessage(error))
  refresh(path)
  if (value(formData, 'step') !== 'request') finish(path, 'message', `Response saved.${pastDue(dueOn)}`)
  // The approval covers what is on the screen, so the save above comes first. It moves the version on by one.
  const asked = await supabase.rpc('transition_bid_request', { p_request_id: id, p_action: 'request_approval', p_version: Number(value(formData, 'version')) + 1, p_reason: null })
  if (asked.error) finish(path, 'error', `The response is saved. The approval is not requested yet. ${databaseMessage(asked.error)}`)
  refresh(path)
  finish(path, 'message', MESSAGES.request_approval)
}

export async function transitionBidAction(formData: FormData) {
  const id = value(formData, 'request_id')
  const path = `/rfq/${id}`
  const action = value(formData, 'transition')
  await requireAccess(path, ['approve', 'return'].includes(action) ? canApproveBids : canWriteSales)
  const supabase = await createClient()
  const { error } = await supabase.rpc('transition_bid_request', {
    p_request_id: id,
    p_action: action,
    p_version: Number(value(formData, 'version')),
    p_reason: value(formData, 'reason') || null,
  })
  if (error) finish(path, 'error', databaseMessage(error))
  refresh(path)
  finish(path, 'message', MESSAGES[action] ?? 'Request updated.')
}
