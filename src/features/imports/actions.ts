'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { parseParticipantCsv } from './participantCsv'
import type { ParticipantImportState } from './participantImportState'

export async function participantImportAction(_state: ParticipantImportState, formData: FormData): Promise<ParticipantImportState> {
  const sessionId = String(formData.get('session_id') ?? '')
  const csv = String(formData.get('csv') ?? '')
  const intent = String(formData.get('intent') ?? 'preview')
  const orderLineId = String(formData.get('order_line_id') ?? '') || null
  const customerId = String(formData.get('customer_id') ?? '') || null
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageDelivery(profile.role)) return { status: 'error', message: 'Operations access is required.', rows: [], fileErrors: [] }
  const workspace = await getDeliveryWorkspace()
  const session = workspace.sessions.find((item) => item.id === sessionId)
  if (!session || !['scheduled', 'open'].includes(session.status)) return { status: 'error', message: 'This session is not open for participant imports.', rows: [], fileErrors: [] }
  const result = parseParticipantCsv(csv)
  // Every participant belongs to a customer. Without one the database refuses each row, so say it at the preview.
  // Own staff on an internal session need no choice: the database puts them on the record of TÜV Rheinland.
  if (!customerId && session.offering_type !== 'internal' && !(orderLineId ?? session.order_line_id)) result.fileErrors.push('Choose the customer or a seat allocation for these participants.')
  const currentRoster = workspace.participants.filter((item) => item.session_id === sessionId && !['cancelled', 'transferred'].includes(item.status))
  const existingEmails = new Set(currentRoster.map((item) => item.email?.trim().toLowerCase()).filter(Boolean))
  const existingReferences = new Set(currentRoster.map((item) => item.employee_reference?.trim().toLowerCase()).filter(Boolean))
  for (const row of result.rows) {
    if (row.email && existingEmails.has(row.email.toLowerCase())) row.errors.push('Email is already on this session roster.')
    if (row.employee_reference && existingReferences.has(row.employee_reference.toLowerCase())) row.errors.push('Employee reference is already on this session roster.')
  }
  const invalid = result.fileErrors.length + result.rows.filter((row) => row.errors.length).length
  if (intent !== 'commit') {
    return {
      status: invalid ? 'error' : 'preview',
      message: invalid ? 'Resolve the highlighted CSV issues before importing.' : `${result.rows.length} participant${result.rows.length === 1 ? '' : 's'} passed validation. No records have been changed yet.`,
      rows: result.rows,
      fileErrors: result.fileErrors,
    }
  }
  if (invalid || !result.rows.length) return { status: 'error', message: 'Run a clean preview before importing.', rows: result.rows, fileErrors: result.fileErrors }
  const supabase = await createClient()
  let imported = 0
  for (const row of result.rows) {
    const { error } = await supabase.rpc('register_participant_v2', {
      p_session_id: sessionId,
      p_customer_id: customerId,
      p_order_line_id: orderLineId ?? session.order_line_id,
      p_full_name: row.full_name,
      p_email: row.email || null,
      p_phone: row.phone || null,
      p_employee_reference: row.employee_reference || null,
    })
    if (error) {
      const reason = ['23514', '23505', '23503', 'P0002'].includes(error.code ?? '') ? ` Reason: ${error.message.split('\n')[0]}.` : ''
      return { status: 'error', message: `${imported} records were imported before the database rejected line ${row.line}.${reason} Review the roster before retrying.`, rows: result.rows, fileErrors: [] }
    }
    imported += 1
  }
  revalidatePath('/participants')
  revalidatePath('/training')
  revalidatePath(`/training/sessions/${sessionId}`)
  return { status: 'success', message: `${imported} participants imported. Capacity rules automatically placed overflow registrations on the waitlist.`, rows: [], fileErrors: [] }
}
